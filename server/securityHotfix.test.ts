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

const ACCESS_CODE = "SECRETCODE-4711";
const OWNER_EMAIL = "hidden-owner@example.invalid";

let server: Server;
let base = "";
let pool: any;

async function req(method: string, path: string, opts: { user?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.user) headers["x-test-user"] = opts.user;
  const res = await fetch(base + path, {
    signal: AbortSignal.timeout(15000),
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

  await pool.query(`TRUNCATE users, properties, token_offerings, offering_phases, token_holdings,
    token_purchases, property_submissions, submission_documents, property_nominations,
    private_offering_invites, wishes CASCADE`);
  await pool.query(`INSERT INTO users (id,email,role,kyc_status,wallet_address,risk_disclosure_acknowledged_at) VALUES
    ('admin1','admin@example.invalid','admin','verified','0xa',now()),
    ('owner1','owner@example.invalid','user','verified','0xb',now()),
    ('buyer1','buyer@example.invalid','user','verified','0xc',now()),
    ('other1','other@example.invalid','user','pending',NULL,NULL)`);
  await pool.query(`INSERT INTO properties (id,owner_id,name,description,property_type,proposed_use,estimated_value,funding_goal,street_address,city,county,state,zip_code)
    VALUES ('prop1','owner1','Test','d','vacant_land','park',1000,1000,'1 Main','Town','Cty','GA','30000')`);
  await pool.query(`INSERT INTO token_offerings (id,property_id,token_symbol,token_name,total_supply,offering_type,access_code)
    VALUES ('off-priv','prop1','T1','Test1',1000,'private',$1)`, [ACCESS_CODE]);
  await pool.query(`INSERT INTO offering_phases (offering_id,phase,phase_order,base_price,current_price,price_multiplier,token_allocation,max_tokens_per_person,is_active)
    VALUES ('off-priv','county',1,10,10,1,1000,100,true)`);
  await pool.query(`INSERT INTO private_offering_invites (offering_id,email,invite_code) VALUES ('off-priv','invitee@example.invalid','INVITE123')`);
  await pool.query(`INSERT INTO property_submissions (id,owner_id,property_type,name,description,street_address,city,state,zip_code,county,estimated_value,funding_goal)
    VALUES ('sub1','owner1','vacant_land','S','d','9 Private Rd','Town','GA','30000','Cty',1000,1000)`);
  await pool.query(`INSERT INTO submission_documents (submission_id,file_name,file_type,file_size,storage_key,document_type)
    VALUES ('sub1','deed.pdf','application/pdf',10,'/objects/uploads/private-deed','deed')`);
  await pool.query(`INSERT INTO property_nominations (id,nominator_id,property_address,city,county,state,description,why_this_property,detected_owner_name,detected_owner_email,detected_owner_phone,owner_notification_link)
    VALUES ('nom1','buyer1','5 Elm','Town','Cty','GA','d','w','Hidden Owner',$1,'555-0100','/owner-response/forged')`, [OWNER_EMAIL]);

  await pool.query(`INSERT INTO wishes (id,title,description,category,location,zip_code,email)
    VALUES ('wish1','t','d','c','Town','30000','wisher@example.invalid')`);

  const app = express();
  app.use(express.json());
  // Test-only session stand-in: express-session skips itself when req.session already exists.
  app.use((r: any, _res, next) => {
    const user = r.headers["x-test-user"];
    r.session = { userId: typeof user === "string" ? user : undefined };
    next();
  });
  server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
  setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
});

const holdings = async () => Number((await one(`SELECT count(*)::int AS n FROM token_holdings`)).n);
const purchases = async () => Number((await one(`SELECT count(*)::int AS n FROM token_purchases`)).n);

// ---------------- B1 ----------------
test("B1: unknown, unverified or missing payment methods are rejected and credit nothing", async () => {
  const good = { propertyId: "prop1", tokenCount: 5, phase: "county", amount: 50 };
  const bodies: Array<Record<string, unknown>> = [
    { ...good, paymentMethod: "free" },
    { ...good, paymentMethod: "bank" },
    { ...good, paymentMethod: "FREE" },
    { ...good, paymentMethod: 7 },
    { ...good },
  ];
  for (const body of bodies) {
    const r = await req("POST", "/api/purchase", { user: "buyer1", body });
    assert.ok(r.status >= 400 && r.status < 500, `paymentMethod=${JSON.stringify(body.paymentMethod)} -> ${r.status} ${r.text}`);
  }
  assert.equal(await holdings(), 0, "no token holdings may be credited");
  assert.equal(await purchases(), 0, "no purchase row may be created");
});

test("B1: POST /api/purchases (no payment step) is closed and credits nothing", async () => {
  const phase = await one(`SELECT id FROM offering_phases LIMIT 1`);
  const r = await req("POST", "/api/purchases", {
    user: "buyer1",
    body: { offeringId: "off-priv", phaseId: phase.id, tokenCount: 5, pricePerToken: 1 },
  });
  assert.ok(r.status >= 400 && r.status < 500, `${r.status} ${r.text}`);
  assert.equal(await holdings(), 0);
  assert.equal(await purchases(), 0);
});

// ---------------- B3 ----------------
test("B3: accessCode is not returned by property detail or with-access", async () => {
  const detail = await req("GET", "/api/properties/prop1");
  assert.equal(detail.status, 200);
  assert.equal(detail.text.includes(ACCESS_CODE), false, "accessCode leaked by /api/properties/:id");
  assert.equal("accessCode" in (detail.json.offering ?? {}), false);

  const withAccess = await req("GET", `/api/offerings/off-priv/with-access?accessCode=${ACCESS_CODE}`);
  assert.equal(withAccess.status, 200);
  assert.equal(withAccess.text.includes(ACCESS_CODE), false, "accessCode leaked by with-access");
});

test("B3: invite list is limited to the offering owner or an admin", async () => {
  const path = "/api/private-offerings/off-priv/invites";
  assert.equal((await req("GET", path)).status, 401);
  const other = await req("GET", path, { user: "other1" });
  assert.equal(other.status, 403);
  assert.equal(other.text.includes("invitee@example.invalid"), false);
  assert.equal((await req("GET", path, { user: "buyer1" })).status, 403);
  assert.equal((await req("GET", path, { user: "owner1" })).status, 200);
  assert.equal((await req("GET", path, { user: "admin1" })).status, 200);
  const create = await req("POST", path, { user: "other1", body: { email: "x@example.invalid" } });
  assert.equal(create.status, 403);
});

// ---------------- B2 / RH-01 ----------------
test("B2: submission reads need sign-in and ownership (list, one, documents, ?ownerId=, /api/submissions)", async () => {
  const reads = ["/api/property-submissions", "/api/property-submissions?ownerId=owner1", "/api/property-submissions?status=submitted",
    "/api/property-submissions/sub1", "/api/property-submissions/sub1/documents", "/api/submissions"];
  for (const path of reads) {
    const anon = await req("GET", path);
    assert.equal(anon.status, 401, `anon ${path} -> ${anon.status}`);
    assert.equal(anon.text.includes("private-deed") || anon.text.includes("9 Private Rd"), false, path);
  }
  for (const path of ["/api/property-submissions?ownerId=owner1", "/api/property-submissions?status=submitted",
    "/api/property-submissions/sub1", "/api/property-submissions/sub1/documents", "/api/submissions"]) {
    const other = await req("GET", path, { user: "other1" });
    assert.equal(other.status, 403, `other user ${path} -> ${other.status}`);
    assert.equal(other.text.includes("private-deed") || other.text.includes("9 Private Rd"), false, path);
  }
  const ownList = await req("GET", "/api/property-submissions", { user: "other1" });
  assert.equal(ownList.status, 200);
  assert.deepEqual(ownList.json, []);

  for (const path of ["/api/property-submissions", "/api/property-submissions?ownerId=owner1",
    "/api/property-submissions/sub1", "/api/property-submissions/sub1/documents"]) {
    const owner = await req("GET", path, { user: "owner1" });
    assert.equal(owner.status, 200, `owner ${path} -> ${owner.status}`);
  }
  for (const path of ["/api/property-submissions?status=submitted", "/api/property-submissions/sub1",
    "/api/property-submissions/sub1/documents", "/api/submissions"]) {
    assert.equal((await req("GET", path, { user: "admin1" })).status, 200, `admin ${path}`);
  }
});

test("B2: /objects/* needs sign-in and admin", async () => {
  assert.equal((await req("GET", "/objects/uploads/private-deed")).status, 401);
  assert.equal((await req("GET", "/objects/uploads/private-deed", { user: "owner1" })).status, 403);
  const admin = await req("GET", "/objects/uploads/private-deed", { user: "admin1" });
  assert.ok(admin.status !== 401 && admin.status !== 403, `admin passes the gate, got ${admin.status}`);
});

// ---------------- B4 ----------------
test("B4: owner-response links are switched off and cannot change owner data", async () => {
  const token = Buffer.from(`nom1:${Date.now()}`).toString("base64url");
  const get = await req("GET", `/api/owner-response/${token}`);
  assert.ok(get.status >= 400, `GET -> ${get.status}`);
  const post = await req("POST", `/api/owner-response/${token}`, {
    body: { interested: true, contactEmail: "attacker@example.invalid", contactPhone: "000" },
  });
  assert.ok(post.status >= 400, `POST -> ${post.status}`);
  const row = await one(`SELECT detected_owner_email, detected_owner_phone, owner_response_status FROM property_nominations WHERE id='nom1'`);
  assert.equal(row.detected_owner_email, OWNER_EMAIL);
  assert.equal(row.detected_owner_phone, "555-0100");
  assert.equal(row.owner_response_status, null);
});

test("B4: public nomination reads hide owner details; admins still see them", async () => {
  for (const path of ["/api/nominations", "/api/nominations/nom1"]) {
    const anon = await req("GET", path);
    assert.equal(anon.status, 200, path);
    for (const needle of [OWNER_EMAIL, "Hidden Owner", "555-0100", "owner-response/forged", "detectedOwner", "ownerNotificationLink"]) {
      assert.equal(anon.text.includes(needle), false, `${path} leaks ${needle}`);
    }
    const admin = await req("GET", path, { user: "admin1" });
    assert.ok(admin.text.includes(OWNER_EMAIL), `${path} admin view keeps owner email`);
  }
});

// ---------------- live-site audit P1-1 / P1-2 ----------------
test("wishes: public list has no email", async () => {
  for (const path of ["/api/wishes", "/api/wishes?zipCode=30000"]) {
    const r = await req("GET", path);
    assert.equal(r.status, 200, path);
    assert.equal(r.json.length, 1, path);
    assert.equal(r.text.includes("wisher@example.invalid"), false, `${path} leaks email`);
    assert.equal("email" in r.json[0], false, path);
  }
});

test("holdings and voting power: sign-in required, own data or admin only", async () => {
  const paths = ["/api/users/buyer1/holdings", "/api/users/buyer1/voting-power/off-priv"];
  for (const path of paths) {
    assert.equal((await req("GET", path)).status, 401, `anon ${path}`);
    assert.equal((await req("GET", path, { user: "other1" })).status, 403, `other ${path}`);
    assert.equal((await req("GET", path, { user: "buyer1" })).status, 200, `self ${path}`);
    assert.equal((await req("GET", path, { user: "admin1" })).status, 200, `admin ${path}`);
  }
});

test("check-eligibility: sign-in required and a body userId is ignored", async () => {
  const phase = await one(`SELECT id FROM offering_phases LIMIT 1`);
  const body = { userId: "buyer1", phaseId: phase.id, tokenCount: 1 };
  assert.equal((await req("POST", "/api/purchases/check-eligibility", { body })).status, 401);
  const ok = await req("POST", "/api/purchases/check-eligibility", { user: "other1", body });
  assert.equal(ok.status, 200);
});
