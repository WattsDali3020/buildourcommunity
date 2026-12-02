/**
 * RevitaScore self-registration: the API key must only be delivered by email, never in the HTTP response.
 * Runs the real route against a throwaway LOCAL Postgres and a fake local SMTP server (no network).
 *   TEST_DATABASE_URL=postgres://user:pw@127.0.0.1:5439/throwaway npx tsx --test server/revitascoreRegister.test.ts
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import net from "net";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL is required (throwaway local Postgres only)");
const dbHost = new URL(testUrl).hostname;
if (dbHost !== "127.0.0.1" && dbHost !== "localhost") throw new Error(`Refusing non-local host: ${dbHost}`);
process.env.DATABASE_URL = testUrl;
process.env.SESSION_SECRET = "test-only-secret";
delete process.env.ISSUER_URL;

// Fake SMTP server: records DATA, or refuses mail when `refuse` is set.
let refuse = false;
const mails: string[] = [];
const smtp = net.createServer((sock) => {
  let data = false; let buf = "";
  sock.write("220 fake ESMTP\r\n");
  sock.on("data", (chunk) => {
    buf += chunk.toString();
    if (data) {
      if (buf.endsWith("\r\n.\r\n")) { mails.push(buf); buf = ""; data = false; sock.write("250 queued\r\n"); }
      return;
    }
    for (const line of buf.split("\r\n").filter(Boolean)) {
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === "EHLO" || cmd === "HELO") sock.write("250-fake\r\n250 AUTH PLAIN LOGIN\r\n");
      else if (cmd === "AUTH") sock.write("235 ok\r\n");
      else if (cmd === "MAIL") sock.write(refuse ? "554 refused\r\n" : "250 ok\r\n");
      else if (cmd === "RCPT") sock.write("250 ok\r\n");
      else if (cmd === "DATA") { data = true; sock.write("354 go\r\n"); }
      else if (cmd === "QUIT") { sock.write("221 bye\r\n"); sock.end(); }
      else sock.write("250 ok\r\n");
    }
    if (!data) buf = "";
  });
});
await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
process.env.SMTP_HOST = "127.0.0.1";
process.env.SMTP_PORT = String((smtp.address() as AddressInfo).port);
process.env.SMTP_USER = "test@example.invalid";
process.env.SMTP_PASS = "x";

let server: Server; let base = ""; let pool: any;
const post = async (body: unknown) => {
  const res = await fetch(base + "/api/revitascore/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
const form = (email: string) => ({ name: "Pat <b>", email, use_case: "other", organization: "Org & Co" });

before(async () => {
  ({ pool } = await import("./db"));
  const { registerRoutes } = await import("./routes");
  await pool.query(`TRUNCATE revitascore_api_keys CASCADE`);
  const app = express();
  app.use(express.json());
  app.use((r: any, _res, next) => { r.session = {}; next(); });
  server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  smtp.close();
  await pool.end();
  setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
});

test("register: the response has no key; the key arrives only by email, with name and organization escaped", async () => {
  const r = await post(form("new1@example.invalid"));
  assert.equal(r.status, 201, r.text);
  assert.equal("key" in r.json, false);
  const row = (await pool.query(`SELECT key FROM revitascore_api_keys WHERE owner_email='new1@example.invalid'`)).rows[0];
  assert.ok(row?.key && row.key.length >= 32);
  assert.equal(r.text.includes(row.key), false, "key leaked in response");
  const mail = mails.find((m) => m.includes(row.key));
  assert.ok(mail, "key not found in the email");
  assert.equal(mail!.includes("Pat <b>"), false, "name must be HTML-escaped");
  assert.ok(mail!.includes("Pat &lt;b&gt;"));
});

test("register: if the email cannot be sent, the key is removed and not returned", async () => {
  refuse = true;
  try {
    const r = await post(form("new2@example.invalid"));
    assert.equal(r.status, 502, r.text);
    assert.equal(Number((await pool.query(`SELECT count(*)::int n FROM revitascore_api_keys WHERE owner_email='new2@example.invalid'`)).rows[0].n), 0);
  } finally { refuse = false; }
});

test("N17-4: registering an email that already has a key looks the same as a new registration, creates nothing and sends no key", async () => {
  const first = await post(form("dup1@example.invalid"));
  assert.equal(first.status, 201, first.text);
  const firstKey = (await pool.query(`SELECT key FROM revitascore_api_keys WHERE owner_email='dup1@example.invalid'`)).rows[0].key;
  const mailsBefore = mails.length;
  const again = await post(form("DUP1@example.invalid"));
  assert.equal(again.status, 201, again.text);
  assert.deepEqual(Object.keys(again.json).sort(), Object.keys(first.json).sort());
  assert.equal(again.json.emailed, true);
  assert.equal(again.json.ownerEmail, "dup1@example.invalid");
  assert.equal(again.json.tier, "free");
  assert.equal(again.text.includes("already"), false);
  // Same work as a new registration: one mail goes out, to the address's own owner, without a key.
  assert.equal(mails.length, mailsBefore + 1, "the duplicate path must send exactly one notice");
  assert.equal(mails[mails.length - 1].includes(firstKey), false, "the notice must not contain a key");
  assert.equal(Number((await pool.query(`SELECT count(*)::int n FROM revitascore_api_keys WHERE lower(owner_email)='dup1@example.invalid'`)).rows[0].n), 1);
});

test("N17-4: if the notice cannot be sent, a duplicate gets the same 502 a new registration would", async () => {
  await post(form("dup2@example.invalid"));
  refuse = true;
  try {
    const r = await post(form("dup2@example.invalid"));
    assert.equal(r.status, 502, r.text);
    assert.equal(Number((await pool.query(`SELECT count(*)::int n FROM revitascore_api_keys WHERE owner_email='dup2@example.invalid'`)).rows[0].n), 1);
  } finally { refuse = false; }
});

test("F16-1/N17-2: a failed insert's error, as logged by the app, has no key or email", async () => {
  const { logError, dbErrorCode } = await import("./requestLogger");
  const { db } = await import("./db");
  const { revitascoreApiKeys } = await import("@shared/schema");
  const key = "LEAKKEY" + "a".repeat(40);
  const values = { key, tier: "free", ownerEmail: "leak1@example.invalid", ownerName: "Leaky Name", useCase: "other", dailyLimit: 3 } as any;
  await db.insert(revitascoreApiKeys).values(values);
  let caught: any;
  try { await db.insert(revitascoreApiKeys).values({ ...values }); } catch (e) { caught = e; }
  assert.ok(caught, "second insert should fail");
  // The values can sit in the message (drizzle 0.44+ wraps the error) or in the driver's `detail`
  // (this lockfile); check every place so the premise holds on both.
  const raw = [caught.message, caught.detail, caught.cause?.message, caught.cause?.detail].filter(Boolean).join(" ");
  assert.ok(raw.includes(key) || raw.includes("leak1@example.invalid"), "premise: the raw error carries the inserted values");
  assert.equal(dbErrorCode(caught), "23505");
  const logged: unknown[][] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { logged.push(a); };
  try { logError("[RevitaScore] Registration error:", caught); } finally { console.error = orig; }
  const text = logged.map((a) => a.join(" ")).join("\n");
  for (const secret of [key, "LEAKKEY", "leak1@", "Leaky Name"]) assert.equal(text.includes(secret), false, `log contains ${secret}`);
  assert.match(text, /23505/);
});
