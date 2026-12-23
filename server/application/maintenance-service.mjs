export class MaintenanceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function createMaintenanceService({
  instanceId,
  supported,
  inspect,
  restart,
  report = console.error,
}) {
  let pending = false,
    started = false,
    error = null,
    writes = 0;
  const idleWriters = [];
  const jobs = async () => [
    ...(await inspect()),
    ...(writes ? ["กำลังบันทึกข้อมูล"] : []),
  ];
  const status = async () => ({
    instanceId,
    supported: supported(),
    restarting: pending,
    jobs: await jobs(),
    error,
  });
  return {
    supported,
    get restarting() {
      return pending;
    },
    status,
    beginWrite() {
      writes++;
      let finished = false;
      return () => {
        if (finished) return;
        finished = true;
        if (--writes === 0)
          for (const resolve of idleWriters.splice(0)) resolve();
      };
    },
    drainWrites: () =>
      writes
        ? new Promise((resolve) => idleWriters.push(resolve))
        : Promise.resolve(),
    async request() {
      if (!supported())
        throw new MaintenanceError(
          "unsupported",
          "ต้องเปิด Land Radar ผ่านตัวดูแลก่อนรีสตาร์ตด้วยคำสั่งนี้",
        );
      if (!pending) {
        if ((await jobs()).length)
          throw new MaintenanceError(
            "busy",
            "มีงานซิงค์หรือรีเฟรชกำลังทำงาน รอให้เสร็จก่อนรีสตาร์ต",
          );
        pending = true;
        error = null;
      }
      return status();
    },
    async run() {
      if (!pending || started) return;
      started = true;
      try {
        await restart();
      } catch (failure) {
        error = "รีสตาร์ตไม่สำเร็จ กรุณาตรวจบันทึกเซิร์ฟเวอร์";
        report(failure);
      }
    },
  };
}
