const groups = {
  types: { legacy: "type", value: (p) => p.propertyType || "" },
  statuses: {
    legacy: "auctionStatus",
    values: ["auctioning", "ended", "unset"],
    value: (p) => p.user?.auctionStatus || "unset",
  },
  stars: {
    legacy: "stars",
    values: ["0", "1", "2", "3", "4", "5"],
    value: (p) => String(p.user?.stars ?? 0),
  },
};

export function choiceFilters(filters = {}) {
  return Object.fromEntries(
    Object.entries(groups).map(([name, group]) => {
      const suffix = name[0].toUpperCase() + name.slice(1);
      const parse = (mode) => {
        const value = filters[mode + suffix];
        if (value === undefined || value === "") return [];
        let items;
        try {
          items = typeof value === "string" ? JSON.parse(value) : null;
        } catch {
          throw Error("ตัวกรองแบบเอา/ไม่เอาไม่ถูกต้อง: " + name);
        }
        if (
          !Array.isArray(items) ||
          items.some(
            (item) =>
              typeof item !== "string" ||
              !item.trim() ||
              (group.values && !group.values.includes(item)),
          )
        )
          throw Error("ตัวกรองแบบเอา/ไม่เอาไม่ถูกต้อง: " + name);
        return [...new Set(items)];
      };
      const include = parse("include"),
        exclude = parse("exclude");
      if (
        filters["include" + suffix] === undefined &&
        filters["exclude" + suffix] === undefined &&
        filters[group.legacy] !== undefined &&
        filters[group.legacy] !== ""
      ) {
        const legacy = filters[group.legacy];
        if (
          typeof legacy !== "string" ||
          (group.values && !group.values.includes(legacy))
        )
          throw Error("ตัวกรองแบบเอา/ไม่เอาไม่ถูกต้อง: " + name);
        include.push(legacy);
      }
      if (include.some((value) => exclude.includes(value)))
        throw Error("รายการเดียวกันไม่สามารถเลือกทั้งเอาและไม่เอา: " + name);
      return [name, { include, exclude }];
    }),
  );
}

export function matchesChoices(property, filters) {
  return Object.entries(groups).every(([name, group]) => {
    const { include, exclude } = filters[name];
    const value = group.value(property);
    return (
      (!include.length || include.includes(value)) && !exclude.includes(value)
    );
  });
}

// Migrate saved single selections without losing the user's other filters.
// Apply the lighter first view once, then respect even an explicitly cleared view.
export function initialViewFilters(raw, initialized = false) {
  let saved;
  try {
    saved = JSON.parse(raw ?? "{}");
  } catch {
    saved = {};
  }
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) saved = {};
  const filters = Object.fromEntries(
    Object.entries(saved).filter(([, value]) => typeof value === "string"),
  );
  for (const [name, group] of Object.entries(groups)) {
    if (filters[group.legacy]) {
      const suffix = name[0].toUpperCase() + name.slice(1);
      if (
        filters["include" + suffix] === undefined &&
        filters["exclude" + suffix] === undefined
      )
        filters["include" + suffix] = JSON.stringify([filters[group.legacy]]);
    }
    delete filters[group.legacy];
    const suffix = name[0].toUpperCase() + name.slice(1);
    try {
      choiceFilters({
        ["include" + suffix]: filters["include" + suffix],
        ["exclude" + suffix]: filters["exclude" + suffix],
      });
    } catch {
      delete filters["include" + suffix];
      delete filters["exclude" + suffix];
    }
  }
  if (!initialized && !filters.minUnitPrice && !filters.maxUnitPrice)
    filters.maxUnitPrice = "1000";
  return filters;
}
