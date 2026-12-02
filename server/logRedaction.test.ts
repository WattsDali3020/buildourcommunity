import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "http";
import type { AddressInfo } from "net";
process.env.DATABASE_URL ??= "postgres://127.0.0.1:9/none";
const { requestLogger, maskEmail, redactForLog, describeError, logError, dbErrorCode } = await import("./requestLogger");
const { installAsyncErrorHandling, apiErrorHandler } = await import("./securityGuards");

async function serve(lines: string[]) {
  const app = express();
  installAsyncErrorHandling(app);
  app.use(requestLogger((l) => lines.push(l)));
  app.use(express.json());
  app.post("/api/revitascore/register", (_req, res) => res.status(201).json({ key: "KEYSECRET1234567890abcdefghij", clientSecret: "pi_secret_abc", email: "person@example.invalid" }));
  app.get("/api/owner-response/:token", (_req, res) => res.json({ ok: true }));
  app.get("/api/boom", async (_req, res, next) => { next(); throw new Error("late failure for person@example.invalid token abcdefghijklmnopqrstuvwxyz0123"); }, (_req, res) => { res.json({ ok: true }); });
  app.use(apiErrorHandler);
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("request log has method, route, status and duration, and never the response body", async () => {
  const lines: string[] = [];
  const s = await serve(lines);
  try {
    await fetch(s.base + "/api/revitascore/register", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    await new Promise((r) => setTimeout(r, 50));
    const all = lines.join("\n");
    assert.match(all, /^POST \/api\/revitascore\/register 201 in \d+ms$/m);
    for (const secret of ["KEYSECRET", "pi_secret_abc", "person@example.invalid", "::"]) assert.equal(all.includes(secret), false, `log contains ${secret}`);
  } finally { await s.close(); }
});

test("tokens in a path are logged as the route template, and query strings are dropped", async () => {
  const lines: string[] = [];
  const s = await serve(lines);
  try {
    await fetch(s.base + "/api/owner-response/SECRETTOKENSECRETTOKEN123456?code=abc");
    await new Promise((r) => setTimeout(r, 50));
    const all = lines.join("\n");
    assert.match(all, /GET \/api\/owner-response\/:token 200/);
    assert.equal(all.includes("SECRETTOKEN"), false);
    assert.equal(all.includes("code=abc"), false);
  } finally { await s.close(); }
});

test("an error thrown after next() is logged with emails and tokens removed", async () => {
  const lines: string[] = [];
  const s = await serve(lines);
  const logged: unknown[][] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { logged.push(a); };
  try {
    const r = await fetch(s.base + "/api/boom");
    assert.equal(r.status, 200);
    await new Promise((r2) => setTimeout(r2, 50));
    const text = logged.map((a) => a.join(" ")).join("\n");
    assert.match(text, /error after next\(\)/);
    assert.equal(text.includes("person@example.invalid"), false);
    assert.equal(text.includes("abcdefghijklmnopqrstuvwxyz0123"), false);
  } finally { console.error = orig; await s.close(); }
});

test("maskEmail and redactForLog", () => {
  assert.equal(maskEmail("person@example.invalid"), "p***@example.invalid");
  assert.equal(maskEmail("nonsense"), "***");
  assert.equal(redactForLog("a@b.co failed"), "[email] failed");
});

test("N17-3: an email in a path is replaced on its own and the path prefix is kept", async () => {
  assert.equal(redactForLog("/api/users/person@example.invalid/profile"), "/api/users/[email]/profile");
  assert.equal(redactForLog("/api/person%40example.invalid"), "/api/[email]");
  const lines: string[] = [];
  const s = await serve(lines);
  try {
    await fetch(s.base + "/api/nothing/person@example.invalid");
    await new Promise((r) => setTimeout(r, 50));
    const all = lines.join("\n");
    assert.match(all, /^GET \/api\/nothing\/\[email\] 404 in \d+ms$/m);
    assert.equal(all.includes("person@"), false);
  } finally { await s.close(); }
});

test("N17-2: logError never prints a database error's SQL parameters, values or the raw error object", () => {
  const key = "KEYSECRET1234567890abcdefghijklmnopqrstu";
  const err: any = new Error(`Failed query: insert into "keys" ("key","owner_email") values ($1, $2)\nparams: ${key},person@example.invalid,Pat Name`);
  err.cause = Object.assign(new Error(`duplicate key value violates unique constraint "k"`), { code: "23505", detail: `Key (owner_email)=(person@example.invalid) already exists.` });
  const logged: unknown[][] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { logged.push(a); };
  try { logError("[RevitaScore] Registration error:", err); } finally { console.error = orig; }
  assert.equal(logged.length, 1);
  assert.ok(logged[0].every((a) => typeof a === "string"), "an error object was passed to console.error");
  const text = logged[0].join(" ");
  assert.match(text, /23505/);
  for (const secret of [key, "KEYSECRET", "person@", "Pat Name", "params:", "insert into"]) assert.equal(text.includes(secret), false, `log contains ${secret}`);
  assert.equal(describeError("plain person@example.invalid"), "plain [email]");
  assert.equal(describeError(undefined), "");
});

test("N17-1: the notification service logs a masked recipient", async () => {
  const { sendEmailNotification } = await import("./services/notifications");
  const logged: string[] = [];
  const orig = console.log;
  console.log = (...a: unknown[]) => { logged.push(a.join(" ")); };
  try { await sendEmailNotification("person@example.invalid", "Subject", "Body"); } finally { console.log = orig; }
  const text = logged.join("\n");
  assert.match(text, /p\*\*\*@example\.invalid/);
  assert.equal(text.includes("person@example.invalid"), false);
});

test("dbErrorCode reads the code from a drizzle-style wrapper (cause) or from the driver error itself", () => {
  assert.equal(dbErrorCode(Object.assign(new Error("Failed query"), { cause: { code: "23505" } })), "23505");
  assert.equal(dbErrorCode(Object.assign(new Error("dup"), { code: "23505" })), "23505");
  assert.equal(dbErrorCode(Object.assign(new Error("x"), { code: "23505", cause: { code: "40001" } })), "40001");
  assert.equal(dbErrorCode(new Error("plain")), undefined);
  assert.equal(dbErrorCode(undefined), undefined);
  assert.match(describeError(Object.assign(new Error("Failed query: insert ... params: k,a@b.co"), { cause: { code: "23505" } })), /\[23505\]/);
});

test("the shared error handler logs a redacted summary for a database error", async () => {
  const lines: string[] = [];
  const app = express();
  installAsyncErrorHandling(app);
  app.get("/api/dbfail", async () => { throw Object.assign(new Error("Failed query: insert into k values ($1)\nparams: SECRETKEYSECRETKEYSECRETKEY1,person@example.invalid"), { cause: { code: "23505" } }); });
  app.use(apiErrorHandler);
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const orig = console.error;
  console.error = (...a: unknown[]) => { lines.push(a.join(" ")); };
  try {
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/dbfail`);
    assert.equal(r.status, 500);
    assert.equal((await r.text()).includes("SECRETKEY"), false);
  } finally { console.error = orig; await new Promise<void>((r) => server.close(() => r())); }
  const text = lines.join("\n");
  assert.match(text, /23505/);
  for (const secret of ["SECRETKEY", "person@", "params:", "insert into"]) assert.equal(text.includes(secret), false, `log contains ${secret}`);
});

test("an error thrown after next() logs a summary, so short query parameters do not survive", async () => {
  const lines: string[] = [];
  const app = express();
  installAsyncErrorHandling(app);
  app.get("/api/late", async (_req, res, next) => { next(); throw Object.assign(new Error("Failed query: insert into k values ($1, $2)\nparams: k1,ab"), { cause: { code: "23505" } }); }, (_req, res) => { res.json({ ok: true }); });
  app.use(apiErrorHandler);
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const orig = console.error;
  console.error = (...a: unknown[]) => { lines.push(a.join(" ")); };
  try {
    assert.equal((await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/late`)).status, 200);
    await new Promise((r) => setTimeout(r, 50));
  } finally { console.error = orig; await new Promise<void>((r) => server.close(() => r())); }
  const text = lines.join("\n");
  assert.match(text, /error after next\(\).*23505/s);
  for (const secret of ["k1,ab", "params", "insert into"]) assert.equal(text.includes(secret), false, `log contains ${secret}`);
});

