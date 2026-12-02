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

const { rateLimit, normalizeRateLimitPath } = await import("./middleware/rateLimit");

test("normalizeRateLimitPath: case, slashes, escapes and ids", () => {
  const a = normalizeRateLimitPath("/api/waitlist");
  for (const v of ["/API/waitlist", "/api/waitlist/", "//api//waitlist", "/Api/WaitList///", "/api/%77aitlist"]) assert.equal(normalizeRateLimitPath(v), a, v);
  assert.equal(normalizeRateLimitPath("/api/things/1"), normalizeRateLimitPath("/api/things/987654"));
  assert.equal(normalizeRateLimitPath("/api/things/3f2c9a7e-1b2d-4c3e-8f90-123456789abc"), "/api/things/:id");
  assert.notEqual(normalizeRateLimitPath("/api/a"), normalizeRateLimitPath("/api/b"));
});

async function serve(limiter: express.RequestHandler) {
  const app = express();
  app.use(limiter);
  app.use((_req, res) => res.json({ ok: true }));
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}
const hit = async (base: string, path: string) => (await fetch(base + path, { method: "POST" })).status;

test("case, trailing-slash and id variants share one bucket", async () => {
  const s = await serve(rateLimit({ windowMs: 60000, maxRequests: 3 }));
  try {
    assert.equal(await hit(s.base, "/api/waitlist"), 200);
    assert.equal(await hit(s.base, "/API/Waitlist"), 200);
    assert.equal(await hit(s.base, "/api/waitlist/"), 200);
    assert.equal(await hit(s.base, "/api/WAITLIST"), 429);
    assert.equal(await hit(s.base, "/api/waitlist/"), 429);
  } finally { await s.close(); }
  const s2 = await serve(rateLimit({ windowMs: 60000, maxRequests: 2 }));
  try {
    assert.equal(await hit(s2.base, "/api/items/1"), 200);
    assert.equal(await hit(s2.base, "/api/items/2"), 200);
    assert.equal(await hit(s2.base, "/api/items/3"), 429);
  } finally { await s2.close(); }
});

let server: Server; let base = ""; let pool: any;
before(async () => {
  ({ pool } = await import("./db"));
  const { registerRoutes } = await import("./routes");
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

test("validate-access: guessing is limited even when the path spelling changes", async () => {
  const paths = ["/api/private-offerings/validate-access", "/API/Private-Offerings/Validate-Access", "/api/private-offerings/validate-access/"];
  let blockedAt = -1;
  for (let i = 0; i < 25; i++) {
    const r = await fetch(base + paths[i % 3], { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ offeringId: "nope", accessCode: `guess${i}` }) });
    if (r.status === 429) { blockedAt = i; break; }
  }
  assert.ok(blockedAt > 0 && blockedAt <= 21, `expected a 429 by the 21st attempt, got ${blockedAt}`);
});
