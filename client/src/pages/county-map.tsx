import { useEffect, useMemo, useRef, useState } from "react";
import { MapShell } from "@/components/county-map/MapShell";
import { CountyMap, type AreaLayerData } from "@/components/county-map/CountyMap";
import { TractPanel } from "@/components/county-map/TractPanel";
import { MapLegend } from "@/components/county-map/MapLegend";
import { MapFooter } from "@/components/county-map/MapFooter";
import { AddressLookup } from "@/components/county-map/AddressLookup";
import { LayerPanel } from "@/components/county-map/LayerPanel";
import { VacancyPanel } from "@/components/county-map/VacancyPanel";
import { VACANCY_STATES, type VacCountyFile, type VacTractFile } from "@/lib/vacancyLayer";
import { BASEMAP, BASEMAP_CHOICES } from "@/lib/mapTiles";
import {
  PARCEL_LAYER_STUB, STATE_NAMES, TRACT_COPY, addPin, topAreaPins, areaName, levelForZoom, sourceLineTract, toFeatureCollection,
  type AreaFile, type AreaRec, type Level, type ShadeLevel, type TractIndex,
} from "@/lib/tractRci";
import { CountyBarsPanel, PageStatement } from "@/components/county-map/CountyBarsPanel";
import {
  BAR_ORDER, COPY, type CountyRciData, type CountyRec, type DetailMap, type GroupKey,
} from "@/lib/countyRci";
import { PAGE_STATES, findCountyByName, indexToRecs, mapHash, parseMapHash, type CountyIndex } from "@/lib/mapLoad";
import { PROD_BASEMAPS, OSM_DEV_BASEMAP } from "@/lib/mapTiles";

// Deep link read once on load (UX acceptance item 4): county, pinned areas, zoom + centre, geography lock, bar, basemap.
const URL0 = typeof location !== "undefined" ? parseMapHash(location.hash) : {};

const BASE = "/data/county-rci/";
const TBASE = "/data/tract-rci/";
const VBASE = "/data/vacancy/";   // PR3 layer: fetched only after the layer is switched on
const fileCache = new Map<string, Promise<any>>();
// Lazy loading (9:25 PM scope): first paint fetches only the light county index + outlines. The full county file is fetched
// when a state or county is picked; the detail file when a county is picked; a state's tract/block-group file only on zoom.
const getOnce = <T,>(url: string): Promise<T> => {
  if (!fileCache.has(url)) fileCache.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(url + " " + r.status); return r.json(); }).catch((e) => { fileCache.delete(url); throw e; }));
  return fileCache.get(url)!;
};

