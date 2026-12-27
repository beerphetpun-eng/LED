import { auctionReportPlan } from "../domain/auction-reports.mjs";
import { bangkokDay } from "../domain/catalog.mjs";

export function createAuctionReportWorkflow({
  repository,
  source,
  retrieve,
  available = async () => true,
  clock = () => new Date(),
  pollMs = 60000,
  batchCases = 5,
}) {
  let state = { attempts: {}, lastBatchAt: null, lastError: null },
    task,
    timer,
    paused = false,
    stopping = false,
    planning = false,
    planningTask;
  const save = () => repository.setState("official_auction_workflow", state);
  const tomorrow = () =>
    new Date(
      Date.parse(bangkokDay(clock()) + "T00:00:00+07:00") + 86400000,
    ).toISOString();
  async function init() {
    state = {
      ...state,
      ...(await repository.getState("official_auction_workflow", {})),
    };
    state.attempts ||= {};
    if (state.active) {
      state.active = null;
      state.lastError =
        "งานดึงผลเว็บกรมถูกขัดจังหวะ จะทำส่วนที่ยังขาดต่ออัตโนมัติ";
      await save();
    }
  }
  function status() {
    return {
      enabled: true,
      running: Boolean(task),
      checking: planning,
      lastBatchAt: state.lastBatchAt,
      lastCompletedDay: state.lastCompletedDay || null,
      lastError: state.lastError,
      retryAt: state.retryAt || null,
      nextCheckAt:
        state.retryAt || (state.dueProperties ? state.nextCheckAt : tomorrow()),
      nextDailyAt: tomorrow(),
      pendingProperties: state.pendingProperties || 0,
      pendingDates: state.pendingDates || 0,
      dueProperties: state.dueProperties || 0,
      unverifiableProperties: state.unverifiableProperties || 0,
      failedProperties: Object.values(state.attempts).filter(
        (attempt) => attempt.error,
      ).length,
      checkedProperties: state.checkedProperties || 0,
      confirmedDates: state.confirmedDates || 0,
      progress: state.active || null,
      waitingForSources: Boolean(state.waitingForSources),
    };
  }
  async function refreshPlan() {
    const properties = await repository.allProperties();
    const ids = new Set(properties.map((property) => property.id));
    state.attempts = Object.fromEntries(
      Object.entries(state.attempts).filter(([id]) => ids.has(id)),
    );
    const plan = auctionReportPlan(
      properties,
      state.attempts,
      bangkokDay(clock()),
    );
    state.pendingProperties = plan.pending.length;
    state.pendingDates = plan.pending.reduce(
      (count, item) => count + item.dates.length,
      0,
    );
    state.dueProperties = plan.due.length;
    state.unverifiableProperties = plan.unverifiable.length;
    if (!plan.due.length) state.lastCompletedDay = bangkokDay(clock());
    return plan;
  }
  async function perform(groups) {
    let session;
    try {
      state.active = {
        startedAt: clock().toISOString(),
        done: 0,
        total: groups.length,
        caseNumber: null,
      };
      await save();
      session = await source.open();
      for (const group of groups) {
        if (stopping) break;
        state.active.caseNumber = group[0].identity.caseNumber;
        await save();
        const dates = [...new Set(group.flatMap((item) => item.dates))];
        try {
          const results = await retrieve(
            { ids: group.map((item) => item.id), dates, skipConfirmed: true },
            session,
          );
          for (const item of group)
            state.attempts[item.id] = {
              signature: item.signature,
              dates: item.dates,
              day: bangkokDay(clock()),
              at: clock().toISOString(),
              count: (state.attempts[item.id]?.count || 0) + 1,
              error: null,
            };
          state.checkedProperties =
            (state.checkedProperties || 0) + group.length;
          state.confirmedDates =
            (state.confirmedDates || 0) +
            results
              .flatMap((result) => result.reports)
              .filter((report) => report.status === "matched").length;
          state.active.done++;
          state.lastError = null;
          state.retryAt = null;
          await save();
        } catch (error) {
          for (const item of group)
            state.attempts[item.id] = {
              signature: item.signature,
              dates: item.dates,
              day: bangkokDay(clock()),
              at: clock().toISOString(),
              count: (state.attempts[item.id]?.count || 0) + 1,
              error: String(error.message).slice(0, 1000),
            };
          throw error;
        }
      }
      await repository.recordCheck?.({
        key: "official-results",
        message: null,
        retryable: true,
        attempts: 1,
      });
    } catch (error) {
      state.lastError = String(error.message).slice(0, 1000);
      state.retryAt = new Date(clock().getTime() + 15 * 60000).toISOString();
      await repository.recordCheck?.({
        key: "official-results",
        message: "ผลประมูลเว็บกรม: " + state.lastError,
        retryable: true,
        attempts: 1,
      });
    } finally {
      try {
        await session?.close();
      } catch (error) {
        state.lastError =
          "ปิดการเชื่อมต่อเว็บกรมไม่สำเร็จ: " +
          String(error.message).slice(0, 900);
        state.retryAt = new Date(clock().getTime() + 15 * 60000).toISOString();
        await repository.recordCheck?.({
          key: "official-results",
          message: state.lastError,
          retryable: true,
          attempts: 1,
        });
      } finally {
        state.active = null;
        state.lastBatchAt = clock().toISOString();
        state.nextCheckAt = new Date(clock().getTime() + pollMs).toISOString();
        await refreshPlan();
        await save();
      }
    }
  }
  async function check() {
    if (
      task ||
      planning ||
      paused ||
      stopping ||
      (state.retryAt && Date.parse(state.retryAt) > clock().getTime())
    )
      return status();
    state.retryAt = null;
    planning = true;
    try {
      const plan = await refreshPlan();
      state.nextCheckAt = new Date(clock().getTime() + pollMs).toISOString();
      state.waitingForSources = plan.due.length > 0 && !(await available());
      if (paused || stopping) return status();
      if (!plan.due.length || state.waitingForSources) {
        await save();
        return status();
      }
      const grouped = new Map();
      for (const item of plan.due) {
        const key = JSON.stringify(item.identity.query);
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(item);
      }
      task = perform([...grouped.values()].slice(0, batchCases)).finally(() => {
        task = undefined;
      });
      void task.catch((error) =>
        console.error("Official result workflow:", error.message),
      );
      return status();
    } finally {
      planning = false;
    }
  }
  function tick() {
    if (!planningTask)
      planningTask = check().finally(() => {
        planningTask = undefined;
      });
    return planningTask;
  }
  return {
    init,
    status,
    tick,
    wait: async () => {
      await planningTask;
      await task;
    },
    schedule() {
      if (timer || stopping) return;
      paused = false;
      const check = () =>
        void tick().catch((error) =>
          console.error("Official result schedule:", error.message),
        );
      timer = setInterval(check, pollMs);
      timer.unref();
      check();
    },
    pauseSchedule() {
      paused = true;
      clearInterval(timer);
      timer = undefined;
    },
    async stop() {
      stopping = true;
      paused = true;
      clearInterval(timer);
      await planningTask;
      await task;
    },
  };
}
