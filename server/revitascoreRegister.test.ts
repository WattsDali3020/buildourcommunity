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

const mailTo = (addr: string) => mails.filter((m) => m.includes(`To: ${addr}`) || m.toLowerCase().includes(`<${addr}>`)).length;

test("cooldown: the first duplicate sends exactly one notice, repeats inside the window send none and answer the same, and after the window one is sent again", async () => {
  const { resetNoticeCooldown } = await import("./services/noticeCooldown");
  const prev = process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES;
  process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES = "0.02"; // 1.2 seconds
  resetNoticeCooldown();
  try {
    const fresh = await post(form("cool1@example.invalid"));
    assert.equal(fresh.status, 201, fresh.text);
    const base = mails.length;
    const d1 = await post(form("cool1@example.invalid"));
    assert.equal(d1.status, 201);
    assert.equal(mails.length, base + 1, "first duplicate: exactly one notice");
    for (const variant of ["cool1@example.invalid", "COOL1@example.invalid", " cool1@Example.invalid "]) {
      const again = await post(form(variant));
      assert.equal(again.status, 201, again.text);
      assert.deepEqual(again.json, d1.json, "same body inside the window");
    }
    assert.equal(mails.length, base + 1, "repeats inside the window send nothing");
    const other = await post(form("cool2@example.invalid"));
    assert.equal(other.status, 201);
    const otherDup = await post(form("cool2@example.invalid"));
    assert.equal(otherDup.status, 201);
    assert.equal(mails.length, base + 3, "another recipient has its own window (its key mail + its notice)");
    await new Promise((r) => setTimeout(r, 1400));
    const after = await post(form("cool1@example.invalid"));
    assert.equal(after.status, 201);
    assert.equal(mails.length, base + 4, "after the window one notice is sent again");
    assert.equal(Number((await pool.query(`SELECT count(*)::int n FROM revitascore_api_keys WHERE owner_email IN ('cool1@example.invalid','cool2@example.invalid')`)).rows[0].n), 2);
  } finally {
    if (prev === undefined) delete process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES; else process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES = prev;
    resetNoticeCooldown();
  }
});

test("cooldown: a repeat inside the window takes about as long as a send", async () => {
  const { resetNoticeCooldown } = await import("./services/noticeCooldown");
  const { typicalSendMs } = await import("./services/email");
  resetNoticeCooldown();
  await post(form("cool3@example.invalid"));
  await post(form("cool3@example.invalid")); // sends the notice and starts the window
  const typical = typicalSendMs();
  assert.ok(typical !== null && typical >= 0);
  const t0 = Date.now();
  const r = await post(form("cool3@example.invalid"));
  const ms = Date.now() - t0;
  assert.equal(r.status, 201);
  assert.ok(ms >= typical! * 0.85 - 2, `took ${ms}ms, a send takes about ${typical}ms`);
  resetNoticeCooldown();
});

test("name and organization are bounded (400 before anything is created or sent), for new and existing addresses", async () => {
  const before = mails.length;
  const long = "x".repeat(101);
  for (const [label, body] of [
    ["name too long", { ...form("cap1@example.invalid"), name: long }],
    ["name blank", { ...form("cap1@example.invalid"), name: "   " }],
    ["name not text", { ...form("cap1@example.invalid"), name: { a: 1 } }],
    ["organization too long", { ...form("cap1@example.invalid"), organization: "y".repeat(201) }],
    ["email not text", { ...form("cap1@example.invalid"), email: ["a@b.co"] }],
  ] as const) {
    const r = await post(body);
    assert.equal(r.status, 400, `${label}: ${r.text}`);
  }
  // An existing address gets the same 400, so the cap cannot be used to find out who is registered.
  await post(form("cap2@example.invalid"));
  const mailsAfterFirst = mails.length;
  assert.equal((await post({ ...form("cap2@example.invalid"), name: long })).status, 400);
  assert.equal(mails.length, mailsAfterFirst, "no mail for a rejected request");
  assert.equal(Number((await pool.query(`SELECT count(*)::int n FROM revitascore_api_keys WHERE owner_email='cap1@example.invalid'`)).rows[0].n), 0);
  assert.equal(mails.length, before + 1);
  // Exactly 100 characters is fine and the mail carries it.
  const ok = await post({ ...form("cap3@example.invalid"), name: "n".repeat(100) });
  assert.equal(ok.status, 201, ok.text);
  assert.ok(mails[mails.length - 1].replace(/=\r?\n/g, "").includes("n".repeat(100)), "mail carries the 100-character name");
});
