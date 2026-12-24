import type { Tag, Filters } from "./catalog-types";
import { tagFilters } from "../../shared/tag-filter.mjs";
import { useId, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

export function TagFilter({
  tags,
  filters,
  onChange,
}: {
  tags: Tag[];
  filters: Filters;
  onChange: (include: string[], exclude: string[]) => void;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(() => {
    try {
      return localStorage.getItem("land-radar-tag-filter-expanded") === "true";
    } catch {
      return false;
    }
  });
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
  const { include, exclude } = selection;
  function toggle(id: string, mode: "include" | "exclude") {
    const own = mode === "include" ? include : exclude;
    const next = own.includes(id)
      ? own.filter((value) => value !== id)
      : [...own, id];
    onChange(
      mode === "include" ? next : include.filter((value) => value !== id),
      mode === "exclude" ? next : exclude.filter((value) => value !== id),
    );
  }
  return (
    <fieldset className="tag-filter">
      <legend>
        <button
          type="button"
          className="tag-filter-toggle"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => {
            const next = !expanded;
            setExpanded(next);
            try {
              localStorage.setItem(
                "land-radar-tag-filter-expanded",
                String(next),
              );
            } catch {
              /* Selection remains usable. */
            }
          }}
        >
          <span>
            แท็กทรัพย์{" "}
            {include.length || exclude.length
              ? `· เอา ${include.length} · ไม่เอา ${exclude.length}`
              : `(${tags.length})`}
          </span>
          {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          <span>{expanded ? "ย่อ" : "ขยาย"}</span>
        </button>
      </legend>
      <div id={id} hidden={!expanded}>
        <small className="muted">
          เอา: ตรงแท็กใดก็ได้ · ไม่เอา: ตัดแท็กนั้นออก
        </small>
        <div>
          {tags.map((tag) => (
            <div className="tag-filter-row" key={tag.id}>
              <span title={tag.name}>{tag.name}</span>
              <button
                type="button"
                className={
                  include.includes(tag.id) ? "include chosen" : "include"
                }
                aria-label={`เอาแท็ก ${tag.name}`}
                aria-pressed={include.includes(tag.id)}
                onClick={() => toggle(tag.id, "include")}
              >
                เอา
              </button>
              <button
                type="button"
                className={
                  exclude.includes(tag.id) ? "exclude chosen" : "exclude"
                }
                aria-label={`ไม่เอาแท็ก ${tag.name}`}
                aria-pressed={exclude.includes(tag.id)}
                onClick={() => toggle(tag.id, "exclude")}
              >
                ไม่เอา
              </button>
            </div>
          ))}
        </div>
      </div>
    </fieldset>
  );
}
