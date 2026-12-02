// RH-04 regression test: /demand vote-type bars must never show invented figures.
// Run from repo root: npx tsx scripts/tests/test_demand_no_invented_figures.tsx   (exit 1 on failure)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";

const FILE = "client/src/pages/demand-dashboard.tsx";
const src = fs.readFileSync(FILE, "utf8");
const EMPTY = "no votes yet";
let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const has = (tx: string, v: number) => new RegExp(`(^|[^0-9.])${v}%`).test(tx);

t("source: invented fallbacks are gone, empty string present", () => {
  for (const lit of [35, 28, 22, 15]) assert.ok(!new RegExp(`\\|\\|\\s*${lit}\\b`).test(src), `|| ${lit} still present`);
  assert.ok(!/safeTotal\s*=\s*totalVotes\s*\|\|\s*1/.test(src), "safeTotal = totalVotes || 1 still present");
  assert.ok(!/return 65;/.test(src), "return 65 still present");
  assert.ok(src.includes(EMPTY));
  assert.ok(!src.includes("Not enough data yet"));
  assert.ok(!/stats\?\.activeProposals\s*\|\|\s*3\b/.test(src), "|| 3 active-proposals fallback still present");
});

// Bundle the page + a tiny render harness with esbuild (Header/Footer stubbed: they pull in wallet UI that cannot load
// under plain node) so react, react-query and the page share one module graph.
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "rh04-demand-"));
const outFile = path.join(outDir, "demand.cjs");
await build({
  stdin: {
    resolveDir: process.cwd(), loader: "tsx",
    contents: `import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import DemandDashboard from ${JSON.stringify(path.resolve(FILE))};
export function render(proposals: any[], stats: any) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(["/api/proposals"], proposals);
  qc.setQueryData(["/api/stats"], stats);
  return renderToStaticMarkup(React.createElement(QueryClientProvider, { client: qc }, React.createElement(Router, { ssrPath: "/demand" }, React.createElement(DemandDashboard))));
}`,
  },
  bundle: true, format: "cjs", platform: "node", outfile: outFile, logLevel: "error", jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  alias: { "@shared": path.resolve("shared"), "@": path.resolve("client/src") },
  plugins: [{ name: "stub-chrome", setup(b) {
    b.onResolve({ filter: /components\/(Header|Footer)$/ }, (a) => ({ path: a.path, namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => ({ contents: `export const ${a.path.split("/").pop()} = () => null;`, loader: "js" }));
  } }],
});
const { render } = createRequire(import.meta.url)(outFile) as { render: (p: any[], s: any) => string };
fs.rmSync(outDir, { recursive: true, force: true });
const zeroStats = { totalProperties: 0, totalUsers: 0, totalInvested: "0", activeProposals: 0 };
const bar = (html: string, type: string) => text(html.split(`data-testid="demand-bar-${type}"`)[1].split("demand-bar-")[0]);
const TYPES = ["PropertyDevelopment", "TreasuryAllocation", "ParameterChange", "Emergency"];

t("zero votes: all four bars, health, engagement, ring say 'no votes yet'; no placeholder percents or nudge text", () => {
  const html = render([], zeroStats);
  const tx = text(html);
  for (const type of TYPES) {
    const b = bar(html, type);
    assert.ok(b.includes(EMPTY), `${type}: ${b}`);
    assert.ok(!/\d+%\s*(no votes|Boosted)/.test(b.split("Quorum")[0]), `${type} shows a percent`);
  }
  assert.ok(/data-testid="text-health-score"[^>]*>\s*no votes yet/.test(html), "health empty");
  assert.ok((tx.match(/no votes yet/g) ?? []).length >= 8, "bars(4)+health+engagement+ring+diversity");
  for (const v of [35, 28, 22, 15, 65]) assert.ok(!has(tx.replace(/Quorum: \d+%/g, ""), v), `${v}% appears with no data`);
  assert.ok(!html.includes('data-testid="nudge-high-demand"') && !html.includes('data-testid="nudge-low-demand"'), "no bar-share nudges");
  assert.ok(/Demand Diversity no votes yet/.test(tx) && !/Community is healthy/.test(tx), "no health wording");
  assert.ok(/data-testid="text-active-proposals"[^>]*>\s*0\s*</.test(html), "active proposals shows 0 (not an invented 3) with no proposals and zero stats");
  assert.ok(html.includes("Quorum: 20%") && html.includes("Quorum: 30%") && html.includes("Quorum: 25%") && html.includes("Quorum: 50%"), "default quorums");
});

t("zero votes with an active proposal: empty nudge case reads 'no votes yet', not 'Community is healthy'", () => {
  const html = render([{ id: "p1", title: "Renovate the old library building", description: "", status: "active", votesFor: 0, votesAgainst: 0 }], { ...zeroStats, activeProposals: 1 });
  assert.ok(!/Community is healthy/.test(html));
  assert.ok(text(html).includes(EMPTY));
});

t("one category has votes (property 10): property 100%, other three 'no votes yet' (not 0%, not 28/22/15)", () => {
  const html = render([{ id: "p1", title: "Renovate the old library building", description: "", status: "active", votesFor: 6, votesAgainst: 4 }], { ...zeroStats, activeProposals: 1 });
  const tx = text(html);
  assert.ok(/100%/.test(bar(html, "PropertyDevelopment")) && !bar(html, "PropertyDevelopment").includes(EMPTY));
  for (const type of TYPES.slice(1)) {
    const b = bar(html, type).split("Quorum")[0];
    assert.ok(b.includes(EMPTY), `${type}: ${b}`);
    assert.ok(!/\b0%/.test(b), `${type} shows 0%`);
  }
  for (const v of [35, 28, 22, 15]) assert.ok(!has(tx.replace(/Quorum: \d+%/g, "").replace(/\(was \d+%\)/g, ""), v), `${v}% leaked`);
  assert.ok(html.includes('data-testid="nudge-high-demand"'), "real 100% share may fire high-demand nudge");
  assert.ok(!html.includes('data-testid="nudge-low-demand"'), "no low-demand nudge on 'no votes yet' bars");
  assert.ok(/data-testid="text-health-score"[^>]*>\s*\d+%/.test(html), "health is a real number in 0-100 from real shares [100,0,0,0] (not negative)");
  assert.ok(html.includes("Quorum: 15%") && html.includes("(was 20%)"), "effective quorum boost still works");
});

t("active proposals: no stats at all shows 0; real proposals/stats counts are kept", () => {
  assert.ok(/data-testid="text-active-proposals"[^>]*>\s*0\s*</.test(render([], undefined)), "stats missing -> 0");
  assert.ok(/data-testid="text-active-proposals"[^>]*>\s*7\s*</.test(render([], { ...zeroStats, activeProposals: 7 })), "stats count kept");
  const p = { id: "p1", title: "Renovate the old library building", description: "", status: "active", votesFor: 1, votesAgainst: 0 };
  assert.ok(/data-testid="text-active-proposals"[^>]*>\s*1\s*</.test(render([p], zeroStats)), "proposal count kept");
});

t("votes in all four categories: every bar shows its real share", () => {
  const mk = (id: string, title: string, f: number, a: number) => ({ id, title, description: "", status: "active", votesFor: f, votesAgainst: a });
  const html = render([mk("1", "Renovate the library", 3, 2), mk("2", "Treasury budget", 3, 2), mk("3", "Change quorum setting", 3, 2), mk("4", "Emergency safety fix", 3, 2)], zeroStats);
  for (const type of TYPES) assert.ok(/25%/.test(bar(html, type)) && !bar(html, type).includes(EMPTY), type);
});

console.log(`${n} tests passed`);