export default function CountyMapPage() {
  const [index, setIndex] = useState<CountyRec[] | null>(null);
  const [geo, setGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  const [data, setData] = useState<CountyRciData | null>(null);
  const [dataErr, setDataErr] = useState(false);
  const [detail, setDetail] = useState<DetailMap | null>(null);
  const [detailError, setDetailError] = useState(false);
  const [err, setErr] = useState(false);
  const [bar, setBar] = useState<GroupKey>(URL0.b ?? "R");
  const [sel, setSel] = useState<string | null>(URL0.c ?? null);
  const [st, setSt] = useState<string>("");
  const [lookupNote, setLookupNote] = useState<string | null>(null);

  const loadBase = () => {
    setErr(false);
    Promise.all([getOnce<CountyIndex>(BASE + "county_rci_index.json"), getOnce<GeoJSON.FeatureCollection>(BASE + "counties.geojson")])
      .then(([i, g]) => { setIndex(indexToRecs(i)); setGeo(g); })
      .catch(() => setErr(true));
  };
  useEffect(loadBase, []);
  const wantFull = !!(st || sel);
  useEffect(() => { if (wantFull && !data && !dataErr) getOnce<CountyRciData>(BASE + "county_rci.json").then(setData).catch(() => setDataErr(true)); }, [wantFull, data, dataErr]);
  useEffect(() => { if (sel && !detail) getOnce<DetailMap>(BASE + "county_rci_detail.json").then(setDetail).catch(() => { setDetail({}); setDetailError(true); }); }, [sel, detail]);

  const lite = useMemo(() => new Map((index ?? []).map((c) => [c.g, c] as [string, CountyRec])), [index]);
  const full = useMemo(() => new Map((data?.counties ?? []).map((c) => [c.g, c] as [string, CountyRec])), [data]);
  const byGeoid = full.size ? full : lite;
  const states = useMemo(() => Array.from(new Set((index ?? []).map((c) => c.s))).sort(), [index]);
  const liteCur = sel ? lite.get(sel) ?? null : null;
  const cur = sel ? full.get(sel) ?? null : null;
  useEffect(() => { if (liteCur) setSt(liteCur.s); }, [liteCur]);
  const inState = useMemo(() => (index ?? []).filter((c) => c.s === st).sort((a, b) => a.n.localeCompare(b.n)), [index, st]);

  // ---- zoom-driven geography with a lock (pattern 2); tract popover (3); compare (5); parcel stub (4) ----
  const [zoom, setZoom] = useState(4);
  const [lock, setLock] = useState<Level | null>(URL0.g ?? null);
  const [tidx, setTidx] = useState<TractIndex | null>(null);
  const [tidxErr, setTidxErr] = useState(false);
  const [afile, setAfile] = useState<{ key: string; file: AreaFile } | null>(null);
  const [afileErr, setAfileErr] = useState(false);
  const [pins, setPins] = useState<string[]>([]);
  const [pinNote, setPinNote] = useState<string | null>(null);
  const pendingPin = useRef<string[] | null>(URL0.t ?? null);
  const [view, setView] = useState<{ z: number; ll: [number, number] } | null>(URL0.z && URL0.ll ? { z: URL0.z, ll: URL0.ll } : null);
  const level: Level = sel ? levelForZoom(zoom, lock) : "county";
  const stFips = sel?.slice(0, 2) ?? "";
  const stEntry = tidx?.states[stFips];
  useEffect(() => { if (sel && !tidx && !tidxErr) getOnce<TractIndex>(TBASE + "index.json").then(setTidx).catch(() => setTidxErr(true)); }, [sel, tidx, tidxErr]);
  useEffect(() => {
    if (level === "county" || !stEntry) return;
    const f = stEntry.files[level as ShadeLevel].file;
    if (afile?.key === f) return;
    setAfileErr(false);
    getOnce<AreaFile>(TBASE + f).then((file) => setAfile({ key: f, file })).catch(() => setAfileErr(true));
  }, [level, stEntry, afile]);
  const stateName = (fips: string, postal?: string) => STATE_NAMES[fips] ?? postal ?? "";
  const areas: AreaLayerData | null = useMemo(() => {
    if (!sel || level === "county" || !tidx || !afile || !stEntry || afile.key !== stEntry.files[level as ShadeLevel].file) return null;
    const recs = afile.file.features.filter((f) => f.g.startsWith(sel));
    return { fc: toFeatureCollection(afile.file, sel), byG: new Map(recs.map((r) => [r.g, r] as [string, AreaRec])), idx: tidx, countyLabel: liteCur ? `${liteCur.n}, ${liteCur.s}` : sel };
  }, [sel, level, tidx, afile, stEntry, liteCur]);
  const [demandOn, setDemandOn] = useState(true);
  const [pinsOn, setPinsOn] = useState(true);
  // ---- PR3 "Empty or worn-out buildings" (off by default; never changes the demand bars) ----
  const [vacOn, setVacOn] = useState(false);
  const [vacUS, setVacUS] = useState<VacCountyFile | null>(null);
  const [vacTr, setVacTr] = useState<VacTractFile | null>(null);
  const [vacErr, setVacErr] = useState(false);
  const vacStateBuilt = (VACANCY_STATES as readonly string[]).includes(stFips);
  useEffect(() => { if (vacOn && !vacUS) getOnce<VacCountyFile>(VBASE + "us_counties.json").then(setVacUS).catch(() => setVacErr(true)); }, [vacOn, vacUS]);
  useEffect(() => {
    if (!vacOn || !vacStateBuilt || vacTr?.state === stFips) return;
    getOnce<VacTractFile>(VBASE + stFips + "_tract.json").then(setVacTr).catch(() => setVacErr(true));
  }, [vacOn, vacStateBuilt, stFips, vacTr]);
  const [basemap, setBasemap] = useState(() => [...PROD_BASEMAPS, ...(BASEMAP.id === "osm" ? [OSM_DEV_BASEMAP] : [])].find((b) => b.id === URL0.m) ?? BASEMAP);
  // URL state (deep-linkable; replaceState only, nothing stored). The address typed in the search box is never put in the URL.
  useEffect(() => {
    if (!sel) return;
    history.replaceState(null, "", mapHash({ c: sel, t: pins, z: view?.z, ll: view?.ll, g: lock ?? undefined, b: bar, m: basemap.id }));
  }, [sel, pins.join(","), view?.z, view?.ll?.[0], view?.ll?.[1], lock, bar, basemap.id]);
  const topPins = useMemo(() => (pinsOn && areas && afile && sel ? topAreaPins(afile.file, sel) : null), [pinsOn, areas, afile, sel]);
  useEffect(() => { if (pendingPin.current && !areas) return; setPins(pendingPin.current ?? []); pendingPin.current = null; setPinNote(null); }, [sel, level, !!areas]);
  const onArea = (g: string) => { const next = addPin(pins, g); if (next) { setPins(next); setPinNote(null); } else setPinNote(TRACT_COPY.mixedRefused); };

  const pickCounty = (g: string | null) => { setLookupNote(null); setSel(g); };
  const onAddress = (county: string, tract: string | null) => {
    if (!lite.has(county)) { setLookupNote(PAGE_STATES.addressNoCounty); return; }
    setLookupNote(null);
    if (tract) { pendingPin.current = [tract]; setLock("tract"); }   // only the county and tract FIPS are kept; the address itself is not
    setSel(county);
  };

  return (
    <MapShell>
        <div className="mx-auto px-4 md:px-10 pt-3 pb-6 md:py-8" style={{ maxWidth: "1200px" }}>
          <h1 className="font-serif text-xl md:text-3xl tracking-tight mb-0.5 md:mb-2">{COPY.header}</h1>
          <p className="text-[11px] leading-snug md:text-base text-muted-foreground max-w-3xl mb-2 md:mb-6">{COPY.subhead}</p>
          {err && (
            <div role="alert" className="text-sm mb-4 border rounded p-3" data-testid="load-error">
              {PAGE_STATES.loadFailed} <button type="button" className="underline" onClick={() => { fileCache.clear(); loadBase(); }}>Try again</button>
            </div>
          )}
          {!err && !index && <p role="status" aria-live="polite" className="text-sm mb-4" data-testid="loading">{PAGE_STATES.loading}</p>}
          {/* Phone: before a county is picked the labels sit above full-width selects so "Choose a state" / "Choose a county" fit;
              after the pick the labels sit inline so the map and the three bars fit on the first screen. */}
          <div className={`grid ${sel ? "grid-cols-[auto_1fr]" : "grid-cols-2"} gap-x-3 gap-y-1.5 sm:flex sm:flex-row sm:flex-wrap sm:items-end sm:gap-4 ${sel ? "mb-2" : "mb-1.5"} sm:mb-4`}>
            <label className={`${sel ? "flex items-center gap-1.5" : "block"} sm:block text-xs sm:text-sm min-w-0`} htmlFor="state-picker"><span className={sel ? "" : "max-sm:sr-only"}>State</span>
              <select id="state-picker" className={`block ${sel ? "w-[4.5rem]" : "w-full"} sm:w-auto min-h-[44px] text-base md:text-sm border rounded px-2 py-2 bg-background`} value={st} onChange={(e) => { setSt(e.target.value); pickCounty(null); }} data-testid="state-picker" disabled={!index}>
                <option value="">Choose a state</option>
                {states.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label className={`${sel ? "flex items-center gap-1.5" : "block"} sm:block text-xs sm:text-sm min-w-0`} htmlFor="county-picker"><span className={sel ? "" : "max-sm:sr-only"}>County</span>
              <select id="county-picker" className="block w-full min-w-0 sm:w-auto min-h-[44px] text-base md:text-sm border rounded px-2 py-2 bg-background sm:min-w-[14rem]" value={sel ?? ""} onChange={(e) => pickCounty(e.target.value || null)} disabled={!st} data-testid="county-picker">
                <option value="">Choose a county</option>
                {inState.map((c) => <option key={c.g} value={c.g}>{c.n}</option>)}
              </select>
            </label>
            <fieldset className="text-sm col-span-2 min-w-0">
              <legend className={`mb-0.5 sm:mb-1 text-[11px] sm:text-sm ${sel ? "" : "max-sm:sr-only"}`}>Color the map by</legend>
              {/* One row of three on the phone, nothing clipped: a long label breaks onto two lines inside its own 44px button. */}
              <div className="grid grid-cols-[auto_1fr_1fr] gap-1.5 sm:flex sm:flex-wrap sm:gap-2" role="radiogroup" aria-label="Color the map by">
                {BAR_ORDER.map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={bar === k} onClick={() => setBar(k)}
                    className={`min-w-0 min-h-[44px] px-2 sm:px-3 py-1 sm:py-2 rounded-2xl sm:rounded-full border text-xs sm:text-sm leading-tight sm:leading-none sm:whitespace-nowrap ${bar === k ? "bg-[#1f2937] text-white border-[#1f2937]" : "bg-background"}`} data-testid={`map-bar-${k}`}>
                    {COPY.barLabels[k].split(" (")[0]}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
          <div className="grid lg:grid-cols-[1fr_380px] gap-2 lg:gap-6">
            {/* Phone (below lg) after a county pick: the map is the hero, directly followed by the three summary bars; the legend,
                geography controls, address search and layers follow. Before a pick the legend stays first, then the map. Desktop unchanged. */}
            <div className="contents lg:block min-w-0">
              <div className={`${sel ? "order-3" : "order-1"} lg:order-none min-w-0`}><MapLegend level={level} bar={bar} lodesLine={tidx && stEntry ? sourceLineTract(tidx, stFips) : null} showPerBar={!sel} /></div>
              <div className={`relative lg:mt-2 ${sel ? "order-1" : "order-2"} lg:order-none min-w-0`}>
                <CountyMap geojson={geo} byGeoid={byGeoid} bar={bar} selected={sel} onSelect={pickCounty} areas={areas} pins={pins} onArea={onArea} onZoom={setZoom} basemap={basemap} demand={demandOn} topPins={topPins}
                  initialView={URL0.z && URL0.ll ? { z: URL0.z, ll: URL0.ll } : null} onMove={(z, ll) => setView({ z, ll })} />
                {sel && zoom >= PARCEL_LAYER_STUB.minZoom && (
                  <div className="absolute bottom-2 left-2 z-[500] bg-background/90 border rounded px-2 py-1 text-xs max-w-[18rem]" data-testid="parcel-stub">{TRACT_COPY.parcelStub}</div>
                )}
              </div>
              {sel && (
                <div className="flex flex-wrap items-center gap-3 lg:mt-2 text-xs order-4 lg:order-none min-w-0" data-testid="geo-controls">
                  <span>Showing: <strong>{level === "county" ? "counties" : level === "tract" ? "census tracts in this county" : "block groups in this county"}</strong></span>
                  <label>Geography
                    <select className="ml-1 min-h-[44px] text-base md:text-xs border rounded px-1 py-1 bg-background" value={lock ?? "auto"} onChange={(e) => setLock(e.target.value === "auto" ? null : (e.target.value as Level))} data-testid="geo-lock" aria-label={TRACT_COPY.lock}>
                      <option value="auto">Follow zoom</option><option value="county">Counties</option><option value="tract">Census tracts</option><option value="bg">Block groups</option>
                    </select>
                  </label>
                  {areas && (
                    <label>Pin an area
                      <select className="ml-1 min-h-[44px] text-base md:text-xs border rounded px-1 py-1 bg-background max-w-[14rem]" value="" onChange={(e) => e.target.value && onArea(e.target.value)} data-testid="area-picker" aria-label="Pin a census tract or block group in this county (keyboard alternative to clicking the map)">
                        <option value="">Choose an area</option>
                        {Array.from(areas.byG.keys()).sort().map((g) => <option key={g} value={g}>{areaName(g)}{pins.includes(g) ? " (pinned)" : ""}</option>)}
                      </select>
                    </label>
                  )}
                  {level === "county" && <span className="text-muted-foreground">{TRACT_COPY.zoomPrompt}</span>}
                  {tidx && !stEntry && <span>{tidx.no_lodes_states[stFips] ?? TRACT_COPY.notBuiltState}</span>}
                  {(afileErr || tidxErr) && <span role="alert" data-testid="area-load-error">{PAGE_STATES.areaLoadFailed}</span>}
                </div>
              )}
            </div>
            <div className="contents lg:block lg:sticky lg:top-4 lg:self-start lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto min-w-0" data-testid="pinned-panel">
              {/* S23 order (SPRINT.md L2): R/C/I bars right after the county pick, then tract zoom, then the "Empty or worn-out buildings" layer.
                  Below lg the panel is display:contents so its two blocks become grid items: once a county is picked, map, then bars, then
                  legend and geography controls, then tract pins, layers and the vacancy panel. Before a pick the legend and map come first. */}
              <div className={`${sel ? "order-2" : "order-3"} lg:order-none min-w-0`} aria-live="polite">
                {!sel && <p className="text-sm" data-testid="no-county">{PAGE_STATES.noCounty}</p>}
                {sel && !liteCur && index && <p role="alert" className="text-sm" data-testid="unknown-county">{PAGE_STATES.unknownCounty}</p>}
                {sel && liteCur && !cur && !dataErr && <p role="status" className="text-sm">{PAGE_STATES.loadingCounty}</p>}
                {sel && dataErr && <p role="alert" className="text-sm" data-testid="county-load-error">{PAGE_STATES.countyLoadFailed}</p>}
                {data && cur && <CountyBarsPanel county={cur} meta={data.meta} detail={detail?.[cur.g] ?? null} detailError={detailError} />}
                {/* Address / county-name search: a later click, below the three summary bars (S23). Geocoder unchanged. */}
                <div className="mt-6 max-w-xl"><AddressLookup onCounty={onAddress} findPlace={(t) => findCountyByName(t, index ?? [])} /></div>
                {lookupNote && <p role="alert" className="text-sm mt-2" data-testid="lookup-note">{lookupNote}</p>}
              </div>
              <div className="order-5 lg:order-none min-w-0 space-y-4" aria-live="polite">
                {areas && liteCur && <TractPanel pins={pins} byG={areas.byG} idx={areas.idx} county={liteCur.n} state={stateName(stFips, liteCur.s)} note={pinNote} onClear={() => setPins([])} />}
                <LayerPanel demand={demandOn} onDemand={setDemandOn} pins={pinsOn} onPins={setPinsOn} basemaps={BASEMAP_CHOICES} basemap={basemap} onBasemap={setBasemap} vacancy={vacOn} onVacancy={setVacOn} />
                {vacOn && (
                  <VacancyPanel county={sel} countyName={liteCur?.n ?? ""} state={stateName(stFips, liteCur?.s)} countyPair={sel ? (vacUS ? vacUS.counties[sel] : null) : null}
                    tractFile={vacTr?.state === stFips ? vacTr : null} tractFileExpected={vacStateBuilt} pins={pins} level={level} loadError={vacErr} />
                )}
              </div>
            </div>
          </div>
          <div className="mt-10 border-t pt-6">{data && <PageStatement meta={data.meta} />}</div>
          <MapFooter basemap={basemap} />
        </div>
    </MapShell>
  );
}
