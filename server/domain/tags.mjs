import { isTagId } from "../../shared/tag-filter.mjs";

export class TagError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "TagError";
    this.code = code;
  }
}
export function tagName(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 1 ||
    typeof input.name !== "string"
  )
    throw new TagError("invalid", "กรอกชื่อแท็กให้ถูกต้อง");
  const name = input.name.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (
    !/[^\p{White_Space}\p{Default_Ignorable_Code_Point}]/u.test(name) ||
    [...name].length > 80 ||
    /[\u0000-\u001f\u007f]/u.test(name)
  )
    throw new TagError("invalid", "ชื่อแท็กต้องมี 1–80 ตัวอักษร");
  return { name, key: name.toLowerCase() };
}
export function tagId(value) {
  if (!isTagId(value)) throw new TagError("invalid", "รหัสแท็กไม่ถูกต้อง");
  return value.toLowerCase();
}
export function tagAssignment(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 1 ||
    !("tagId" in input)
  )
    throw new TagError("invalid", "เลือกแท็กหนึ่งรายการหรือถอดแท็ก");
  return input.tagId === null ? null : tagId(input.tagId);
}
