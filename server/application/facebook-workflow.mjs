import {
  auctionISO,
  bangkokDay,
  selectFacebookPosts,
} from "../domain/catalog.mjs";
import { facebookLibraryGroups } from "../domain/facebook-library.mjs";
import {
  facebookKind,
  requiredFacebookKinds,
} from "../domain/facebook-stages.mjs";
import { FacebookBusyError } from "../domain/errors.mjs";

export function createFacebookWorkflow({
  repository,
  source,
  caseIndex,
  mapper,
  files,
  clock = () => new Date(),
}) {
  let task,
    timer,
    schedulingPaused = false,
    stopping = false;
  let state = { mapping: {}, lastDailyDay: null, lastError: null };
  let progress = null;
  let nextCheckAt = null;
  const pollMs = 15 * 60000;
  const save = () => repository.setState("facebook_workflow", state);
  async function init() {
    state = {
      ...state,
      ...(await repository.getState("facebook_workflow", {})),
    };
    state.mapping ||= {};
    if (state.activeJob) {
      state.lastError =
        "งาน Facebook ก่อนหน้าถูกขัดจังหวะ ระบบจะทำส่วนที่ขาดต่อ";
      state.lastDailyDay = null;
      state.retryAt = null;
      state.activeJob = null;
      await save();
    }
    if (state.stagePolicy !== 1) {
      state.stagePolicy = 1;
      state.lastDailyDay = null;
      // Preserve any persisted retry delay; the new policy does not evade it.
      await save();
    }
  }
  async function catalog() {
    return repository.allProperties();
  }
  async function library() {
    const [index, properties, current] = await Promise.all([
      repository.getState("facebook_public_posts", { albums: [] }),
      catalog(),
      status(),
    ]);
    const indexes = await caseIndex.snapshot(index.albums || []);
    return {
      ...current,
      groups: facebookLibraryGroups(
        index,
        properties,
        bangkokDay(clock()),
        indexes,
        state.mapping,
      ),
    };
  }
  async function status() {
    const current = await source.status();
    const currentProgress =
      progress?.phase === "photos" && current.progress
        ? { ...current.progress, phase: "photos" }
        : progress || current.progress;
    const day = bangkokDay(clock());
    const due = state.retryAt
      ? Date.parse(state.retryAt)
      : state.lastDailyDay === day
        ? Date.parse(day + "T00:00:00+07:00") + 86400000
        : clock().getTime();
    const next =
      nextCheckAt === null
        ? Math.max(clock().getTime(), due)
        : nextCheckAt +
          Math.max(0, Math.ceil((due - nextCheckAt) / pollMs)) * pollMs;
    return {
      ...current,
      running: Boolean(task) || current.running,
      progress: currentProgress,
      activePhase: progress?.phase || null,
      activeDate: currentProgress?.targetDate || null,
      activeKind: currentProgress?.targetKind || state.activeJob?.kind || null,
      targetDates: state.activeJob?.dates || [],
      lastDailyAt: state.lastDailyAt || null,
      nextDailyAt: new Date(next).toISOString(),
      lastError: state.lastError,
      lastCleanup: state.lastCleanup || null,
    };
  }
  async function cleanup() {
    const result = await repository.pruneUnusedFacebook();
    let deletedFiles = 0;
    const failures = [];
    const pending = await repository.pendingFiles();
    let processed = 0;
    for (const url of pending) {
      if (!/^\/evidence\/fb-[a-z0-9-]+\.(jpg|png|webp)$/.test(url)) continue;
      try {
        if (!(await repository.fileReferenced(url))) {
          await files.remove(url);
          deletedFiles++;
        }
        await repository.completeFile(url);
      } catch (error) {
        failures.push(url);
        await repository.alert(
          "Facebook: ลบรูปหมดอายุไม่ได้ ระบบจะลองใหม่: " +
            url +
            " · " +
            String(error.message).split("\n")[0],
        );
      }
      processed++;
      if (progress?.phase === "cleanup")
        progress = {
          ...progress,
          message: `กำลังตรวจและล้างรูปที่ไม่มีทรัพย์ใช้ ${processed}/${pending.length}`,
        };
    }
    state.cleanupError = failures.length
      ? `ลบรูปที่ไม่มีทรัพย์ใช้ไม่ได้ ${failures.length} ไฟล์ เก็บคิวไว้ลองใหม่`
      : null;
    if (
      result.removedAlbums ||
      result.queuedFiles ||
      deletedFiles ||
      !state.lastCleanup ||
      failures.length ||
      state.lastCleanup.failedFiles
    )
      state.lastCleanup = {
        ...result,
        deletedFiles,
        failedFiles: failures.length,
        at: clock().toISOString(),
      };
    await save();
  }
  async function perform(action, dates, kind) {
    const date = dates?.length === 1 ? dates[0] : null;
    state.lastError = null;
    state.retryAt = null;
    state.activeJob = {
      action,
      date,
      dates,
      kind,
      startedAt: clock().toISOString(),
    };
    await save();
    progress = {
      phase: "cleanup",
      targetDate: date,
      message: "กำลังล้างข้อมูล Facebook ที่ไม่มีทรัพย์ใช้",
    };
    await cleanup();
    await source.validateLibrary?.();
    if (stopping) return;
    if (action !== "mapping") {
      const current = await library();
      if (
        action !== "daily" ||
        current.groups.some((group) => !group.photoComplete)
      ) {
        progress = {
          phase: "photos",
          targetDate: date,
          message: date
            ? "กำลังดึงรูปเฉพาะวันประมูลนี้"
            : "กำลังเติมรูป Facebook ที่ยังขาด",
        };
        // One source session shares discovery/photos across the selected days.
        await source.refresh(true, dates?.length > 1 ? dates : date, kind);
        await cleanup();
      }
    }
    if (stopping) return;
    const [properties, index] = await Promise.all([
      catalog(),
      repository.getState("facebook_public_posts", { albums: [] }),
    ]);
    const days = [
      ...new Set(
        properties.flatMap((property) =>
          (property.auctionDates || [])
            .map(auctionISO)
            .filter((value) => value && (!dates || dates.includes(value))),
        ),
      ),
    ];
    const groups = facebookLibraryGroups(
      index,
      properties,
      bangkokDay(clock()),
      await caseIndex.snapshot(index.albums || []),
      state.mapping,
    );
    for (const day of days) {
      if (stopping) break;
      const group = groups.find((group) => group.date === day);
      const targets = properties.filter((property) =>
        (property.auctionDates || []).some(
          (value) => auctionISO(value) === day,
        ),
      );
      const dayAlbums = selectFacebookPosts(
        index.albums || [],
        [day.split("-").reverse().join("/")],
        bangkokDay(clock()),
      );
      for (const stageKind of requiredFacebookKinds(
        day,
        bangkokDay(clock()),
        kind,
      )) {
        if (stopping) break;
        const stage = group?.stages.find((stage) => stage.kind === stageKind);
        if (
          action === "daily" &&
          stage?.mapping.complete &&
          !stage.mapping.pendingPhotos
        )
          continue;
        const albums = dayAlbums.filter(
          (album) => album.match.kind === stageKind,
        );
        progress = {
          phase: "mapping",
          targetDate: day,
          targetKind: stageKind,
          message:
            stageKind === "announcement"
              ? "กำลังจับคู่ชุดประกาศก่อนประมูล"
              : "กำลังจับคู่ชุดผลประมูล",
        };
        await caseIndex.rebuild(albums);
        if (stopping) break;
        await mapper.map({
          albums,
          properties: targets,
          allProperties: properties,
          allAlbums: selectFacebookPosts(
            index.albums || [],
            properties.flatMap((property) => property.auctionDates || []),
            bangkokDay(clock()),
          ),
        });
        state.mapping[day] = {
          ...state.mapping[day],
          checkedAt: clock().toISOString(),
          stages: {
            ...state.mapping[day]?.stages,
            [stageKind]: { checkedAt: clock().toISOString() },
          },
        };
        await save();
      }
    }
    if (action === "daily" && !stopping) {
      state.lastDailyDay = state.cleanupError ? null : bangkokDay(clock());
      state.lastDailyAt = clock().toISOString();
      state.lastError = state.cleanupError;
      state.retryAt = state.cleanupError
        ? new Date(clock().getTime() + 15 * 60000).toISOString()
        : null;
      await save();
    }
    if (action !== "daily") {
      state.lastError = state.cleanupError;
      await save();
    }
  }
  async function start(
    action = "photos",
    dates = null,
    rejectBusy = false,
    kind = null,
  ) {
    kind = facebookKind(kind);
    if (stopping) throw Error("โปรแกรมกำลังปิด");
    if (dates) {
      const properties = await catalog();
      if (
        !dates.length ||
        dates.some(
          (date) =>
            !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            !properties.some((property) =>
              (property.auctionDates || []).some(
                (raw) => auctionISO(raw) === date,
              ),
            ),
        )
      )
        throw Error("ไม่พบวันประมูลนี้ในทรัพย์ปัจจุบัน");
      if (kind === "result" && dates.some((date) => date > bangkokDay(clock())))
        throw Error("ยังไม่ถึงวันประมูลสำหรับชุดผลประมูลนี้");
    }
    if (
      task &&
      (rejectBusy ||
        state.activeJob?.action !== action ||
        state.activeJob?.kind !== kind ||
        JSON.stringify(state.activeJob?.dates) !== JSON.stringify(dates))
    )
      throw new FacebookBusyError();
    if (!task) {
      task = perform(action, dates, kind)
        .catch(async (error) => {
          if (stopping) return;
          state.lastError = String(error.message).split("\n")[0];
          state.retryAt = new Date(
            clock().getTime() + 15 * 60000,
          ).toISOString();
          await save();
          await repository.alert("Facebook: " + state.lastError);
        })
        .finally(async () => {
          try {
            if (!stopping) {
              state.activeJob = null;
              await save();
            }
          } finally {
            task = undefined;
            progress = null;
          }
        });
      void task.catch((error) =>
        console.warn("Facebook workflow:", error.message),
      );
    }
    return status();
  }
  async function tick() {
    if (
      stopping ||
      schedulingPaused ||
      task ||
      (state.lastDailyDay === bangkokDay(clock()) && !state.retryAt) ||
      (state.retryAt && Date.parse(state.retryAt) > clock().getTime())
    )
      return;
    await start("daily");
  }
  function scheduleIndex() {
    if (timer) return;
    schedulingPaused = false;
    const check = () => {
      nextCheckAt = clock().getTime() + pollMs;
      return tick();
    };
    timer = setInterval(
      () =>
        void check().catch((error) =>
          console.warn("Facebook schedule:", error.message),
        ),
      pollMs,
    );
    timer.unref();
    void check().catch((error) =>
      console.warn("Facebook schedule:", error.message),
    );
  }
  async function stopIndex() {
    stopping = true;
    clearInterval(timer);
    await Promise.all([source.stopIndex(), mapper.stop?.()]);
    await task;
  }
  return {
    init,
    status,
    library,
    start: (date, kind) => start("photos", date ? [date] : null, false, kind),
    map: (date, kind) => start("mapping", date ? [date] : null, false, kind),
    startProperty: (property) =>
      start(
        "photos",
        [
          ...new Set(
            (property.auctionDates || []).map(auctionISO).filter(Boolean),
          ),
        ].sort(),
        true,
      ),
    forProperty: (property) => source.forProperty(property),
    tick,
    scheduleIndex,
    pauseSchedule() {
      schedulingPaused = true;
      clearInterval(timer);
      timer = undefined;
    },
    stopIndex,
    wait: async () => {
      await task;
    },
  };
}