const BAD_VARIANTS: Record<string, string> = {
  plain: `try {} catch (error) { console.error("x", error); }`,
  warn: `try {} catch (e) { console.warn("x", e); }`,
  log: `try {} catch (err) { console.log("x", err); }`,
  info: `try {} catch (err) { console.info("x", err); }`,
  template: "try {} catch (err) { console.error(`failed: ${err}`); }",
  templateMessage: "try {} catch (err) { console.error(`failed: ${err.message}`); }",
  message: `try {} catch (err) { console.error("x", err.message); }`,
  redactOnly: `try {} catch (err) { console.error("x", redactForLog(err.message)); }`,
  asMessage: `try {} catch (emailErr) { console.error("x", (emailErr as Error)?.message); }`,
  stringify: `try {} catch (err) { console.error("x", JSON.stringify(err)); }`,
  stringCall: `try {} catch (err) { console.error("x", String(err)); }`,
  objectWrap: `try {} catch (err) { console.error("x", { error: err }); }`,
  multiLine: `try {} catch (err) {\n  console.error(\n    "x",\n    err,\n  );\n}`,
  alias: `const log = console.error; try {} catch (err) { log("x", err); }`,
  boundAlias: `const log = console.error.bind(console); try {} catch (err) { log("x", err); }`,
  destructured: `const { error } = console; try {} catch (err) { error("x", err); }`,
  callbackRef: `doIt().catch(console.error);`,
  callbackAlias: `const log = console.error; doIt().catch(log);`,
  promiseParam: `doIt().catch((reason) => console.error("x", reason));`,
  promiseParamRenamed: `doIt().catch((boom) => console.error("x", boom));`,
  catchRenamed: `try {} catch (boom) { console.error("x", boom); }`,
};
const GOOD_VARIANTS: Record<string, string> = {
  describe: `try {} catch (err) { console.error("x", describeError(err)); }`,
  logError: `try {} catch (err) { logError("x", err); }`,
  staticText: `console.error("[Webhook] Property not found");`,
  templateNoError: "console.log(`[Webhook] Property ${propertyId} not found`);",
  propertyNamedError: `console.log("x", result.error);`,
  keyNamedError: `console.log("x", { error: "static" });`,
  templateDescribe: "try {} catch (err) { console.error(`failed: ${describeError(err)}`); }",
};

