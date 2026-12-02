/**
 * Dependency and proxy-trust checks (RH-07).
 *   npx tsx --test server/depsAndProxy.test.ts
 * The drizzle query smoke test needs TEST_DATABASE_URL (throwaway local Postgres, 127.0.0.1 only);
 * without it that one test is skipped. No production database is ever used.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "http";
import { readFileSync } from "fs";
import type { AddressInfo } from "net";

const version = (name: string): string => JSON.parse(readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), "utf8")).version;

after(() => { setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref(); });
const atLeast = (have: string, want: string): boolean => {
  const a = have.split(".").map((n) => parseInt(n, 10));
  const b = want.split(".").map((n) => parseInt(n, 10));
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
};

test("installed versions are past the advisories (drizzle-orm, proxy-addr, @openzeppelin/contracts)", () => {
  assert.ok(atLeast(version("drizzle-orm"), "0.45.2"), `drizzle-orm ${version("drizzle-orm")}`);
  assert.ok(atLeast(version("proxy-addr"), "2.0.8"), `proxy-addr ${version("proxy-addr")}`);
  assert.ok(atLeast(version("@openzeppelin/contracts"), "5.0.2"), `openzeppelin ${version("@openzeppelin/contracts")}`);
});

test("trust proxy is exactly one hop (never true) in the auth setup", () => {
  const src = readFileSync(new URL("./replit_integrations/auth/replitAuth.ts", import.meta.url), "utf8");
  assert.match(src, /app\.set\("trust proxy", 1\)/);
  assert.equal(/trust proxy",\s*true/.test(src), false);
});

test("with one trusted hop, a spoofed X-Forwarded-For cannot change req.ip", async () => {
  const app = express();
  app.set("trust proxy", 1);
  app.get("/ip", (req, res) => res.json({ ip: req.ip }));
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  try {
    // The proxy appends the address it actually saw (203.0.113.9) after whatever the client sent.
    const ips = new Set<string>();
    for (const forged of ["1.2.3.4", "5.6.7.8", "::ffff:10.0.0.1", "1.1.1.1, 2.2.2.2"]) {
      const r = await fetch(`http://127.0.0.1:${port}/ip`, { headers: { "x-forwarded-for": `${forged}, 203.0.113.9` } });
      ips.add((await r.json()).ip);
    }
    assert.deepEqual([...ips], ["203.0.113.9"], "every request keys on the proxy-appended address");
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("rate-limit key ignores a spoofed X-Forwarded-For (same bucket for forged values)", async () => {
  process.env.DATABASE_URL ??= "postgres://127.0.0.1:9/none";
  const { rateLimit } = await import("./middleware/rateLimit");
  const limiter = rateLimit({ windowMs: 60_000, maxRequests: 2 });
  const app = express();
  app.set("trust proxy", 1);
  app.post("/x", limiter, (_req, res) => res.json({ ok: true }));
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  try {
    const statuses: number[] = [];
    for (const forged of ["1.2.3.4", "5.6.7.8", "9.9.9.9"]) {
      const r = await fetch(`http://127.0.0.1:${port}/x`, { method: "POST", headers: { "x-forwarded-for": `${forged}, 203.0.113.50` } });
      statuses.push(r.status);
    }
    assert.deepEqual(statuses, [200, 200, 429]);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("nodemailer 10 still builds and sends through createTransport (json transport, no network)", async () => {
  const nodemailer = (await import("nodemailer")).default;
  const t = nodemailer.createTransport({ jsonTransport: true });
  const info = await t.sendMail({ from: "a@example.invalid", to: "b@example.invalid", subject: "s", text: "t" });
  assert.match(String(info.message), /"subject":"s"/);
});

const testUrl = process.env.TEST_DATABASE_URL;
test("drizzle 0.45: the app's storage queries still run on a throwaway Postgres", { skip: !testUrl }, async () => {
  const host = new URL(testUrl!).hostname;
  assert.ok(host === "127.0.0.1" || host === "localhost", "refusing non-local database");
  process.env.DATABASE_URL = testUrl;
  const { storage } = await import("./storage");
  const { pool } = await import("./db");
  try {
    await pool.query(`TRUNCATE users, property_submissions CASCADE`);
    await pool.query(`INSERT INTO users (id,email) VALUES ('u1','u1@example.invalid')`);
    await pool.query(`INSERT INTO property_submissions (id,owner_id,property_type,name,description,street_address,city,state,zip_code,county,estimated_value,funding_goal,status)
      VALUES ('s1','u1','vacant_land','S','d','1 Main','Town','GA','30000','Cty',1,1,'submitted')`);
    assert.equal((await storage.getPropertySubmissionsByStatus("submitted")).length, 1);
    assert.equal((await storage.getPropertySubmissionsByStatus("draft")).length, 0);
    assert.equal((await storage.getPropertySubmissionsByOwner("u1")).length, 1);
    assert.equal((await storage.getUser("u1"))?.email, "u1@example.invalid");
  } finally {
    await pool.end();
  }
});
