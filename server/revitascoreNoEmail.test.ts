/**
 * RevitaScore self-registration fails closed when email delivery is not configured:
 * nothing is created and no key is returned.
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL is required (throwaway local Postgres only)");
const dbHost = new URL(testUrl).hostname;
if (dbHost !== "127.0.0.1" && dbHost !== "localhost") throw new Error(`Refusing non-local host: ${dbHost}`);
process.env.DATABASE_URL = testUrl;
process.env.SESSION_SECRET = "test-only-secret";
delete process.env.ISSUER_URL;
delete process.env.SMTP_HOST; delete process.env.SMTP_USER; delete process.env.SMTP_PASS;

let server: Server; let base = ""; let pool: any;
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
  await pool.end();
  setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
});

test("register without email delivery: 503, nothing created, no key in the response", async () => {
  const res = await fetch(base + "/api/revitascore/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Pat", email: "x@example.invalid", use_case: "other" }) });
  const text = await res.text();
  assert.equal(res.status, 503, text);
  assert.equal(/"key"/.test(text), false);
  assert.equal(Number((await pool.query(`SELECT count(*)::int n FROM revitascore_api_keys`)).rows[0].n), 0);
});
