import { useEffect, useMemo, useRef, useState } from "react";
import { Marker, Polyline, useMapEvents } from "react-leaflet";
import L from "leaflet";
import { mapPinLabel, money, pricePerArea } from "./catalog-api";
import type { Property } from "./catalog-types";

export type PropertyPin = {
  p: Property;
  v: { latitude: number; longitude: number };
  key: string;
  area: string;
};

const exactHeight = 30;
const approximateHeight = 45;
const gap = 6;

type Label = {
  base: string;
  unitPrice: string | null;
  unitTitle: string;
  stars: string | null;
  width: number;
  height: number;
  tag: string | null;
};
type LabelLayout = {
  labels: Map<string, Label>;
  width: number;
  maxHeight: number;
};

export function useMapLabelLayout(
  pins: PropertyPin[],
  showUnitPrice: boolean,
  showStars: boolean,
): LabelLayout {
  const [fontVersion, setFontVersion] = useState(0);
  const cache = useRef(new Map<string, number>());
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (active) {
        cache.current.clear();
        setFontVersion((v) => v + 1);
      }
    };
    void document.fonts.ready.then(refresh);
    document.fonts.addEventListener("loadingdone", refresh);
    return () => {
      active = false;
      document.fonts.removeEventListener("loadingdone", refresh);
    };
  }, []);
  return useMemo(() => {
    const context = document.createElement("canvas").getContext("2d");
    // Share the actual label font with CSS, even while the map tab is unmounted.
    const family = getComputedStyle(document.documentElement)
      .getPropertyValue("--map-label-font-family")
      .trim();
    if (cache.current.size > 8000) cache.current.clear();
    const measure = (text: string, size: number, weight: number) => {
      const font = `${weight} ${size}px ${family}`,
        key = `${font}:${text}`;
      const saved = cache.current.get(key);
      if (saved !== undefined) return saved;
      if (context) context.font = font;
      const width =
        context?.measureText(text).width ?? text.length * size * 0.65;
      cache.current.set(key, width);
      return width;
    };
    const labels = new Map<string, Label>();
    let width = 0,
      maxHeight = exactHeight;
    for (const { p, key, area } of pins) {
      const base = mapPinLabel(p);
      let contentWidth = measure(base, 11, 600);
      let unitPrice: string | null = null,
        unitTitle = "";
      if (showUnitPrice) {
        const { value, unit } = pricePerArea(p);
        unitPrice =
          value === null
            ? `—/${unit}`
            : value < 1000
              ? `${money(Math.ceil(value))}/${unit}`
              : `${money(Math.ceil(value / 1000))}k/${unit}`;
        unitTitle =
          value === null
            ? "ไม่ระบุราคาต่อหน่วย"
            : `ราคาต่อหน่วย ${money(Math.ceil(value))}/${unit}`;
        contentWidth += measure(` | ${unitPrice}`, 10, 500);
      }
      const stars = showStars
        ? `${p.user.stars}${p.user.stars ? "★" : "☆"}`
        : null;
      if (stars !== null)
        contentWidth += measure(" | ", 10, 500) + measure(stars, 10, 700);
      if (area)
        contentWidth = Math.max(
          contentWidth,
          measure("พิกัดโดยประมาณ", 10, 600),
        );
      const tag = p.tag?.name ?? null;
      if (tag !== null)
        contentWidth = Math.max(
          contentWidth,
          Math.min(measure(tag, 10, 600), 200) + 10,
        );
      // Four-pixel side padding plus two-pixel borders, matching catalog.css.
      const labelWidth = Math.ceil(contentWidth) + 12;
      const height =
        (area ? approximateHeight : exactHeight) + (tag !== null ? 18 : 0);
      labels.set(key, {
        base,
        unitPrice,
        unitTitle,
        stars,
        width: labelWidth,
        height,
        tag,
      });
      width = Math.max(width, labelWidth);
      maxHeight = Math.max(maxHeight, height);
    }
    return { labels, width, maxHeight };
  }, [pins, showUnitPrice, showStars, fontVersion]);
}

function placePins(
  map: L.Map,
  pins: PropertyPin[],
  zoom: number,
  labels: Map<string, Label>,
  previous?: { positions: Map<string, L.LatLng>; labels: Map<string, Label> },
) {
  const occupied: L.Bounds[] = [];
  const positions = new Map<string, L.LatLng>();
  const size = map.getSize();
  const center = map.project(map.getCenter(), zoom);
  const viewport = L.bounds(
    center.subtract(size.divideBy(2)),
    center.add(size.divideBy(2)),
  );
  const sorted = [...pins].sort(
    (a, b) => Number(!!a.area) - Number(!!b.area) || a.key.localeCompare(b.key),
  );
  // Keep unaffected pins in their existing slots when just one label changes.
  for (const pin of sorted) {
    const position = previous?.positions.get(pin.key);
    const old = previous?.labels.get(pin.key),
      label = labels.get(pin.key)!;
    if (!position || old?.width !== label.width || old.height !== label.height)
      continue;
    const point = map.project(position, zoom);
    occupied.push(
      L.bounds(
        [point.x - label.width / 2 - gap / 2, point.y - label.height - gap / 2],
        [point.x + label.width / 2 + gap / 2, point.y + gap / 2],
      ),
    );
    positions.set(pin.key, position);
  }
  for (const pin of sorted) {
    if (positions.has(pin.key)) continue;
    const labelWidth = labels.get(pin.key)!.width;
    const base = L.latLng(pin.v.latitude, pin.v.longitude);
    const origin = map.project(base, zoom);
    const height = labels.get(pin.key)!.height;
    const boundsAt = (point: L.Point) =>
      L.bounds(
        [point.x - labelWidth / 2 - gap / 2, point.y - height - gap / 2],
        [point.x + labelWidth / 2 + gap / 2, point.y + gap / 2],
      );
    let point = origin;
    let bounds = boundsAt(point);
    const preferVisible = viewport.contains(origin);
    if (
      pin.area &&
      (occupied.some((other) => bounds.overlaps(other)) ||
        (preferVisible && !viewport.contains(bounds)))
    ) {
      // Prefer readable slots inside the viewport, then fall back outside if full.
      let found = false;
      const maxVisibleRing =
        Math.ceil(
          Math.max(size.x / (labelWidth + gap), size.y / (height + gap)),
        ) + 1;
      for (let pass = 0; !found && pass < 2; pass++) {
        const keepVisible = preferVisible && pass === 0;
        for (
          let ring = 0;
          !found && (!keepVisible || ring <= maxVisibleRing);
          ring++
        ) {
          for (let y = -ring; y <= ring && !found; y++) {
            for (let x = -ring; x <= ring && !found; x++) {
              if (Math.max(Math.abs(x), Math.abs(y)) !== ring) continue;
              point = origin.add([x * (labelWidth + gap), y * (height + gap)]);
              bounds = boundsAt(point);
              found =
                (!keepVisible || viewport.contains(bounds)) &&
                !occupied.some((other) => bounds.overlaps(other));
            }
          }
        }
      }
    }
    occupied.push(bounds);
    positions.set(
      pin.key,
      point === origin ? base : map.unproject(point, zoom),
    );
  }
  return positions;
}

