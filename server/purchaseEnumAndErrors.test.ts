/**
 * Security hotfix tests (B1-B4 of the S24 security audit).
 *
 * Runs the real route table (registerRoutes) against a THROWAWAY LOCAL Postgres.
 * Required env: TEST_DATABASE_URL pointing at 127.0.0.1/localhost with the app schema loaded.
 * The test refuses any other host, never reads DATABASE_URL, and never touches production.
 *
 *   TEST_DATABASE_URL=postgres://user:pw@127.0.0.1:5439/throwaway \
 *     npx tsx --test server/securityHotfix.test.ts
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";

process.on("unhandledRejection", (e) => console.error("UNHANDLED", e));
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  throw new Error("TEST_DATABASE_URL is required (throwaway local Postgres only)");
}
const host = new URL(testUrl).hostname;
if (host !== "127.0.0.1" && host !== "localhost") {
  throw new Error(`Refusing to run against non-local host: ${host}`);
}
process.env.DATABASE_URL = testUrl;
process.env.SESSION_SECRET = "test-only-secret";
delete process.env.ISSUER_URL;


let server: Server;
let base = "";
let pool: any;

async function req(method: string, path: string, opts: { user?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.user) headers["x-test-user"] = opts.user;
  const res = await fetch(base + path, {
    signal: AbortSignal.timeout(10000),
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, text, json };
}
const one = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0];

before(async () => {
  ({ pool } = await import("./db"));
  const { registerRoutes } = await import("./routes");
  const guards: any = await import("./securityGuards");

  await pool.query(`TRUNCATE users, properties, token_offerings, offering_phases, token_holdings,
    token_purchases, property_submissions, property_nominations CASCADE`);
  await pool.query(`INSERT INTO users (id,email,role,kyc_status,wallet_address,risk_disclosure_acknowledged_at) VALUES
    ('admin1','admin@example.invalid','admin','verified','0xa',now()),
    ('buyer1','buyer@example.invalid','user','verified','0xc',now())`);
  await pool.query(`INSERT INTO properties (id,owner_id,name,description,property_type,proposed_use,estimated_value,funding_goal,street_address,city,county,state,zip_code)
    VALUES ('prop1','admin1','Test','d','vacant_land','park',1000,1000,'1 Main','Town','Cty','GA','30000')`);
  await pool.query(`INSERT INTO token_offerings (id,property_id,token_symbol,token_name,total_supply) VALUES ('off1','prop1','T1','Test1',1000)`);
  await pool.query(`INSERT INTO offering_phases (offering_id,phase,phase_order,base_price,current_price,price_multiplier,token_allocation,max_tokens_per_person,is_active)
    VALUES ('off1','county',1,10,10,1,1000,100,true)`);

  const app = express();
  app.use(express.json());
  app.use((r: any, _res, next) => {
    const user = r.headers["x-test-user"];
    r.session = { userId: typeof user === "string" ? user : undefined };
    next();
  });
  server = createServer(app);
  await registerRoutes(server, app);
  // Same final handler index.ts installs (absent on the "before" code, where Express's default applies).
  if (guards.apiErrorHandler) app.use(guards.apiErrorHandler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
  setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
});

const buy = { propertyId: "prop1", tokenCount: 5, phase: "county", paymentMethod: "usdc", amount: 50 };

test("purchase enum: a usdc purchase request gets a controlled response, credits nothing, and the server keeps serving", async () => {
  // Note: createPurchase still builds a phase id that does not exist in offering_phases (a separate,
  // pre-existing bug), so the insert is refused by the database. The request must end in a clean
  // error response, not a hang or a crash, and nothing may be stored or credited.
  const r = await req("POST", "/api/purchase", { user: "buyer1", body: buy });
  assert.ok(r.status >= 400, `${r.status} ${r.text}`);
  assert.ok(r.json && typeof r.json.message === "string" || typeof r.json?.error === "string", r.text);
  assert.equal(Number((await one(`SELECT count(*)::int AS n FROM token_holdings`)).n), 0);
  assert.equal(Number((await one(`SELECT count(*)::int AS n FROM token_purchases`)).n), 0);
  assert.equal((await req("GET", "/api/nominations", { user: "admin1" })).status, 200);
});

test("purchase enum: every status value the purchase routes write is a valid purchase_status", async () => {
  const valid = (await pool.query(`SELECT unnest(enum_range(NULL::purchase_status))::text AS v`)).rows.map((x: any) => x.v);
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const written = [...src.matchAll(/createPurchase\(\{[\s\S]*?status:\s*"([a-z_]+)"/g)].map((m) => m[1]);
  assert.ok(written.length >= 2);
  for (const v of written) assert.ok(valid.includes(v), `createPurchase writes invalid status ${v}`);
});

test("M1: invalid ?status returns 400 on all three list routes and the server keeps serving", async () => {
  for (const path of ["/api/nominations?status=garbage", "/api/submissions?status=garbage", "/api/property-submissions?status=garbage",
    "/api/nominations?status=a&status=b"]) {
    const r = await req("GET", path, { user: "admin1" });
    assert.equal(r.status, 400, `${path} -> ${r.status} ${r.text}`);
  }
  assert.equal((await req("GET", "/api/nominations?status=submitted", { user: "admin1" })).status, 200);
  assert.equal((await req("GET", "/api/submissions?status=draft", { user: "admin1" })).status, 200);
});

test("M1: a database error inside an async handler returns 500 with a safe message", async () => {
  await pool.query(`ALTER TABLE wishes RENAME TO wishes_tmp`);
  try {
    const r = await req("GET", "/api/wishes");
    assert.ok(r.status >= 500 && r.status < 600, `${r.status} ${r.text}`);
    assert.equal(/wishes|relation|enum|select /i.test(r.text.replace(/Failed to fetch wishes/, "")), false, r.text);
  } finally {
    await pool.query(`ALTER TABLE wishes_tmp RENAME TO wishes`);
  }
});
