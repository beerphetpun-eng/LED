import type { Tag, Filters } from "./catalog-types";
import { tagFilters } from "../../shared/tag-filter.mjs";
import { ChoiceFilter } from "./ChoiceFilter";

export function TagFilter({
  tags,
  filters,
  onChange,
}: {
  tags: Tag[];
  filters: Filters;
  onChange: (include: string[], exclude: string[]) => void;
}) {
  let selection;
  try {
    selection = tagFilters(filters);
  } catch {
    return (
      <fieldset className="tag-filter">
        <legend>แท็กทรัพย์</legend>
        <p role="alert">ตัวกรองแท็กไม่ถูกต้อง</p>
        <button onClick={() => onChange([], [])}>ล้างตัวกรองแท็ก</button>
      </fieldset>
    );
  }
  return (
    <ChoiceFilter
      title="แท็กทรัพย์"
      itemName="แท็ก"
      storageKey="land-radar-tag-filter-expanded"
      options={tags.map((tag) => ({ value: tag.id, label: tag.name }))}
      selection={selection}
      onChange={onChange}
    />
  );
}
