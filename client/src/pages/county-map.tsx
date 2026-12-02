import { useEffect, useMemo, useState } from "react";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { CountyMap } from "@/components/county-map/CountyMap";
import { CountyBarsPanel, PageStatement } from "@/components/county-map/CountyBarsPanel";
import {
  BAR_ORDER, COPY, colorFor, type CountyRciData, type CountyRec, type DetailMap, type GroupKey,
} from "@/lib/countyRci";

const BASE = "/data/county-rci/";
const getJson = <T,>(f: string): Promise<T> => fetch(BASE + f).then((r) => { if (!r.ok) throw new Error(f + " " + r.status); return r.json(); });

export default function CountyMapPage() {
  const [data, setData] = useState<CountyRciData | null>(null);
  const [geo, setGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  const [detail, setDetail] = useState<DetailMap | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [bar, setBar] = useState<GroupKey>("R");
  const [sel, setSel] = useState<string | null>(() => (typeof location !== "undefined" ? location.hash.replace("#", "") || null : null));

  useEffect(() => {
    Promise.all([getJson<CountyRciData>("county_rci.json"), getJson<GeoJSON.FeatureCollection>("counties.geojson")])
      .then(([d, g]) => { setData(d); setGeo(g); })
      .catch((e) => setErr(String(e)));
  }, []);
  useEffect(() => { if (sel && !detail) getJson<DetailMap>("county_rci_detail.json").then(setDetail).catch(() => setDetail({})); }, [sel, detail]);
  useEffect(() => { if (sel) history.replaceState(null, "", "#" + sel); }, [sel]);

  const byGeoid = useMemo(() => new Map((data?.counties ?? []).map((c) => [c.g, c] as [string, CountyRec])), [data]);
  const states = useMemo(() => Array.from(new Set((data?.counties ?? []).map((c) => c.s))).sort(), [data]);
  const cur = sel ? byGeoid.get(sel) ?? null : null;
  const [st, setSt] = useState<string>("");
  useEffect(() => { if (cur) setSt(cur.s); }, [cur]);
  const inState = useMemo(() => (data?.counties ?? []).filter((c) => c.s === st), [data, st]);

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1">
        <div className="mx-auto px-5 md:px-10 py-8" style={{ maxWidth: "1200px" }}>
          <h1 className="font-serif text-3xl tracking-tight mb-2">{COPY.header}</h1>
          <p className="text-muted-foreground max-w-3xl mb-6">{COPY.subhead}</p>
          {err && <p role="alert" className="text-sm mb-4">The county data file could not be loaded. {COPY.missing}</p>}
          <div className="flex flex-wrap items-end gap-4 mb-4">
            <label className="text-sm">State
              <select className="block border rounded px-2 py-1 bg-background" value={st} onChange={(e) => { setSt(e.target.value); setSel(null); }} data-testid="state-picker">
                <option value="">Choose a state</option>
                {states.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label className="text-sm">County
              <select className="block border rounded px-2 py-1 bg-background min-w-[14rem]" value={sel ?? ""} onChange={(e) => setSel(e.target.value || null)} disabled={!st} data-testid="county-picker">
                <option value="">Choose a county</option>
                {inState.map((c) => <option key={c.g} value={c.g}>{c.n}</option>)}
              </select>
            </label>
            <fieldset className="text-sm">
              <legend className="sr-only">Colour the map by</legend>
              <div className="flex gap-2" role="radiogroup" aria-label="Colour the map by">
                {BAR_ORDER.map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={bar === k} onClick={() => setBar(k)}
                    className={`px-3 py-1 rounded border text-sm ${bar === k ? "bg-primary text-primary-foreground" : "bg-background"}`} data-testid={`map-bar-${k}`}>
                    {COPY.barLabels[k].split(" (")[0]}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
          <div className="grid lg:grid-cols-[1fr_380px] gap-6">
            <div>
              <CountyMap geojson={geo} byGeoid={byGeoid} bar={bar} selected={sel} onSelect={setSel} />
              <div className="flex items-center gap-2 text-xs text-muted-foreground mt-2" aria-label="Legend">
                <span>below the typical county</span>
                {[20, 35, 50, 65, 80].map((v) => <span key={v} style={{ background: colorFor(v), width: 28, height: 10, display: "inline-block" }} />)}
                <span>above</span>
                <span style={{ background: colorFor(null), width: 28, height: 10, display: "inline-block" }} /><span>Not scorable</span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">{COPY.perBar}</p>
            </div>
            <div>
              {data && cur ? <CountyBarsPanel county={cur} meta={data.meta} detail={detail?.[cur.g] ?? null} />
                : <p className="text-sm text-muted-foreground">Choose a county from the lists or click one on the map.</p>}
            </div>
          </div>
          <div className="mt-10 border-t pt-6">{data && <PageStatement meta={data.meta} />}</div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