export function PropertyMarkers({
  pins,
  highlightedPin,
  layout,
  onSelect,
}: {
  pins: PropertyPin[];
  highlightedPin: string | null;
  layout: LabelLayout;
  onSelect: (pin: PropertyPin) => void;
}) {
  const [zoom, setZoom] = useState<number>();
  const map = useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  const previous = useRef<
    | {
        key: string;
        positions: Map<string, L.LatLng>;
        labels: Map<string, Label>;
      }
    | undefined
  >(undefined);
  const geometry = JSON.stringify(
    pins.map(({ key, v, area }) => [key, v.latitude, v.longitude, area]),
  );
  const positions = useMemo(() => {
    const level = zoom ?? map.getZoom(),
      size = map.getSize();
    const key = `${geometry}:${level}:${size.x}:${size.y}`;
    const saved = previous.current?.key === key ? previous.current : undefined;
    const positions = placePins(map, pins, level, layout.labels, saved);
    previous.current = { key, positions, labels: layout.labels };
    return positions;
  }, [map, pins, zoom, layout.labels]);
  return pins
    .map((pin) => {
      const { key } = pin;
      return (
        <PropertyMarker
          key={key}
          pin={pin}
          highlighted={highlightedPin === key}
          content={layout.labels.get(key)!}
          position={positions.get(key)!}
          onSelect={onSelect}
        />
      );
    })
    .concat(
      pins.flatMap(({ key, v, area }) => {
        const position = positions.get(key);
        if (
          !area ||
          highlightedPin !== key ||
          !position ||
          position.equals([v.latitude, v.longitude])
        )
          return [];
        return [
          <Polyline
            key={key + ":reference"}
            positions={[[v.latitude, v.longitude], position]}
            interactive={false}
            pathOptions={{ color: "#53665a", dashArray: "4 5", weight: 2 }}
          />,
        ];
      }),
    );
}

function PropertyMarker({
  pin,
  highlighted,
  content,
  position,
  onSelect,
}: {
  pin: PropertyPin;
  highlighted: boolean;
  content: Label;
  position: L.LatLng;
  onSelect: (pin: PropertyPin) => void;
}) {
  const { p, area } = pin;
  const location = useMemo(
    () => L.latLng(position.lat, position.lng),
    [position.lat, position.lng],
  );
  const { base, unitPrice, unitTitle, stars, width, height, tag } = content;
  const icon = useMemo(() => {
    const label = document.createElement("span");
    label.textContent = base;
    if (unitPrice !== null || stars !== null) {
      const extra = document.createElement("small");
      extra.className = "pin-extra";
      if (unitPrice !== null) {
        const price = document.createElement("span");
        price.className = "pin-unit-price";
        price.textContent = unitPrice;
        price.title = unitTitle;
        extra.append(document.createTextNode(" | "), price);
      }
      if (stars !== null) {
        const starLabel = document.createElement("span");
        starLabel.className = "pin-stars";
        starLabel.textContent = stars;
        starLabel.title = `คะแนน ${p.user.stars} จาก 5 ดาว`;
        extra.append(document.createTextNode(" | "), starLabel);
      }
      label.append(extra);
    }
    if (tag !== null) {
      const badge = document.createElement("span");
      badge.className = "pin-tag";
      badge.textContent = tag;
      badge.title = `แท็ก: ${tag}`;
      label.append(badge);
    }
    if (area) {
      const caption = document.createElement("small");
      caption.textContent = "พิกัดโดยประมาณ";
      label.append(caption);
    }
    return L.divIcon({
      className: `price-marker${area ? " approximate" : ""}${highlighted ? " highlighted" : ""}`,
      html: label,
      iconSize: [width, height],
      iconAnchor: [width / 2, height],
    });
  }, [
    base,
    unitPrice,
    unitTitle,
    stars,
    width,
    height,
    tag,
    area,
    highlighted,
    p.user.stars,
  ]);
  return (
    <Marker
      position={location}
      zIndexOffset={highlighted ? 1000 : area ? -1 : 0}
      title={area ? `พิกัดโดยประมาณ · ${area}` : undefined}
      autoPanOnFocus={false}
      bubblingMouseEvents={false}
      icon={icon}
      eventHandlers={{ click: () => onSelect(pin) }}
    />
  );
}
