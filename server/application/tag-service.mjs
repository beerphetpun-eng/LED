import { TagError, tagName, tagId, tagAssignment } from "../domain/tags.mjs";

export function createTagService({ repository }) {
  return {
    list: () => repository.list(),
    create: (input) => repository.create(tagName(input)),
    remove: (id) => repository.remove(tagId(id)),
    assign: (propertyId, input) => {
      if (typeof propertyId !== "string" || !/^[a-f0-9]{32}$/.test(propertyId))
        throw new TagError("invalid", "รหัสทรัพย์ไม่ถูกต้อง");
      return repository.assign(propertyId, tagAssignment(input));
    },
  };
}
