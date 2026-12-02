/**
 * Mass assignment and ownership checks (audit M2, M3).
 * Real route table against a THROWAWAY LOCAL Postgres (127.0.0.1 only).
 *   TEST_DATABASE_URL=postgres://user:pw@127.0.0.1:5439/throwaway npx tsx --test --test-concurrency=1 server/ownershipAssignment.test.ts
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

let server: Server; let base = ""; let pool: any;
async function req(method: string, path: string, opts: { user?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.user) headers["x-test-user"] = opts.user;
  const res = await fetch(base + path, { signal: AbortSignal.timeout(15000), method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const text = await res.text();
  let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, text, json };
}
const row = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0];

const subBody = { propertyType: "vacant_land", name: "Mine", description: "d", streetAddress: "1 Main", city: "Town", state: "GA", zipCode: "30000", county: "Cty", estimatedValue: "1000", fundingGoal: "1000" };
const grantBody = { grantName: "G", grantLevel: "city", grantType: "community_development", grantingAgency: "A", amount: "100" };

before(async () => {
  ({ pool } = await import("./db"));
  const { registerRoutes } = await import("./routes");
  await pool.query(`TRUNCATE users, properties, property_grants, property_submissions, submission_documents CASCADE`);
  await pool.query(`INSERT INTO users (id,email,role) VALUES ('admin1','a@example.invalid','admin'),('owner1','o@example.invalid','user'),('other1','x@example.invalid','user')`);
  await pool.query(`INSERT INTO properties (id,owner_id,name,description,property_type,proposed_use,estimated_value,funding_goal,street_address,city,county,state,zip_code)
    VALUES ('prop1','owner1','Test','d','vacant_land','park',1000,1000,'1 Main','Town','Cty','GA','30000')`);
  await pool.query(`INSERT INTO property_grants (id,property_id,grant_name,grant_level,grant_type,granting_agency,amount) VALUES ('g1','prop1','Orig','city','community_development','Agency',100)`);
  await pool.query(`INSERT INTO property_submissions (id,owner_id,property_type,name,description,street_address,city,state,zip_code,county,estimated_value,funding_goal,status)
    VALUES ('draft1','owner1','vacant_land','D','d','1 Main','Town','GA','30000','Cty',1000,1000,'draft'),
           ('sent1','owner1','vacant_land','S','d','1 Main','Town','GA','30000','Cty',1000,1000,'submitted')`);
  await pool.query(`INSERT INTO property_submissions (id,owner_id,property_type,name,description,street_address,city,state,zip_code,county,estimated_value,funding_goal,status,ownership_confirmed,terms_accepted)
    VALUES ('mine1','other1','vacant_land','M','d','1 Main','Town','GA','30000','Cty',1000,1000,'draft',true,true),
           ('appr1','owner1','vacant_land','A','d','1 Main','Town','GA','30000','Cty',1000,1000,'approved',true,true),
           ('rej1','owner1','vacant_land','R','d','1 Main','Town','GA','30000','Cty',1000,1000,'rejected',true,true),
           ('own-draft','owner1','vacant_land','OD','d','1 Main','Town','GA','30000','Cty',1000,1000,'draft',true,true)`);
  await pool.query(`INSERT INTO submission_documents (id,submission_id,file_name,file_type,file_size,storage_key,document_type) VALUES
    ('docV','draft1','deed.pdf','application/pdf',10,'/objects/uploads/v','deed'),
    ('docM','mine1','mine.pdf','application/pdf',10,'/objects/uploads/m','deed')`);

  const app = express();
  app.use(express.json());
  app.use((r: any, _res, next) => { const u = r.headers["x-test-user"]; r.session = { userId: typeof u === "string" ? u : undefined }; next(); });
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

test("M2: creating a submission always uses the signed-in user as owner", async () => {
  const r = await req("POST", "/api/property-submissions", { user: "other1", body: { ...subBody, ownerId: "owner1", status: "approved", reviewedBy: "admin1" } });
  assert.equal(r.status, 201, r.text);
  const saved = await row(`SELECT owner_id, status, reviewed_by FROM property_submissions WHERE id=$1`, [r.json.id]);
  assert.equal(saved.owner_id, "other1");
  assert.equal(saved.status, "draft");
  assert.equal(saved.reviewed_by, null);
});

test("M2: an owner cannot approve their own submission or change its owner through PATCH", async () => {
  const r = await req("PATCH", "/api/property-submissions/draft1", { user: "owner1", body: { name: "Renamed", status: "approved", reviewedBy: "owner1", reviewNotes: "ok", ownerId: "other1" } });
  assert.equal(r.status, 200, r.text);
  const saved = await row(`SELECT name, owner_id, status, reviewed_by, review_notes FROM property_submissions WHERE id='draft1'`);
  assert.equal(saved.name, "Renamed");
  assert.equal(saved.owner_id, "owner1");
  assert.equal(saved.status, "draft");
  assert.equal(saved.reviewed_by, null);
  assert.equal(saved.review_notes, null);
});

test("M2: a submission cannot be edited after it is submitted; others cannot edit it at all", async () => {
  assert.equal((await req("PATCH", "/api/property-submissions/sent1", { user: "owner1", body: { name: "Late edit" } })).status, 409);
  assert.equal((await req("PATCH", "/api/property-submissions/draft1", { user: "other1", body: { name: "Hijack" } })).status, 403);
  assert.equal((await row(`SELECT name FROM property_submissions WHERE id='sent1'`)).name, "S");
});

test("M3: grants can be added, edited and deleted only by the property owner or an admin", async () => {
  assert.equal((await req("POST", "/api/properties/prop1/grants", { user: "other1", body: grantBody })).status, 403);
  assert.equal((await req("POST", "/api/properties/prop1/grants", { body: grantBody })).status, 401);
  assert.equal((await req("PATCH", "/api/grants/g1", { user: "other1", body: { grantName: "Hacked" } })).status, 403);
  assert.equal((await req("DELETE", "/api/grants/g1", { user: "other1" })).status, 403);
  assert.equal((await row(`SELECT grant_name FROM property_grants WHERE id='g1'`)).grant_name, "Orig");

  const created = await req("POST", "/api/properties/prop1/grants", { user: "owner1", body: grantBody });
  assert.equal(created.status, 201, created.text);
  const edited = await req("PATCH", "/api/grants/g1", { user: "owner1", body: { grantName: "Renamed", propertyId: "elsewhere" } });
  assert.equal(edited.status, 200, edited.text);
  assert.equal((await row(`SELECT grant_name, property_id FROM property_grants WHERE id='g1'`)).property_id, "prop1");
  assert.equal((await req("PATCH", "/api/grants/g1", { user: "owner1", body: { amount: "not a number at all", grantLevel: "bogus" } })).status, 400);
  assert.equal((await req("DELETE", "/api/grants/g1", { user: "admin1" })).status, 204);
});

test("M3: creating a property is admin only and answers with the new property", async () => {
  const body = { name: "New", description: "d", propertyType: "vacant_land", proposedUse: "park", estimatedValue: "1", fundingGoal: "1", streetAddress: "2 Main", city: "Town", county: "Cty", state: "GA", zipCode: "30000" };
  assert.equal((await req("POST", "/api/properties", { user: "other1", body })).status, 403);
  const r = await req("POST", "/api/properties", { user: "admin1", body });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.name, "New");
  assert.equal(r.json.ownerId, "admin1");
});

const docBody = { fileName: "a.pdf", fileType: "application/pdf", fileSize: 10, storageKey: "/objects/uploads/x", documentType: "deed" };

test("F19-1: a document can only be deleted through its own submission", async () => {
  // other1 owns 'mine1' and pairs it with the document of owner1's draft.
  const cross = await req("DELETE", "/api/property-submissions/mine1/documents/docV", { user: "other1" });
  assert.equal(cross.status, 404, cross.text);
  assert.equal(Number((await row(`SELECT count(*)::int n FROM submission_documents WHERE id='docV'`)).n), 1, "victim document was deleted");
  assert.equal((await req("DELETE", "/api/property-submissions/draft1/documents/docV", { user: "other1" })).status, 403);
  assert.equal((await req("DELETE", "/api/property-submissions/mine1/documents/docM", { user: "other1" })).status, 200);
  assert.equal(Number((await row(`SELECT count(*)::int n FROM submission_documents WHERE id='docM'`)).n), 0);
});

test("F19-2: /submit works from a draft or rejected submission, never from submitted or approved", async () => {
  assert.equal((await req("POST", "/api/property-submissions/appr1/submit", { user: "owner1" })).status, 409);
  assert.equal((await row(`SELECT status FROM property_submissions WHERE id='appr1'`)).status, "approved");
  assert.equal((await req("POST", "/api/property-submissions/sent1/submit", { user: "owner1" })).status, 409);
  assert.equal((await req("POST", "/api/property-submissions/own-draft/submit", { user: "owner1" })).status, 200);
  assert.equal((await row(`SELECT status FROM property_submissions WHERE id='own-draft'`)).status, "submitted");
  assert.equal((await req("POST", "/api/property-submissions/own-draft/submit", { user: "owner1" })).status, 409);
  assert.equal((await req("POST", "/api/property-submissions/rej1/submit", { user: "owner1" })).status, 200);
});

test("F19-3: documents cannot be added after a submission is submitted or approved", async () => {
  assert.equal((await req("POST", "/api/property-submissions/appr1/documents", { user: "owner1", body: docBody })).status, 409);
  assert.equal((await req("POST", "/api/property-submissions/sent1/documents", { user: "owner1", body: docBody })).status, 409);
  assert.equal((await req("POST", "/api/property-submissions/draft1/documents", { user: "owner1", body: docBody })).status, 201);
  assert.equal((await req("POST", "/api/property-submissions/draft1/documents", { user: "other1", body: docBody })).status, 403);
});
