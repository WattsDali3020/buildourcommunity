// Leaflet choropleth: US counties coloured by one bar; when zoomed in on the selected county, its census tracts or
// block groups (lazy-loaded, state-level static files) shaded by their own bar (comparison group: same county, Modeler tract v1.3). Static data only (no API, no DB).
import { useEffect, useRef, type CSSProperties } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { BASEMAP, type Basemap } from "@/lib/mapTiles";
import { colorFor, groupValue, type CountyRec, type GroupKey } from "@/lib/countyRci";
import { PIN_TYPES, areaName, pinText, popupHtml, shadeValue, type AreaRec, type TopPin, type TractIndex } from "@/lib/tractRci";

export interface AreaLayerData { fc: GeoJSON.FeatureCollection; byG: Map<string, AreaRec>; idx: TractIndex; countyLabel: string }

export interface CountyMapProps {
  geojson: GeoJSON.FeatureCollection | null;
  byGeoid: Map<string, CountyRec>;
  bar: GroupKey;
  selected: string | null;
  onSelect: (geoid: string) => void;
  areas?: AreaLayerData | null;
  pins?: string[];
  onArea?: (g: string) => void;
  onZoom?: (z: number) => void;
  basemap?: Basemap;
  demand?: boolean;          // demand shading on/off (layer panel)
  topPins?: TopPin[] | null; // highest reading per bar in the selected county (design reference pins)
  initialView?: { z: number; ll: [number, number] } | null; // deep link: restored once after the county fit
  onMove?: (z: number, ll: [number, number]) => void;
}