test("the source scan catches every way of printing a raw error (and accepts the safe forms)", async () => {
  const { scanSource } = await import("./logScanTestLib");
  for (const [name, code] of Object.entries(BAD_VARIANTS)) {
    assert.ok(scanSource(code).length > 0, `variant not caught: ${name}`);
  }
  for (const [name, code] of Object.entries(GOOD_VARIANTS)) {
    assert.deepEqual(scanSource(code), [], `safe form flagged: ${name}`);
  }
  assert.equal(Object.keys(BAD_VARIANTS).length >= 16, true);
});

test("no server source prints a caught error, its message or a console method callback without describeError", async () => {
  const { readdirSync, readFileSync, statSync } = await import("fs");
  const { join } = await import("path");
  const { scanSource } = await import("./logScanTestLib");
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith(".ts") && !/\.(test|livecheck)\.ts$/.test(p) && !p.endsWith("logScanTestLib.ts") && !p.endsWith("safeErrors.ts")) files.push(p); } };
  walk(new URL(".", import.meta.url).pathname);
  const bad: string[] = [];
  for (const f of files) for (const h of scanSource(readFileSync(f, "utf8"), f)) bad.push(`${f}:${h.line}: ${h.text}  (${h.why})`);
  assert.deepEqual(bad, []);
});
