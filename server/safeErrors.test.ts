/**
 * F16-1 / F16-2: database errors (drizzle 0.45 puts every bound value into the message) must not
 * leak the inserted API key or email into logs or client responses, and a duplicate key must still be
 * recognised as code 23505.
 * Throwaway LOCAL Postgres only:
 *   TEST_DATABASE_URL=postgres://user:pw@127.0.0.1:5439/throwaway npx tsx --test --test-concurrency=1 server/safeErrors.test.ts
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "http";
import type { AddressInfo } from "net";

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL is required (throwaway local Postgres only)");
const dbHost = new URL(testUrl).hostname;
if (dbHost !== "127.0.0.1" && dbHost !== "localhost") throw new Error(`Refusing non-local host: ${dbHost}`);
process.env.DATABASE_URL = testUrl;

const KEY = "SECRETKEY0123456789abcdef0123456789abcdef0123456789abcd";
const EMAIL = "victim.person@example.invalid";

let pool: any; let db: any; let revitascoreApiKeys: any;
const { installSafeConsole, dbErrorCode, globalErrorHandler, stripQueryDetail, isDbError, summarizeDbError, findDbError, sanitizeArg } = await import("./safeErrors");

before(async () => {
  ({ pool, db } = await import("./db"));
  ({ revitascoreApiKeys } = await import("@shared/schema"));
  await pool.query(`TRUNCATE revitascore_api_keys CASCADE`);
});
after(async () => { await pool.end(); setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref(); });

async function failingInsert(): Promise<any> {
  const row = { key: KEY.slice(0, 64), tier: "free", ownerEmail: EMAIL, ownerName: "Victim Person", useCase: "other", dailyLimit: 3 };
  await db.insert(revitascoreApiKeys).values(row);
  try { await db.insert(revitascoreApiKeys).values(row); } catch (e) { return e; }
  throw new Error("duplicate insert unexpectedly succeeded");
}

test("premise: the raw drizzle error does contain the values (so the redaction is needed)", async () => {
  const err = await failingInsert();
  assert.ok(String(err.message).includes(KEY) || String(err.message).includes(EMAIL), "raw message has no values; test premise is gone");
});

test("F16-2: a duplicate key is recognised as 23505 through the drizzle wrapper", async () => {
  await pool.query(`TRUNCATE revitascore_api_keys CASCADE`);
  const err = await failingInsert();
  assert.equal(dbErrorCode(err), "23505");
});

test("F16-1: logging the error, its message or the stack never writes the key or email", async () => {
  await pool.query(`TRUNCATE revitascore_api_keys CASCADE`);
  const err = await failingInsert();
  const written: string[] = [];
  const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const m of ["log", "info", "warn", "error"] as const) (console as any)[m] = (...a: unknown[]) => written.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
  installSafeConsole(); // wraps the capture functions above, as it wraps the real console in the app
  try {
    console.error("[RevitaScore] Registration error:", err);
    console.error("[RevitaScore] Registration error:", err.message);
    console.warn(`failed: ${err.message}`);
    console.log("nested", { error: String(err.message) });
    console.error("[unhandled]", (err as Error).message);
  } finally { Object.assign(console, saved); }
  const all = written.join("\n");
  assert.ok(all.length > 0);
  assert.equal(all.includes(KEY), false, "API key reached the log");
  assert.equal(all.includes(EMAIL), false, "email reached the log");
  assert.equal(all.includes("Victim Person"), false, "name reached the log");
  assert.match(all, /code=23505/);
});

test("F16-1: the global error handler answers with a generic message and logs a summary", async () => {
  await pool.query(`TRUNCATE revitascore_api_keys CASCADE`);
  const err = await failingInsert();
  const app = express();
  app.get("/boom", () => { throw err; });
  app.get("/bad", () => { throw Object.assign(new Error("internal detail " + EMAIL), { status: 400 }); });
  app.get("/exposed", () => { throw Object.assign(new Error("Bad JSON"), { status: 400, expose: true }); });
  app.use(globalErrorHandler);
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const logged: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); };
  try {
    const boom = await fetch(base + "/boom");
    const boomText = await boom.text();
    assert.equal(boom.status, 500);
    assert.equal(boomText.includes(KEY) || boomText.includes(EMAIL), false, boomText);
    const bad = await fetch(base + "/bad");
    assert.equal((await bad.text()).includes(EMAIL), false);
    assert.match(await (await fetch(base + "/exposed")).text(), /Bad JSON/);
    assert.equal(logged.join("\n").includes(KEY), false);
  } finally { console.error = orig; await new Promise<void>((r) => server.close(() => r())); }
});

test("stripQueryDetail cuts the SQL and parameters", () => {
  assert.equal(stripQueryDetail("Failed query: insert into x values ($1)\nparams: secret"), "Failed query: [SQL and parameters removed]");
  assert.equal(stripQueryDetail("nothing to see"), "nothing to see");
});

test("R2-16-A: wrapped causes, AggregateError and JSON.stringify(err) are reduced like the database error itself", async () => {
  await pool.query(`TRUNCATE revitascore_api_keys CASCADE`);
  const dbErr = await failingInsert();
  const wrapped = new Error("could not register", { cause: dbErr });
  const wrappedTwice = new Error("outer", { cause: new Error("middle", { cause: dbErr }) });
  const aggregate = new AggregateError([new Error("other"), dbErr], "several failures");
  for (const e of [wrapped, wrappedTwice, aggregate]) {
    assert.equal(isDbError(e), true, e.message);
    assert.equal(findDbError(e), dbErr);
    assert.match(summarizeDbError(e), /code=23505/);
  }
  assert.equal(isDbError(new Error("plain")), false);
  assert.equal(isDbError(new Error("a", { cause: new Error("b") })), false);
  const loop: any = new Error("loop"); loop.cause = loop;
  assert.equal(isDbError(loop), false, "a cause loop must not hang or throw");

  // What the console wrapper writes for each argument (sanitizeArg is the wrapper's per-argument step).
  const written: string[] = [];
  const logLine = (...a: unknown[]) => written.push(a.map((x) => { const v = sanitizeArg(x); return typeof v === "string" ? v : JSON.stringify(v); }).join(" "));
  {
    logLine("wrapped", wrapped);
    logLine("wrapped twice", wrappedTwice);
    logLine("aggregate", aggregate);
    logLine("json", JSON.stringify(dbErr));
    logLine("json wrapped", JSON.stringify({ error: dbErr, other: 1 }));
    logLine("object", { err: aggregate });
  }
  const all = written.join("\n");
  for (const secret of [KEY, EMAIL, "Victim Person", "insert into", "params"]) assert.equal(all.includes(secret), false, `log contains ${secret}: ${all.slice(Math.max(0, all.indexOf(secret) - 80), all.indexOf(secret) + 80)}`);
  assert.match(all, /code=23505/);
});

test("stripQueryDetail removes a JSON-shaped query and params and leaves other text alone", () => {
  const out = stripQueryDetail('before {"query":"insert into \\"k\\" values ($1)","params":["SECRET",\"a@b.co\"],"cause":{"code":"23505"}} after');
  assert.equal(out.includes("SECRET"), false);
  assert.equal(out.includes("a@b.co"), false);
  assert.ok(out.includes('"cause":{"code":"23505"}') && out.includes("before") && out.includes("after"));
  assert.equal(stripQueryDetail("nothing to remove here"), "nothing to remove here");
});
