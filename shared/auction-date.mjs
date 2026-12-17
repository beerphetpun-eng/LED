export function auctionISO(value) {
  const match = String(value).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  const year = +match[3] > 2400 ? +match[3] - 543 : +match[3];
  const month = +match[2],
    day = +match[1];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}

export function bangkokDay(now = new Date(Date.now())) {
  return new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10);
}

export function nextAuction(dates = [], reference = bangkokDay()) {
  let next = null;
  for (const label of dates) {
    const day = auctionISO(label);
    if (day && day >= reference && (!next || day < next.day))
      next = { day, label };
  }
  return next;
}

export function nextAuctionBounds(filters = {}) {
  const parse = (key) => {
    const value = filters[key];
    if (value === undefined || value === "") return null;
    if (typeof value !== "string") throw Error("แต่ละตัวกรองต้องระบุค่าเดียว");
    const date = new Date(`${value}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value
    )
      throw Error("วันประมูลถัดไปไม่ถูกต้อง: " + key);
    return value;
  };
  const from = parse("nextAuctionFrom"),
    to = parse("nextAuctionTo");
  if (from && to && from > to) throw Error("วันเริ่มต้นต้องไม่เกินวันสิ้นสุด");
  return { from, to };
}

export function matchesNextAuction(
  property,
  { from, to },
  reference = bangkokDay(),
) {
  if (!from && !to) return true;
  const next = nextAuction(property.auctionDates ?? [], reference);
  return !!next && (!from || next.day >= from) && (!to || next.day <= to);
}