export function CountyMap({ geojson, byGeoid, bar, selected, onSelect, areas, pins = [], onArea, onZoom, basemap = BASEMAP, demand = true, topPins = null, initialView = null, onMove }: CountyMapProps) {
  const restored = useRef(false);
  const tiles = useRef<L.TileLayer | null>(null);
  const pinLayer = useRef<L.LayerGroup | null>(null);
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.GeoJSON | null>(null);
  const areaLayer = useRef<L.GeoJSON | null>(null);
  const cb = useRef({ onSelect, onArea, onZoom, onMove });
  cb.current = { onSelect, onArea, onZoom, onMove };

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { center: [39.5, -98.35], zoom: 4, preferCanvas: true, minZoom: 3, maxZoom: 16 });
    m.on("zoomend", () => cb.current.onZoom?.(m.getZoom()));
    m.on("moveend", () => { const c = m.getCenter(); cb.current.onMove?.(m.getZoom(), [c.lat, c.lng]); });
    map.current = m;
    return () => { m.remove(); map.current = null; layer.current = null; areaLayer.current = null; tiles.current = null; pinLayer.current = null; };
  }, []);

  // basemap (USGS in production; OSM only as the dev fallback, always with its credit in the attribution control)
  useEffect(() => {
    if (!map.current) return;
    tiles.current?.remove();
    tiles.current = L.tileLayer(basemap.url, { attribution: basemap.attribution, maxZoom: basemap.maxZoom, opacity: basemap.id === "usgs-imagery" ? 0.9 : 0.6 }).addTo(map.current);
    tiles.current.bringToBack();
  }, [basemap]);

  // pins coloured by type; each is a keyboard-focusable marker with a text title (not colour alone)
  useEffect(() => {
    pinLayer.current?.remove(); pinLayer.current = null;
    if (!map.current || !topPins?.length || !areas) return;
    pinLayer.current = L.layerGroup(topPins.map((p) => {
      const t = PIN_TYPES[p.bar]; const label = pinText(p, areas.idx);
      const icon = L.divIcon({ className: "", iconSize: [26, 26], iconAnchor: [13, 26],
        html: `<div style="width:26px;height:26px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${t.color};border:2px ${p.lowN ? "dashed" : "solid"} #fff;box-shadow:0 1px 3px rgba(0,0,0,.5)"${p.lowN ? ' data-low-n="1"' : ""}></div>` });
      return L.marker([p.lat, p.lng], { icon, title: label, alt: label, keyboard: true, zIndexOffset: 1000 }).bindPopup(label.replace(/&/g, "&amp;").replace(/</g, "&lt;"), { maxWidth: 280 });
    })).addTo(map.current);
  }, [topPins, areas]);

  // county layer; the selected county is left unfilled while its tracts/block groups are shown on top
  useEffect(() => {
    if (!map.current || !geojson) return;
    layer.current?.remove();
    layer.current = L.geoJSON(geojson, {
      style: (f) => {
        const c = byGeoid.get(String(f?.id));
        const sel = String(f?.id) === selected;
        const under = sel && !!areas;
        return { fillColor: colorFor(c ? groupValue(c, bar) : null), fillOpacity: !demand || under ? 0 : areas ? 0.35 : 0.75, weight: sel ? 2.5 : 0.4, color: sel ? "#111827" : "#6b7280" };
      },
      onEachFeature: (f, lyr) => {
        lyr.bindTooltip(`${f.properties?.n}, ${f.properties?.s}`, { sticky: true });
        lyr.on("click", () => cb.current.onSelect(String(f.id)));
      },
    }).addTo(map.current);
    areaLayer.current?.bringToFront();
  }, [geojson, byGeoid, bar, selected, !!areas, demand]);

  // tract / block-group layer (only the selected county; colour = the area's own bar, 50 = typical in its county; missing = grey, never borrowed)
  useEffect(() => {
    areaLayer.current?.remove(); areaLayer.current = null;
    if (!map.current || !areas) return;
    areaLayer.current = L.geoJSON(areas.fc, {
      style: (f) => {
        const a = areas.byG.get(String(f?.id)); const pinned = pins.includes(String(f?.id));
        return { fillColor: colorFor(shadeValue(a, bar)), fillOpacity: demand ? 0.8 : 0, weight: pinned ? 3 : 0.5, color: pinned ? "#111827" : "#525252" };
      },
      onEachFeature: (f, lyr) => {
        const a = areas.byG.get(String(f.id));
        lyr.bindTooltip(areaName(String(f.id)), { sticky: true });
        if (a) lyr.bindPopup(popupHtml(a, areas.idx, areas.countyLabel), { maxWidth: 300 });
        lyr.on("click", () => cb.current.onArea?.(String(f.id)));
      },
    }).addTo(map.current);
  }, [areas, bar, pins.join(","), demand]);

  // The phone map is taller before a pick; tell Leaflet the container size changed before the fit below uses it.
  // Only when the container height really changed (phone, before vs after the pick); on other widths this does nothing.
  useEffect(() => { const m = map.current; if (m && el.current && m.getSize().y !== el.current.clientHeight) m.invalidateSize({ animate: false }); }, [!!selected]);

  useEffect(() => {
    if (!map.current || !layer.current || !selected) return;
    layer.current.eachLayer((l: any) => {
      if (String(l.feature?.id) === selected && l.getBounds) map.current!.fitBounds(l.getBounds(), { maxZoom: 9, padding: [20, 20] });
    });
    if (initialView && !restored.current) { restored.current = true; map.current.setView(initialView.ll, initialView.z); }
  }, [selected, geojson]);

  // Phone (below sm) before a county is picked: a taller map (as tall as the first screen allows, 240px to 420px), set through a CSS variable so the
  // class string never changes (React must not rewrite the class list Leaflet put on this element). Picked, and from sm up, the sizes are unchanged.
  return <div ref={el} className="h-[var(--mh,240px)] sm:h-[420px] md:h-[560px] w-full rounded-lg border" style={selected ? undefined : ({ "--mh": "clamp(240px, calc(100svh - 362px), 420px)" } as CSSProperties)} data-testid="county-map" role="application" aria-label="Map of U.S. counties coloured by the selected early-estimate bar; zoom in on a county to see its census tracts or block groups" />;
}
