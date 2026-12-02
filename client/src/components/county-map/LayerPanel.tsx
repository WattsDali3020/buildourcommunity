// Right-panel layer toggles (Daniel design reference, 9:42 PM). Only layers backed by shipped data can be switched on;
// zoning, infrastructure, environmental and ownership are disabled with "Data not connected yet" (no data is loaded for them).
import type { Basemap } from "@/lib/mapTiles";
import { LAYER_COPY, PIN_TYPES } from "@/lib/tractRci";
import { VACANCY_COPY } from "@/lib/vacancyLayer";
import type { GroupKey } from "@/lib/countyRci";

export function LayerPanel({ demand, onDemand, pins, onPins, basemaps, basemap, onBasemap, vacancy, onVacancy }: {
  demand: boolean; onDemand: (v: boolean) => void; pins: boolean; onPins: (v: boolean) => void;
  vacancy?: boolean; onVacancy?: (v: boolean) => void;
  basemaps: Basemap[]; basemap: Basemap; onBasemap: (b: Basemap) => void;
}) {
  const bmLabel = (b: Basemap) => (b.id === "usgs" ? "Streets and topography (USGS)" : b.id === "usgs-imagery" ? "Satellite imagery (USGS)" : "OpenStreetMap (development only)");
  return (
    <section className="border rounded-md p-3 mb-4 text-sm" aria-labelledby="layers-h" data-testid="layer-panel">
      <h2 id="layers-h" className="font-semibold mb-2">{LAYER_COPY.heading}</h2>
      <label className="flex items-center gap-2 py-1 min-h-[44px]"><input type="checkbox" checked={demand} onChange={(e) => onDemand(e.target.checked)} data-testid="layer-demand" />{LAYER_COPY.demand}</label>
      <label className="flex items-center gap-2 py-1 min-h-[44px]"><input type="checkbox" checked={pins} onChange={(e) => onPins(e.target.checked)} data-testid="layer-pins" />{LAYER_COPY.pins}</label>
      <ul className="ml-6 text-xs space-y-0.5" aria-label="Pin colours">
        {(["R", "C", "I"] as GroupKey[]).map((k) => (
          <li key={k} className="flex items-center gap-2"><span aria-hidden="true" style={{ background: PIN_TYPES[k].color, width: 10, height: 10, borderRadius: 9999, display: "inline-block" }} />{PIN_TYPES[k].label} ({PIN_TYPES[k].type})</li>
        ))}
      </ul>
      {onVacancy && (
        <label className="flex items-center gap-2 py-1 min-h-[44px]"><input type="checkbox" checked={!!vacancy} onChange={(e) => onVacancy(e.target.checked)} data-testid="layer-vacancy" />{VACANCY_COPY.layerName}</label>
      )}
      {LAYER_COPY.unconnected.map((l) => (
        <label key={l} className="flex items-center gap-2 py-1 min-h-[44px] text-muted-foreground" data-testid={`layer-${l.toLowerCase()}`}>
          <input type="checkbox" disabled aria-describedby={`nc-${l}`} />{l} <span id={`nc-${l}`} className="text-xs">({LAYER_COPY.notConnected})</span>
        </label>
      ))}
      <fieldset className="mt-2">
        <legend className="text-xs font-medium">{LAYER_COPY.basemap}</legend>
        {basemaps.map((b) => (
          <label key={b.id} className="flex items-center gap-2 py-0.5 min-h-[44px] text-xs"><input type="radio" name="basemap" checked={b.id === basemap.id} onChange={() => onBasemap(b)} />{bmLabel(b)}</label>
        ))}
      </fieldset>
    </section>
  );
}
