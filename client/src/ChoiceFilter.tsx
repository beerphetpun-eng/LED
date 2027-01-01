import { useId, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { ChoiceSelection } from "../../shared/choice-filter.mjs";

export function ChoiceFilter({
  title,
  itemName,
  storageKey,
  options,
  selection,
  onChange,
}: {
  title: string;
  itemName: string;
  storageKey: string;
  options: { value: string; label: string }[];
  selection: ChoiceSelection;
  onChange: (include: string[], exclude: string[]) => void;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === "true";
    } catch {
      return false;
    }
  });
  const { include, exclude } = selection;
  function toggle(value: string, mode: "include" | "exclude") {
    const own = mode === "include" ? include : exclude;
    const next = own.includes(value)
      ? own.filter((v) => v !== value)
      : [...own, value];
    onChange(
      mode === "include" ? next : include.filter((v) => v !== value),
      mode === "exclude" ? next : exclude.filter((v) => v !== value),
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
              localStorage.setItem(storageKey, String(next));
            } catch {
              /* Filtering remains usable. */
            }
          }}
        >
          <span>
            {title}
            {include.length || exclude.length
              ? ` · เอา ${include.length} · ไม่เอา ${exclude.length}`
              : ` (${options.length})`}
          </span>
          {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          <span>{expanded ? "ย่อ" : "ขยาย"}</span>
        </button>
      </legend>
      <div id={id} hidden={!expanded}>
        <small className="muted">
          เอา: ตรงรายการใดก็ได้ · ไม่เอา: ตัดรายการนั้นออก
        </small>
        <div>
          {options.map(({ value, label }) => (
            <div className="tag-filter-row" key={value}>
              <span title={label}>{label}</span>
              <button
                type="button"
                className={
                  include.includes(value) ? "include chosen" : "include"
                }
                aria-label={`เอา${itemName} ${label}`}
                aria-pressed={include.includes(value)}
                onClick={() => toggle(value, "include")}
              >
                เอา
              </button>
              <button
                type="button"
                className={
                  exclude.includes(value) ? "exclude chosen" : "exclude"
                }
                aria-label={`ไม่เอา${itemName} ${label}`}
                aria-pressed={exclude.includes(value)}
                onClick={() => toggle(value, "exclude")}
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
