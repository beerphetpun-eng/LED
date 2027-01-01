import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { installPortalHandshake } from "./portal-handshake";
import { MapContainer, TileLayer, useMapEvents } from "react-leaflet";
import L from "leaflet";
import {
  Compass,
  RefreshCw,
  SlidersHorizontal,
  MapPin,
  Bookmark,
  EyeOff,
  Star,
  Maximize2,
  Minimize2,
  X,
  Search,
  Database,
  PanelLeftClose,
  PanelLeftOpen,
  ArrowDownToLine,
  Settings as SettingsIcon,
  Tags,
} from "lucide-react";
import type {
  Property,
  Library,
  Filters,
  SyncResponse,
  Province,
  UserNotes,
  CaseBox,
  DetailAction,
  FacebookLibraryStatus,
  FacebookKind,
  Tag,
  PropertyTag,
} from "./catalog-types";
import { api, mapParcels, money, time } from "./catalog-api";
import { matchesUnitPrice, unitPriceBounds } from "../../shared/unit-price.mjs";
import { tagFilters, matchesTag } from "../../shared/tag-filter.mjs";
import { TagManager } from "./TagManager";
import { TagFilter } from "./TagFilter";
import { ChoiceFilter } from "./ChoiceFilter";
import {
  choiceFilters,
  matchesChoices,
  initialViewFilters,
} from "../../shared/choice-filter.mjs";
import {
  bangkokDay,
  matchesNextAuction,
  nextAuctionBounds,
} from "../../shared/auction-date.mjs";
import { approximateLocation, mapLocationLabel } from "./approximate-location";
import {
  PropertyMarkers,
  useMapLabelLayout,
  type PropertyPin,
} from "./PropertyMarkers";
import { SyncPanel } from "./SyncPanel";
import {
  GeocodingPanel,
  RetentionPanel,
  PublicHostingPanel,
} from "./SyncOperations";
import { PropertyDetails } from "./PropertyDetails";
import { EvidenceImage } from "./EvidenceImage";
import { AlertMenu } from "./AlertMenu";
import { PropertyTable } from "./PropertyTable";
import { FacebookLibrary } from "./FacebookLibrary";
import { OfficialReportSchedule } from "./OfficialAuctionReports";
import "leaflet/dist/leaflet.css";
import "./catalog.css";
const emptyLibrary: Library = {
  items: [],
  total: 0,
  facets: { provinces: [], districts: [], types: [], maxPrice: 0, maxRai: 0 },
};
function ViewMap({
  coordinates,
  full,
  visible,
  selected,
  focusSelected,
  onBackgroundClick,
  labelWidth,
  labelHeight,
}: {
  coordinates: L.LatLngTuple[];
  full: boolean;
  visible: boolean;
  selected: Property | null;
  focusSelected: boolean;
  onBackgroundClick: () => void;
  labelWidth: number;
  labelHeight: number;
}) {
  const map = useMapEvents({ click: onBackgroundClick });
  const key = JSON.stringify(coordinates);
  const fittedView = useRef("");
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width && entry.contentRect.height)
        map.invalidateSize();
    });
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  useEffect(() => {
    if (!visible) return;
    map.invalidateSize();
    const view = `${full}:${key}`;
    if (fittedView.current === view || selected) return;
    fittedView.current = view;
    if (coordinates.length)
      map.fitBounds(L.latLngBounds(coordinates), {
        paddingTopLeft: [labelWidth / 2 + 12, labelHeight + 12],
        paddingBottomRight: [labelWidth / 2 + 12, 18],
        maxZoom: 14,
      });
  }, [key, full, visible, selected?.id, labelWidth, labelHeight]);
  useEffect(() => {
    if (!focusSelected || !visible) return;
    if (!selected) return;
    const exact = mapParcels(selected)[0];
    const point = exact ?? approximateLocation(selected);
    if (point) map.flyTo([point.latitude, point.longitude], exact ? 16 : 12);
  }, [selected?.id, focusSelected, visible]);
  return null;
}
function App() {
  const [library, setLibrary] = useState<Library>(emptyLibrary),
    [sync, setSync] = useState<SyncResponse | null>(null),
    [geography, setGeography] = useState<Province[]>([]),
    [tags, setTags] = useState<Tag[]>([]),
    [tagsReady, setTagsReady] = useState(false),
    [tagLoadError, setTagLoadError] = useState(""),
    [tab, setTab] = useState("explore"),
    [syncTab, setSyncTab] = useState("settings"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(""),
    [detailAction, setDetailAction] = useState<DetailAction | null>(null),
    [facebookRefreshing, setFacebookRefreshing] = useState(false),
    [full, setFull] = useState(false),
    [mapTileError, setMapTileError] = useState(false),
    [mapLabels, setMapLabels] = useState(() => {
      try {
        const saved = JSON.parse(
          localStorage.getItem("land-radar-map-labels") || "{}",
        );
        return {
          unitPrice: saved?.unitPrice === true,
          stars: saved?.stars === true,
        };
      } catch {
        return { unitPrice: false, stars: false };
      }
    }),
    [filtersCollapsed, setFiltersCollapsed] = useState(true),
    [view, setView] = useState<"map" | "list">("map"),
    [listMode, setListMode] = useState<"cards" | "table">("table"),
    [image, setImage] = useState<{ url: string; caseBoxes?: CaseBox[] } | null>(
      null,
    ),
    [selected, setSelected] = useState<Property | null>(null),
    [focusSelected, setFocusSelected] = useState(false),
    [highlightedPin, setHighlightedPin] = useState<string | null>(null),
    [filters, setFilters] = useState<Filters>(() => {
      try {
        return initialViewFilters(
          localStorage.getItem("land-radar-view-filters"),
          localStorage.getItem("land-radar-initial-unit-price-applied") ===
            "true",
        );
      } catch {
        return initialViewFilters(null);
      }
    }),
    [loading, setLoading] = useState(true);
  const filtersRef = useRef(filters),
    tabRef = useRef(tab),
    tagRequest = useRef(0),
    tagWriteVersion = useRef(0),
    requestNumber = useRef(0),
    selectionRequest = useRef(0),
    activeDetailRequest = useRef<DetailAction | null>(null),
    facebookRequest = useRef(false),
    userWriteVersion = useRef(0),
    selectedId = useRef<string | null>(null);
  filtersRef.current = filters;
  tabRef.current = tab;
  selectedId.current = selected?.id || null;
  async function report<T>(label: string, fn: () => Promise<T>) {
    setBusy(label);
    setError("");
    try {
      return await fn();
    } catch (e) {
      setError((e as Error).message);
      throw e;
    } finally {
      setBusy("");
    }
  }
  const act = (label: string, fn: () => Promise<unknown>) => {
    void report(label, fn).catch(() => {});
  };
  async function loadLibrary() {
    const request = ++requestNumber.current;
    const unitBounds = unitPriceBounds(filtersRef.current);
    const dateBounds = nextAuctionBounds(filtersRef.current);
    const tagSelection = tagFilters(filtersRef.current);
    const choices = choiceFilters(filtersRef.current);
    const q = new URLSearchParams(
      Object.entries(filtersRef.current).filter(([, v]) => v !== ""),
    );
    const l = await api<Library>("/properties?" + q);
    if (request === requestNumber.current) {
      const reference = bangkokDay();
      setLibrary({
        ...l,
        items: l.items.filter(
          (property) =>
            matchesUnitPrice(property, unitBounds) &&
            matchesNextAuction(property, dateBounds, reference) &&
            matchesTag(property, tagSelection) &&
            matchesChoices(property, choices),
        ),
      });
      setLoading(false);
    }
  }
  async function loadTags() {
    const request = ++tagRequest.current;
    try {
      const data = await api<{ items: Tag[] }>("/tags");
      if (request !== tagRequest.current) return;
      setTags(data.items);
      setTagsReady(true);
      setTagLoadError("");
      const valid = new Set(data.items.map((tag) => tag.id));
      setFilters((current) => {
        try {
          const selection = tagFilters(current);
          const includeTags = selection.include
              .filter((id) => valid.has(id))
              .join(","),
            excludeTags = selection.exclude
              .filter((id) => valid.has(id))
              .join(",");
          return includeTags === (current.includeTags || "") &&
            excludeTags === (current.excludeTags || "")
            ? current
            : { ...current, includeTags, excludeTags };
        } catch {
          return current;
        }
      });
    } catch (e) {
      if (request === tagRequest.current) {
        setTagsReady(false);
        setTagLoadError(
          (e as Error).message === "ไม่พบ API"
            ? "ต้องเริ่ม Land Radar เวอร์ชันใหม่เพื่อเปิดใช้ระบบแท็ก"
            : (e as Error).message,
        );
      }
      throw e;
    }
  }
  async function createTag(name: string) {
    await api("/tags", "POST", { name });
    await loadTags();
  }
  async function deleteTag(id: string) {
    await api(`/tags/${id}`, "DELETE");
    tagWriteVersion.current++;
    requestNumber.current++;
    setSelected((current) =>
      current?.tag?.id === id ? { ...current, tag: null } : current,
    );
    setLibrary((current) => ({
      ...current,
      items: current.items.map((p) =>
        p.tag?.id === id ? { ...p, tag: null } : p,
      ),
    }));
    await loadTags();
  }
  async function saveTag(id: string, tagId: string | null) {
    const result = await api<{ tag: PropertyTag | null }>(
      `/properties/${id}/tag`,
      "PUT",
      { tagId },
    );
    tagWriteVersion.current++;
    requestNumber.current++;
    setSelected((current) =>
      current?.id === id ? { ...current, tag: result.tag } : current,
    );
    setLibrary((current) => ({
      ...current,
      items: current.items
        .map((p) => (p.id === id ? { ...p, tag: result.tag } : p))
        .filter((p) => matchesTag(p, tagFilters(filtersRef.current))),
    }));
    void loadTags().catch((e) => setError(e.message));
  }
  async function loadSync() {
    const s = await api<SyncResponse>("/sync");
    setSync(s);
    return s;
  }
  async function refreshFacebookLibrary(date?: string, kind?: FacebookKind) {
    if (facebookRequest.current || sync?.facebookLibrary?.running) return;
    facebookRequest.current = true;
    setFacebookRefreshing(true);
    try {
      const receipt = await api<FacebookLibraryStatus>(
        "/facebook/library/refresh",
        "POST",
        { ...(date ? { date } : {}), ...(kind ? { kind } : {}) },
      );
      setSync((current) =>
        current ? { ...current, facebookLibrary: receipt } : current,
      );
      await loadSync();
    } finally {
      facebookRequest.current = false;
      setFacebookRefreshing(false);
    }
  }
  async function refreshPropertyFacebook(id: string) {
    if (facebookRequest.current || sync?.facebookLibrary?.running) return;
    facebookRequest.current = true;
    setFacebookRefreshing(true);
    try {
      const receipt = await api<FacebookLibraryStatus>(
        `/properties/${id}/facebook/refresh`,
        "POST",
      );
      setSync((current) =>
        current ? { ...current, facebookLibrary: receipt } : current,
      );
      await loadSync();
    } finally {
      facebookRequest.current = false;
      setFacebookRefreshing(false);
    }
  }
  useEffect(() => {
    void loadTags().catch(() => {});
    act("กำลังเชื่อมต่อ", async () => {
      const [g] = await Promise.all([
        api<{ provinces: Province[] }>("/geography"),
        loadLibrary(),
        loadSync(),
      ]);
      setGeography(g.provinces);
    });
    let n = 0;
    let polling = false;
    const timer = setInterval(() => {
      if (polling) return;
      polling = true;
      void loadSync()
        .then(async (s) => {
          if (n % 3 === 0) void loadTags().catch(() => {});
          const refreshCatalog = ++n % 3 === 0 || !s.runtime.running;
          if (tabRef.current === "explore" && refreshCatalog) {
            await loadLibrary();
            const id = selectedId.current;
            if (id) {
              const version = userWriteVersion.current;
              const tagVersion = tagWriteVersion.current;
              const p = await api<Property>("/properties/" + id);
              if (selectedId.current === id)
                setSelected((current) =>
                  current?.id !== id
                    ? current
                    : {
                        ...p,
                        user:
                          version === userWriteVersion.current
                            ? p.user
                            : current.user,
                        tag:
                          tagVersion === tagWriteVersion.current
                            ? p.tag
                            : current.tag,
                      },
                );
            }
          }
        })
        .catch((e) => setError(e.message))
        .finally(() => {
          polling = false;
        });
    }, 3000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("land-radar-view-filters", JSON.stringify(filters));
      localStorage.setItem("land-radar-initial-unit-price-applied", "true");
    } catch {
      // Filtering still works when storage is disabled or full.
    }
    if (tab !== "explore") return;
    const timer = setTimeout(() => {
      void loadLibrary().catch((e) => {
        setLoading(false);
        setError(e.message);
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [filters, tab]);
  useEffect(() => {
    try {
      localStorage.setItem("land-radar-map-labels", JSON.stringify(mapLabels));
    } catch {
      /* Map labels still work when browser storage is unavailable. */
    }
  }, [mapLabels]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (image) setImage(null);
        else if (selected) closeDetails();
        else setFull(false);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [image, selected]);
  function filter(key: string, value: string) {
    setFilters((f) => ({
      ...f,
      [key]: value,
      ...(key === "province" ? { district: "" } : {}),
    }));
  }
  function closeDetails() {
    selectionRequest.current++;
    selectedId.current = null;
    setSelected(null);
    setHighlightedPin(null);
  }
  async function select(p: Pick<Property, "id">, focusMap = true) {
    const request = ++selectionRequest.current;
    await report("กำลังอ่านรายละเอียด", async () => {
      const d = await api<Property>("/properties/" + p.id);
      if (request !== selectionRequest.current) return;
      if (focusMap) setHighlightedPin(null);
      setFocusSelected(focusMap);
      selectedId.current = d.id;
      setSelected(d);
    });
  }
  async function saveUser(id: string, patch: Partial<UserNotes>) {
    await api<Property>(`/properties/${id}/user`, "PATCH", patch);
    userWriteVersion.current++;
    setSelected((current) =>
      current?.id === id
        ? { ...current, user: { ...current.user, ...patch } }
        : current,
    );
    void loadLibrary().catch((e) => setError(e.message));
  }
  async function runDetailAction<T>(
    action: DetailAction,
    work: () => Promise<T>,
  ) {
    if (activeDetailRequest.current)
      throw Error("กรุณารอให้งานปัจจุบันเสร็จก่อน");
    activeDetailRequest.current = action;
    setDetailAction(action);
    try {
      return await work();
    } finally {
      activeDetailRequest.current = null;
      setDetailAction(null);
    }
  }
  async function refreshDeeds(id: string) {
    return runDetailAction("deeds", async () => {
      try {
        const result = await api<{
          property: Property;
          confirmed: number;
          requested: number;
        }>(`/properties/${id}/deeds/refresh`, "POST");
        const { parcels, status } = result.property;
        setSelected((current) =>
          current?.id === id ? { ...current, parcels, status } : current,
        );
        return result;
      } finally {
        void loadLibrary().catch(() => {});
        void loadSync().catch(() => {});
      }
    });
  }
  async function refreshPhotos(id: string) {
    return runDetailAction("photos", async () => {
      const result = await api<{
        property: Property;
        checked: number;
        requested: number;
        complete: boolean;
      }>(`/properties/${id}/photos/refresh`, "POST");
      setSelected((current) =>
        current?.id === id
          ? { ...result.property, user: current.user }
          : current,
      );
      return result;
    });
  }
  function exportJSON() {
    const blob = new Blob([JSON.stringify(library.items, null, 2)], {
        type: "application/json",
      }),
      url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = "land-radar-properties.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const pins = library.items.flatMap<PropertyPin>((p) => {
    const exact = mapParcels(p);
    if (exact.length)
      return exact.map((v) => ({ p, v, key: `${p.id}:${v.deed}`, area: "" }));
    const estimate = approximateLocation(p);
    return estimate
      ? [{ p, v: estimate, key: `${p.id}:approximate`, area: estimate.area }]
      : [];
  });
  const confirmedPins = pins.filter(({ area }) => !area);
  const confirmedCount = new Set(confirmedPins.map(({ p }) => p.id)).size;
  const approximateCount = pins.length - confirmedPins.length;
  const pendingLocationCount = library.items.length - confirmedCount;
  const labelLayout = useMapLabelLayout(
    pins,
    mapLabels.unitPrice,
    mapLabels.stars,
  );
  const withoutPinCount = pendingLocationCount - approximateCount;
  const field = (
    label: string,
    key: string,
    options: string[] | { value: string; label: string }[],
  ) => (
    <label>
      {label}
      <select
        value={filters[key] || ""}
        onChange={(e) => filter(key, e.target.value)}
      >
        <option value="">ทั้งหมด</option>
        {options.map((o) =>
          typeof o === "string" ? (
            <option key={o} value={o}>
              {o}
            </option>
          ) : (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ),
        )}
      </select>
    </label>
  );
  const choices = choiceFilters(filters);
  function choiceField(
    title: string,
    name: "types" | "statuses" | "stars",
    options: { value: string; label: string }[],
  ) {
    const suffix = name[0].toUpperCase() + name.slice(1);
    return (
      <ChoiceFilter
        title={title}
        itemName={title}
        storageKey={`land-radar-${name}-filter-expanded`}
        options={options}
        selection={choices[name]}
        onChange={(include, exclude) =>
          setFilters((current) => ({
            ...current,
            ["include" + suffix]: JSON.stringify(include),
            ["exclude" + suffix]: JSON.stringify(exclude),
          }))
        }
      />
    );
  }
  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/">
          <span className="brand-symbol">
            <Compass />
          </span>
          <span>
            LAND<b>RADAR</b>
            <small>พื้นที่ที่คุณเลือก · ข้อมูลที่คุณติดตาม</small>
          </span>
        </a>
        <nav>
          <button
            aria-label="สำรวจทรัพย์"
            title="สำรวจทรัพย์"
            className={tab === "explore" ? "active" : ""}
            onClick={() => setTab("explore")}
          >
            <MapPin size={16} />
            <span className="menu-label">สำรวจทรัพย์</span>
          </button>
          <button
            aria-label="จัดการแท็ก"
            title="จัดการแท็ก"
            className={tab === "tags" ? "active" : ""}
            onClick={() => {
              closeDetails();
              setTab("tags");
            }}
          >
            <Tags size={16} />
            <span className="menu-label">แท็ก</span>
          </button>
          <button
            aria-label="ตั้งค่าซิงค์"
            title="ตั้งค่าซิงค์"
            className={tab === "sync" ? "active" : ""}
            onClick={() => setTab("sync")}
          >
            <SettingsIcon size={16} />
            <span className="menu-label">ตั้งค่าซิงค์</span>
          </button>
          <AlertMenu
            alerts={sync?.alerts || []}
            error={error}
            onClearError={() => setError("")}
            onDismiss={(id) =>
              act("รับทราบ", async () => {
                await api(`/alerts/${id}/resolve`, "POST");
                await loadSync();
              })
            }
          />
          <button
            aria-label="ส่งออก JSON"
            title="ส่งออก JSON"
            onClick={exportJSON}
            disabled={!library.items.length}
          >
            <ArrowDownToLine size={15} />{" "}
            <span className="menu-label">ส่งออก JSON</span>
          </button>
        </nav>
        <span className="db-badge">
          <Database size={14} />
          {sync ? "PostgreSQL · ในเครื่อง" : "กำลังเชื่อมต่อ"}
        </span>
      </header>
      {tab === "tags" ? (
        <TagManager
          tags={tags}
          ready={tagsReady}
          loadError={tagLoadError}
          onReload={loadTags}
          onCreate={createTag}
          onDelete={deleteTag}
        />
      ) : tab === "sync" ? (
        <main className="sync-page">
          <div
            className="result-tabs sync-tabs"
            role="tablist"
            aria-label="หน้าตั้งค่าซิงค์"
          >
            <button
              id="sync-settings-tab"
              role="tab"
              aria-selected={syncTab === "settings"}
              aria-controls="sync-settings-panel"
              onClick={() => setSyncTab("settings")}
            >
              ตั้งค่าการซิงค์
            </button>
            <button
              id="sync-geocode-tab"
              role="tab"
              aria-selected={syncTab === "geocode"}
              aria-controls="sync-geocode-panel"
              onClick={() => setSyncTab("geocode")}
            >
              ค้นพิกัด
            </button>
            <button
              id="sync-retention-tab"
              role="tab"
              aria-selected={syncTab === "retention"}
              aria-controls="sync-retention-panel"
              onClick={() => setSyncTab("retention")}
            >
              ลบข้อมูลหมดอายุ
            </button>
            <button
              id="sync-facebook-tab"
              role="tab"
              aria-selected={syncTab === "facebook"}
              aria-controls="sync-facebook-panel"
              onClick={() => setSyncTab("facebook")}
            >
              คลัง Facebook
            </button>
          </div>
          {syncTab === "facebook" && (
            <div
              id="sync-facebook-panel"
              role="tabpanel"
              aria-labelledby="sync-facebook-tab"
            >
              <OfficialReportSchedule status={sync?.officialReports} />
              {sync?.facebookLibrary && (
                <FacebookLibrary
                  status={sync.facebookLibrary}
                  onRefresh={refreshFacebookLibrary}
                  onImage={(url) => setImage({ url })}
                  onProperty={async (id) => {
                    setTab("explore");
                    await select({ id }, false);
                  }}
                />
              )}
            </div>
          )}
          <div
            hidden={syncTab !== "settings"}
            id="sync-settings-panel"
            role="tabpanel"
            aria-labelledby="sync-settings-tab"
          >
            <PublicHostingPanel hosting={sync?.hosting} />
            <section className="sync-strip">
              <div>
                <span
                  className={
                    sync?.runtime.running ? "status-dot pulsing" : "status-dot"
                  }
                />
                <strong>{sync?.runtime.message || "กำลังโหลดสถานะ"}</strong>
                <small>
                  {sync?.runtime.running
                    ? sync.runtime.status === "geocoding"
                      ? `ค้นพิกัดแล้ว ${sync.runtime.geoDone || 0}/${sync.runtime.geoTotal || 0} ประกาศ`
                      : `ขอบเขต ${sync.runtime.scopeIndex || 0}/${sync.runtime.scopeCount || 0} · ${sync.runtime.seen || 0} แถว · ${sync.runtime.pages || 0} หน้า · ข้ามรายการเดิม ${sync.runtime.skippedExisting || 0}`
                    : `ซิงค์อัตโนมัติ ${sync?.settings.enabled ? "เปิด" : "ปิด"} · รอบถัดไป ${time(sync?.runtime.nextRunAt)}`}
                </small>
              </div>
              <div className="sync-actions">
                {sync?.runtime.running ? (
                  <button
                    onClick={() =>
                      act("กำลังหยุด", async () => {
                        await api("/sync/cancel", "POST");
                        await loadSync();
                      })
                    }
                  >
                    หยุดซิงค์
                  </button>
                ) : (
                  <>
                    <button
                      disabled={!!busy || !sync}
                      onClick={() =>
                        act("เริ่มซิงค์", async () => {
                          await api("/sync/start", "POST");
                          await loadSync();
                        })
                      }
                    >
                      <RefreshCw size={15} />
                      ซิงค์ด้วยตนเอง
                    </button>
                  </>
                )}
              </div>
            </section>
            {sync && geography.length > 0 ? (
              <SyncPanel
                provinces={geography}
                initial={sync.settings}
                disabled={sync.runtime.running}
                onSave={(s) =>
                  report("บันทึกการตั้งค่า", async () => {
                    await api("/sync/settings", "PUT", {
                      ...s,
                      retention: sync.settings.retention,
                    });
                    await loadSync();
                  })
                }
              />
            ) : (
              <div className="empty">กำลังอ่านรายชื่อจังหวัดและอำเภอ…</div>
            )}
            <p className="muted">
              ระบบทำงานขณะโปรแกรมเปิดอยู่
              หากปิดเครื่องจะเริ่มตรวจรอบที่ครบกำหนดเมื่อเปิดอีกครั้ง
            </p>
          </div>
          <div
            id="sync-geocode-panel"
            role="tabpanel"
            aria-labelledby="sync-geocode-tab"
            hidden={syncTab !== "geocode"}
          >
            {sync && (
              <GeocodingPanel
                sync={sync}
                busy={!!busy}
                hasProperties={library.total > 0}
                onStart={() =>
                  act("ค้นพิกัด", async () => {
                    await api("/sync/geocode", "POST");
                    await loadSync();
                  })
                }
                onCancel={() =>
                  act("หยุดค้นพิกัด", async () => {
                    await api("/sync/cancel", "POST");
                    await loadSync();
                  })
                }
              />
            )}
          </div>
          <div
            id="sync-retention-panel"
            role="tabpanel"
            aria-labelledby="sync-retention-tab"
            hidden={syncTab !== "retention"}
          >
            {sync && (
              <RetentionPanel
                sync={sync}
                onSave={(retention) =>
                  report("บันทึกการตั้งค่าลบ", async () => {
                    await api("/sync/retention", "PUT", { retention });
                    await loadSync();
                  })
                }
              />
            )}
          </div>
        </main>
      ) : (
        <main
          className={`explorer${filtersCollapsed ? " filters-collapsed" : ""}`}
        >
          {filtersCollapsed && (
            <aside className="filter-rail">
              <button
                aria-label="เปิดแถบตัวกรอง"
                title="เปิดแถบตัวกรอง"
                aria-expanded={false}
                aria-controls="library-filters"
                onClick={() => setFiltersCollapsed(false)}
              >
                <PanelLeftOpen size={18} />
              </button>
            </aside>
          )}
          <aside
            className="filters"
            id="library-filters"
            hidden={filtersCollapsed}
          >
            <div className="filter-heading">
              <span className="eyebrow">YOUR PROPERTY LIBRARY</span>
              <button
                aria-label="ซ่อนแถบตัวกรอง"
                title="ซ่อนแถบตัวกรอง"
                aria-expanded={true}
                aria-controls="library-filters"
                onClick={() => setFiltersCollapsed(true)}
              >
                <PanelLeftClose size={18} />
              </button>
            </div>
            <h1>
              ทุกทรัพย์ที่ติดตาม
              <br />
              <em>ในแผนที่เดียว.</em>
            </h1>
            <p className="muted">
              กรองจากฐานข้อมูลของคุณ เปลี่ยนได้อิสระโดยไม่กระทบขอบเขตซิงค์
            </p>
            <div className="filter-title">
              <SlidersHorizontal size={16} />
              <strong>ตัวกรองแสดงผล</strong>
              <button onClick={() => setFilters({})}>ล้าง</button>
            </div>
            <label className="search-box">
              <Search size={16} />
              <input
                aria-label="ค้นหาทรัพย์"
                placeholder="เลขคดี โฉนด ลำดับ หรือคอมเมนต์"
                value={filters.q || ""}
                onChange={(e) => filter("q", e.target.value)}
              />
            </label>
            {field("จังหวัด", "province", library.facets.provinces)}
            {field("อำเภอ", "district", library.facets.districts)}
            {choiceField(
              "ประเภททรัพย์",
              "types",
              [
                ...new Set([
                  ...library.facets.types,
                  ...choices.types.include,
                  ...choices.types.exclude,
                ]),
              ].map((value) => ({ value, label: value })),
            )}
            {tagsReady && tags.length > 0 && (
              <TagFilter
                tags={tags}
                filters={filters}
                onChange={(include, exclude) =>
                  setFilters((current) => ({
                    ...current,
                    includeTags: include.join(","),
                    excludeTags: exclude.join(","),
                  }))
                }
              />
            )}
            <div className="range">
              <label>
                ราคารวมต่ำสุด
                <input
                  aria-label="ราคาต่ำสุด"
                  type="number"
                  min="0"
                  value={filters.minPrice || ""}
                  placeholder="0"
                  onChange={(e) => filter("minPrice", e.target.value)}
                />
              </label>
              <label>
                ราคารวมสูงสุด
                <input
                  aria-label="ราคาสูงสุด"
                  type="number"
                  min="0"
                  value={filters.maxPrice || ""}
                  placeholder={money(library.facets.maxPrice)}
                  onChange={(e) => filter("maxPrice", e.target.value)}
                />
              </label>
            </div>
            <small className="hint">
              สูงสุดในฐานข้อมูล ฿ {money(library.facets.maxPrice)}
            </small>
            <div className="range">
              <label>
                ราคาต่อหน่วยต่ำสุด
                <input
                  aria-label="ราคาต่อหน่วยต่ำสุด"
                  type="number"
                  min="0"
                  step="1"
                  value={filters.minUnitPrice || ""}
                  placeholder="0"
                  onChange={(e) => filter("minUnitPrice", e.target.value)}
                />
              </label>
              <label>
                ราคาต่อหน่วยสูงสุด
                <input
                  aria-label="ราคาต่อหน่วยสูงสุด"
                  type="number"
                  min="0"
                  step="1"
                  value={filters.maxUnitPrice || ""}
                  placeholder="ไม่จำกัด"
                  onChange={(e) => filter("maxUnitPrice", e.target.value)}
                />
              </label>
            </div>
            <small className="hint">
              ราคาปัดขึ้นตามตาราง · ที่ดิน บาท/ตรว · ห้องชุด บาท/ตรม
            </small>
            <div className="range">
              <label>
                เนื้อที่ต่ำสุด (ไร่)
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={filters.minRai || ""}
                  onChange={(e) => filter("minRai", e.target.value)}
                />
              </label>
              <label>
                เนื้อที่สูงสุด (ไร่)
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={filters.maxRai || ""}
                  onChange={(e) => filter("maxRai", e.target.value)}
                />
              </label>
            </div>
            {choiceField(
              "คะแนนดาว",
              "stars",
              [0, 1, 2, 3, 4, 5].map((n) => ({
                value: String(n),
                label: n + " ดาว",
              })),
            )}
            <fieldset className="auction-date-filter">
              <legend>วันประมูลถัดไป</legend>
              <div className="range">
                <label>
                  ตั้งแต่วันที่
                  <input
                    aria-label="วันประมูลถัดไปเริ่มต้น"
                    type="date"
                    value={filters.nextAuctionFrom || ""}
                    max={filters.nextAuctionTo || undefined}
                    onChange={(e) => filter("nextAuctionFrom", e.target.value)}
                  />
                </label>
                <label>
                  ถึงวันที่
                  <input
                    aria-label="วันประมูลถัดไปสิ้นสุด"
                    type="date"
                    value={filters.nextAuctionTo || ""}
                    min={filters.nextAuctionFrom || undefined}
                    onChange={(e) => filter("nextAuctionTo", e.target.value)}
                  />
                </label>
              </div>
            </fieldset>
            {choiceField("สถานะที่ผู้ใช้กรอก", "statuses", [
              { value: "auctioning", label: "ยังอยู่ในสถานะประมูล" },
              { value: "ended", label: "จบการประมูลแล้ว" },
              { value: "unset", label: "ยังไม่ระบุ" },
            ])}
            <label className="check bookmark-filter">
              <input
                type="checkbox"
                checked={filters.bookmarked === "true"}
                onChange={(e) =>
                  filter("bookmarked", e.target.checked ? "true" : "")
                }
              />
              <Bookmark size={15} />
              เฉพาะที่บุ๊กมาร์ก
            </label>
            <label className="check bookmark-filter">
              <input
                type="checkbox"
                checked={filters.showHidden === "true"}
                onChange={(e) =>
                  filter("showHidden", e.target.checked ? "true" : "")
                }
              />
              <EyeOff size={15} />
              แสดงทรัพย์ที่ซ่อนไว้
            </label>
          </aside>
          <section className="results">
            <div className="results-toolbar">
              <div
                className="result-tabs"
                role="tablist"
                aria-label="มุมมองผลค้นหา"
                onKeyDown={(e) => {
                  if (
                    !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)
                  )
                    return;
                  e.preventDefault();
                  const next =
                    e.key === "Home"
                      ? "map"
                      : e.key === "End"
                        ? "list"
                        : view === "map"
                          ? "list"
                          : "map";
                  setView(next);
                  document.getElementById(`${next}-tab`)?.focus();
                }}
              >
                <button
                  id="map-tab"
                  role="tab"
                  aria-selected={view === "map"}
                  tabIndex={view === "map" ? 0 : -1}
                  aria-controls="property-map"
                  onClick={() => setView("map")}
                >
                  <MapPin size={16} /> แผนที่
                </button>
                <button
                  id="list-tab"
                  role="tab"
                  aria-selected={view === "list"}
                  tabIndex={view === "list" ? 0 : -1}
                  aria-controls="property-list"
                  onClick={() => setView("list")}
                >
                  รายการทรัพย์
                </button>
              </div>
              {view === "map" && (
                <div
                  className="map-label-options"
                  role="group"
                  aria-label="ข้อมูลบนหมุดแผนที่"
                >
                  <label>
                    <input
                      type="checkbox"
                      aria-label="แสดงราคาต่อหน่วยบนแผนที่"
                      checked={mapLabels.unitPrice}
                      onChange={(e) =>
                        setMapLabels((current) => ({
                          ...current,
                          unitPrice: e.target.checked,
                        }))
                      }
                    />
                    ราคาต่อหน่วย
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      aria-label="แสดงดาวบนแผนที่"
                      checked={mapLabels.stars}
                      onChange={(e) =>
                        setMapLabels((current) => ({
                          ...current,
                          stars: e.target.checked,
                        }))
                      }
                    />
                    ดาว
                  </label>
                </div>
              )}
              <dl className="stats" aria-label="สรุปผลค้นหา">
                <div>
                  <dt>ทรัพย์ทั้งหมดในคลัง</dt>
                  <dd>{library.total}</dd>
                </div>
                <div>
                  <dt>ทรัพย์ตรงตัวกรอง</dt>
                  <dd>{library.items.length}</dd>
                </div>
              </dl>
              <dl
                className="stats location-stats"
                aria-label="พิกัดของทรัพย์ตรงตัวกรอง"
              >
                <div>
                  <dt>มีพิกัดยืนยัน</dt>
                  <dd>{confirmedCount}</dd>
                </div>
                <div title="ทรัพย์ที่ยังไม่มีพิกัดยืนยัน รวมหมุดโดยประมาณและทรัพย์ที่ยังไม่มีหมุด">
                  <dt>รอดำเนินการ</dt>
                  <dd>{pendingLocationCount}</dd>
                </div>
                <div>
                  <dt>พิกัดโดยประมาณ</dt>
                  <dd>{approximateCount}</dd>
                </div>
                <div>
                  <dt>ยังไม่มีหมุด</dt>
                  <dd>{withoutPinCount}</dd>
                </div>
              </dl>
              {view === "list" && (
                <label className="list-mode">
                  มุมมอง
                  <select
                    value={listMode}
                    onChange={(e) =>
                      setListMode(
                        e.target.value === "table" ? "table" : "cards",
                      )
                    }
                  >
                    <option value="table">ตาราง</option>
                    <option value="cards">การ์ด</option>
                  </select>
                </label>
              )}
            </div>
            <section
              id="property-map"
              role="tabpanel"
              aria-labelledby="map-tab"
              hidden={view !== "map"}
            >
              <div className={full ? "map-shell expanded" : "map-shell"}>
                <div className="map-label">
                  <MapPin size={15} />
                  <span>
                    <b>{pins.length} หมุด</b> · ยืนยัน {confirmedPins.length} ·
                    ประมาณ {approximateCount}
                    <small>ทรัพย์ที่มีหลายแปลงอาจแสดงหลายหมุด</small>
                  </span>
                </div>
                <button
                  className="expand-map"
                  aria-label={full ? "ย่อแผนที่" : "ขยายแผนที่"}
                  onClick={() => setFull((v) => !v)}
                >
                  {full ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                </button>
                <MapContainer
                  // Navigation can remove the map before a zoom transition ends.
                  zoomAnimation={false}
                  center={[18.7883, 98.9853]}
                  zoom={10}
                  zoomControl={true}
                >
                  <TileLayer
                    url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                    referrerPolicy="strict-origin-when-cross-origin"
                    attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
                    eventHandlers={{
                      loading: () => setMapTileError(false),
                      tileerror: () => setMapTileError(true),
                    }}
                  />
                  <ViewMap
                    coordinates={pins.map(({ v }) => [v.latitude, v.longitude])}
                    full={full}
                    visible={view === "map" && tab === "explore"}
                    selected={selected}
                    focusSelected={focusSelected}
                    onBackgroundClick={closeDetails}
                    labelWidth={labelLayout.width}
                    labelHeight={labelLayout.maxHeight}
                  />
                  <PropertyMarkers
                    pins={pins}
                    layout={labelLayout}
                    highlightedPin={highlightedPin}
                    onSelect={({ key, p }) => {
                      setHighlightedPin(key);
                      void select(p, false).catch(() => {});
                    }}
                  />
                </MapContainer>
                {mapTileError ? (
                  <div className="map-empty" role="status">
                    โหลดภาพพื้นหลังแผนที่ได้ไม่ครบ
                    <small>ลองรีเฟรชหน้า หรือเปิดแท็บรายการทรัพย์</small>
                  </div>
                ) : (
                  !pins.length && (
                    <div className="map-empty">
                      {library.items.length
                        ? "เปิดแท็บรายการทรัพย์เพื่อดูทรัพย์ที่ยังไม่มีพิกัด"
                        : "ผลค้นหาจะแสดงบนแผนที่นี้"}
                    </div>
                  )
                )}
              </div>
            </section>
            <section
              id="property-list"
              role="tabpanel"
              aria-labelledby="list-tab"
              hidden={view !== "list"}
            >
              {listMode === "table" ? (
                <PropertyTable
                  items={library.items}
                  onSelect={(p) => void select(p).catch(() => {})}
                />
              ) : (
                <div className="property-grid">
                  {library.items.map((p) => (
                    <button
                      className="property-card"
                      key={p.id}
                      onClick={() => void select(p).catch(() => {})}
                    >
                      <div className="card-top">
                        <span>ลำดับ {p.assetSequence}</span>
                        <span>
                          {p.user.bookmarked && (
                            <Bookmark size={14} fill="currentColor" />
                          )}
                          {p.user.stars > 0 && (
                            <>
                              <Star size={14} fill="currentColor" />
                              {p.user.stars}
                            </>
                          )}
                        </span>
                      </div>
                      <h3>{p.propertyType}</h3>
                      <p>
                        {p.subdistrict} · {p.district}
                      </p>
                      <small>
                        คดี {p.caseNumber} · โฉนด {p.deed || "—"}
                      </small>
                      <div className="card-bottom">
                        <span>{p.areaText}</span>
                        <strong>฿ {money(p.pricing.total)}</strong>
                      </div>
                      {p.pricing.carriesMortgage && (
                        <small>รวมจำนองติดไป</small>
                      )}
                      {p.pricing.warning && (
                        <small className="inline-error">
                          {p.pricing.warning}
                        </small>
                      )}
                      <div className="card-status">
                        <span>{mapLocationLabel(p)}</span>
                        <span>
                          {p.user.auctionStatus === "ended"
                            ? "จบประมูลแล้ว"
                            : p.user.auctionStatus === "auctioning"
                              ? "อยู่ระหว่างประมูล"
                              : "ยังไม่ระบุสถานะ"}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
              {!library.items.length && (
                <div className="empty">
                  <Compass size={32} />
                  <h3>
                    {loading
                      ? "กำลังอ่านข้อมูล…"
                      : library.total
                        ? "ไม่พบทรัพย์ตรงตัวกรอง"
                        : "เริ่มต้นคลังทรัพย์ชุดใหม่"}
                  </h3>
                  <p>
                    {library.total
                      ? "ลองปรับราคา พื้นที่ หรือดาวที่เลือก"
                      : "ค่าเริ่มต้นซิงค์เชียงใหม่ · เมืองเชียงใหม่ กดซิงค์เพื่อเริ่มดึงข้อมูล"}
                  </p>
                </div>
              )}
            </section>
            <footer>
              แหล่งข้อมูล: กรมบังคับคดี · LandsMaps · Facebook
              สำนักงานบังคับคดีเชียงใหม่
            </footer>
          </section>
        </main>
      )}
      {selected && (
        <PropertyDetails
          key={selected.id}
          property={selected}
          onClose={closeDetails}
          onSave={(patch) => saveUser(selected.id, patch)}
          tags={tags}
          tagsReady={tagsReady}
          onTag={(tagId) => saveTag(selected.id, tagId)}
          onManageTags={() => {
            closeDetails();
            setTab("tags");
          }}
          detailAction={detailAction}
          onRefreshDeeds={() => refreshDeeds(selected.id)}
          onRefreshPhotos={() => refreshPhotos(selected.id)}
          facebookStatus={sync?.facebookLibrary || null}
          facebookStarting={facebookRefreshing}
          onFacebookSync={() => refreshPropertyFacebook(selected.id)}
          onImage={(url, caseBoxes) => setImage({ url, caseBoxes })}
        />
      )}
      {image && (
        <div className="lightbox" role="dialog" aria-label="ภาพหลักฐาน">
          <button aria-label="ปิดภาพ" onClick={() => setImage(null)}>
            <X />
          </button>
          <a href={image.url} target="_blank" rel="noreferrer">
            เปิดไฟล์ภาพต้นฉบับ
          </a>
          <EvidenceImage
            url={image.url}
            boxes={image.caseBoxes}
            alt="ภาพหลักฐาน"
          />
        </div>
      )}
    </div>
  );
}
installPortalHandshake();
createRoot(document.getElementById("root")!).render(<App />);
