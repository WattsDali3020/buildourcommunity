// Leaflet choropleth of US counties coloured by one bar. Static data only (no API, no DB).
import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { OSM_TILE_URL, OSM_ATTRIBUTION } from "@/lib/mapTiles";
import { colorFor, groupValue, type CountyRec, type GroupKey } from "@/lib/countyRci";

export interface CountyMapProps {
  geojson: GeoJSON.FeatureCollection | null;
  byGeoid: Map<string, CountyRec>;
  bar: GroupKey;
  selected: string | null;
  onSelect: (geoid: string) => void;
}

export function CountyMap({ geojson, byGeoid, bar, selected, onSelect }: CountyMapProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.GeoJSON | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { center: [39.5, -98.35], zoom: 4, preferCanvas: true, minZoom: 3 });
    L.tileLayer(OSM_TILE_URL, { attribution: OSM_ATTRIBUTION, maxZoom: 12, opacity: 0.55 }).addTo(m);
    map.current = m;
    return () => { m.remove(); map.current = null; layer.current = null; };
  }, []);

  useEffect(() => {
    if (!map.current || !geojson) return;
    layer.current?.remove();
    layer.current = L.geoJSON(geojson, {
      style: (f) => {
        const c = byGeoid.get(String(f?.id));
        const sel = String(f?.id) === selected;
        return { fillColor: colorFor(c ? groupValue(c, bar) : null), fillOpacity: 0.8, weight: sel ? 2.5 : 0.4, color: sel ? "#111827" : "#6b7280" };
      },
      onEachFeature: (f, lyr) => {
        const c = byGeoid.get(String(f.id));
        lyr.bindTooltip(`${f.properties?.n}, ${f.properties?.s}`, { sticky: true });
        lyr.on("click", () => onSelectRef.current(String(f.id)));
        void c;
      },
    }).addTo(map.current);
  }, [geojson, byGeoid, bar, selected]);

  useEffect(() => {
    if (!map.current || !layer.current || !selected) return;
    layer.current.eachLayer((l: any) => {
      if (String(l.feature?.id) === selected && l.getBounds) map.current!.fitBounds(l.getBounds(), { maxZoom: 9, padding: [20, 20] });
    });
  }, [selected, geojson]);

  return <div ref={el} className="h-[420px] md:h-[560px] w-full rounded-lg border" data-testid="county-map" role="application" aria-label="Map of U.S. counties coloured by the selected early-estimate bar" />;
}
