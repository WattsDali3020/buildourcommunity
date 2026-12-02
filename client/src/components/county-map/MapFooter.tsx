// Legal map_data_licenses_20261201.md section 5 footer for /map (see lib/mapFooter.ts). Plain markup; testable with renderToStaticMarkup.
import { BASEMAP, type Basemap } from "@/lib/mapTiles";
import { FOOTER_HEADING, FOOTER_PARAS, FOOTER_RUN_ID, footerSourceLines } from "@/lib/mapFooter";

export function MapFooter({ basemap = BASEMAP }: { basemap?: Basemap }) {
  return (
    <section className="text-xs text-muted-foreground space-y-2 mt-8 border-t pt-4" aria-labelledby="map-sources-h" data-testid="map-footer">
      <h2 id="map-sources-h" className="text-sm font-semibold text-foreground">{FOOTER_HEADING}</h2>
      {FOOTER_PARAS.map((p) => <p key={p}>{p}</p>)}
      <p>Sources:</p>
      <ul className="space-y-1 break-words">{footerSourceLines(basemap).map((l) => <li key={l}>{l}</li>)}</ul>
      <p>{FOOTER_RUN_ID}</p>
    </section>
  );
}
