// PR3 "Empty or worn-out buildings" panel: county card (US-county comparison) and one card per pinned census tract.
// Shown only when the layer is switched on; independent of the demand bars. No map shading, no parcels, no composite.
import { VACANCY_COPY as V, readingText, tractGroup, type ReadingKey, type VacPair, type VacTractFile } from "@/lib/vacancyLayer";
import { areaName } from "@/lib/tractRci";

function Readings({ pair, where, group, testid }: { pair: VacPair | undefined; where: string; group: string; testid: string }) {
  return (
    <ul className="space-y-2 mt-2" data-testid={testid}>
      {(["o", "b"] as ReadingKey[]).map((k) => {
        const t = readingText(k, pair?.[k], where, group);
        return (
          <li key={k} data-reading={k}>
            <p className="font-medium">{V.readingLabel[k]}</p>
            {k === "b" && <p data-testid="vacancy-age-condition">{V.ageNotCondition}</p>}
            <p>{t.body}</p>
            {t.pct && <p title={V.pctTooltip}>{t.pct} <span className="text-muted-foreground">{V.pctTooltip}</span></p>}
          </li>
        );
      })}
    </ul>
  );
}

export function VacancyPanel({ county, countyName, state, countyPair, tractFile, tractFileExpected, pins, level, loadError }: {
  county: string | null; countyName: string; state: string; countyPair: VacPair | undefined | null;
  tractFile: VacTractFile | null; tractFileExpected: boolean; pins: string[]; level: "county" | "tract" | "bg"; loadError: boolean;
}) {
  return (
    <section className="border rounded-md p-3 mb-4 text-sm" aria-labelledby="vac-h" data-testid="vacancy-panel">
      <h2 id="vac-h" className="font-semibold">{V.layerName}</h2>
      <p className="text-xs mt-1">{V.intro}</p>
      <p className="text-xs mt-1">{V.introAge}</p>
      <p className="text-xs mt-1">{V.separate}</p>
      {loadError && <p role="alert" className="mt-2" data-testid="vacancy-load-error">{V.loadFailed}</p>}
      {!county && <p className="mt-2">{V.pickCounty}</p>}
      {county && countyPair !== null && (
        <div className="mt-3 border-t pt-2" data-testid="vacancy-county">
          <h3 className="font-medium">{V.title("county")}: {countyName}</h3>
          <Readings pair={countyPair} where="county" group={V.groupUS} testid="vacancy-county-readings" />
        </div>
      )}
      {county && level === "bg" && <p className="mt-2" data-testid="vacancy-bg-note">{V.blockGroups}</p>}
      {county && !tractFileExpected && <p className="mt-2" data-testid="vacancy-not-built">{V.notBuiltState}</p>}
      {county && level === "tract" && tractFile && (
        pins.length === 0 ? <p className="mt-2">{V.pinPrompt}</p> :
        pins.filter((g) => g.length === 11).map((g) => (
          <div key={g} className="mt-3 border-t pt-2" data-testid="vacancy-tract">
            <h3 className="font-medium">{V.title("census tract")}: {areaName(g)}, {countyName}, {state}</h3>
            <Readings pair={tractFile.tracts[g]} where="census tract" group={tractGroup(tractFile, g, state)} testid="vacancy-tract-readings" />
          </div>
        ))
      )}
      <p className="text-[11px] text-muted-foreground mt-3" data-testid="vacancy-run-label">{V.runLabel}</p>
      <p className="text-[11px] text-muted-foreground" data-testid="vacancy-source">{V.source}</p>
      <p className="text-[11px] text-muted-foreground" data-testid="vacancy-moe-note">{V.moeNote}</p>
    </section>
  );
}
