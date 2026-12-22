export const isTagId = (value) =>
  typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

export function tagFilters(filters = {}) {
  const parse = (key) => {
    const value = filters[key];
    if (value === undefined || value === "") return [];
    if (typeof value !== "string") throw Error("แต่ละตัวกรองต้องระบุค่าเดียว");
    const ids = [...new Set(value.split(",").map((id) => id.toLowerCase()))];
    if (ids.some((id) => !isTagId(id))) throw Error("ตัวกรองแท็กไม่ถูกต้อง");
    return ids;
  };
  const include = parse("includeTags"),
    exclude = parse("excludeTags");
  if (include.some((id) => exclude.includes(id)))
    throw Error("แท็กเดียวกันไม่สามารถเลือกทั้งเอาและไม่เอา");
  return { include, exclude };
}

export function matchesTag(property, { include, exclude }) {
  const id = property.tag?.id?.toLowerCase();
  return (!include.length || include.includes(id)) && !exclude.includes(id);
}
