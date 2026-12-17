import { useMemo, useState } from "react";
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

export function mapLabelLayout(showUnitPrice: boolean, showStars: boolean) {
  const extraHeight = showUnitPrice || showStars ? 18 : 0;
  return {
    width: showUnitPrice ? (showStars ? 176 : 148) : 116,
    extraHeight,
    maxHeight: approximateHeight + extraHeight,
  };
}

function placePins(
  map: L.Map,
  pins: PropertyPin[],
  zoom: number,
  labelWidth: number,
  extraHeight: number,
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
  for (const pin of sorted) {
    const base = L.latLng(pin.v.latitude, pin.v.longitude);
    const origin = map.project(base, zoom);
    const height = (pin.area ? approximateHeight : exactHeight) + extraHeight;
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
  showUnitPrice,
  showStars,
  onSelect,
}: {
  pins: PropertyPin[];
  highlightedPin: string | null;
  showUnitPrice: boolean;
  showStars: boolean;
  onSelect: (pin: PropertyPin) => void;
}) {
  const [zoom, setZoom] = useState<number>();
  const map = useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  const { width: labelWidth, extraHeight } = mapLabelLayout(
    showUnitPrice,
    showStars,
  );
  const positions = useMemo(
    () => placePins(map, pins, zoom ?? map.getZoom(), labelWidth, extraHeight),
    [map, pins, zoom, labelWidth, extraHeight],
  );
  return pins
    .map((pin) => {
      const { p, key, area } = pin;
      const highlighted = highlightedPin === key;
      const height = (area ? approximateHeight : exactHeight) + extraHeight;
      const label = document.createElement("span");
      label.textContent = mapPinLabel(p);
      if (showUnitPrice || showStars) {
        const extra = document.createElement("small");
        extra.className = "pin-extra";
        if (showUnitPrice) {
          const { value, unit } = pricePerArea(p);
          const price = document.createElement("span");
          price.className = "pin-unit-price";
          price.textContent =
            value === null
              ? `—/${unit}`
              : `฿${money(Math.ceil(value))}/${unit}`;
          price.title = `ราคาต่อหน่วย ${price.textContent}`;
          extra.append(price);
        }
        if (showStars) {
          const stars = document.createElement("span");
          stars.className = "pin-stars";
          stars.textContent = `${p.user.stars} ${p.user.stars ? "★" : "☆"}`;
          stars.title = `คะแนน ${p.user.stars} จาก 5 ดาว`;
          extra.append(stars);
        }
        label.append(extra);
      }
      if (area) {
        const caption = document.createElement("small");
        caption.textContent = "พิกัดโดยประมาณ";
        label.append(caption);
      }
      const position = positions.get(key)!;
      return (
        <Marker
          key={key}
          position={position}
          zIndexOffset={highlighted ? 1000 : area ? -1 : 0}
          title={area ? `พิกัดโดยประมาณ · ${area}` : undefined}
          autoPanOnFocus={false}
          bubblingMouseEvents={false}
          icon={L.divIcon({
            className: `price-marker${area ? " approximate" : ""}${highlighted ? " highlighted" : ""}`,
            html: label,
            iconSize: [labelWidth, height],
            iconAnchor: [labelWidth / 2, height],
          })}
          eventHandlers={{ click: () => onSelect(pin) }}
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
