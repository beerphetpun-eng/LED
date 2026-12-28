export function createStableEntryWorkflow({
  repository,
  destination,
  publisher,
  entryUrl,
  clock = () => new Date(),
  pollMs = 30000,
}) {
  let state = {
      publishedUrl: null,
      publishedAt: null,
      lastError: null,
      attempts: 0,
    },
    task,
    timer,
    paused = false;
  const save = () => repository.setState("stable_entry_runtime", state);
  async function init() {
    state = {
      ...state,
      ...(await repository.getState("stable_entry_runtime", {})),
    };
  }
  const status = () => ({
    enabled: Boolean(entryUrl),
    entryUrl: entryUrl || null,
    running: Boolean(task),
    publishedUrl: state.publishedUrl,
    publishedAt: state.publishedAt,
    lastError: state.lastError,
    retryAt: state.retryAt || null,
    attempts: state.attempts,
  });
  async function perform() {
    try {
      const url = await destination.current();
      if (paused || !url || url === state.publishedUrl) return;
      state.attempts++;
      await destination.verify(url);
      if (paused) return;
      const result = await publisher.publish(url);
      state.publishedUrl = url;
      state.publishedAt = result.updatedAt || clock().toISOString();
      state.lastError = null;
      state.retryAt = null;
      await save();
      await repository.recordCheck?.({
        key: "stable-entry",
        message: null,
        retryable: true,
        attempts: 1,
      });
    } catch (error) {
      state.lastError = String(error.message).slice(0, 1000);
      state.retryAt = new Date(clock().getTime() + 60000).toISOString();
      await save();
      await repository.recordCheck?.({
        key: "stable-entry",
        message: "ลิงก์ทางเข้าคงที่: " + state.lastError,
        retryable: true,
        attempts: 1,
      });
    }
  }
  function tick() {
    if (
      !entryUrl ||
      paused ||
      task ||
      (state.retryAt && Date.parse(state.retryAt) > clock().getTime())
    )
      return Promise.resolve(status());
    task = perform().finally(() => {
      task = undefined;
    });
    void task.catch((error) => console.error("Stable entry:", error.message));
    return task.then(status);
  }
  return {
    init,
    status,
    tick,
    wait: async () => {
      await task;
    },
    schedule() {
      if (!entryUrl || timer) return;
      paused = false;
      const check = () =>
        void tick().catch((error) =>
          console.error("Stable entry schedule:", error.message),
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
      paused = true;
      clearInterval(timer);
      await task;
    },
  };
}
