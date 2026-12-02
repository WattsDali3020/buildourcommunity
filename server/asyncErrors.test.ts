import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "http";
import type { AddressInfo } from "net";
// securityGuards imports the storage layer, which needs a DATABASE_URL string at import time.
// This placeholder is never connected to.
process.env.DATABASE_URL ??= "postgres://127.0.0.1:9/none";
const { installAsyncErrorHandling, apiErrorHandler, isOneOf } = await import("./securityGuards");

// Pure unit tests (no database).
async function serve(register: (app: express.Express) => void) {
  const app = express();
  installAsyncErrorHandling(app);
  register(app);
  app.use(apiErrorHandler);
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("a rejected async handler answers 500 with a generic message and the process survives", async () => {
  let unhandled = 0;
  const onUnhandled = () => { unhandled++; };
  process.on("unhandledRejection", onUnhandled);
  const s = await serve((app) => {
    app.get("/boom", async () => { throw new Error("secret detail: relation users"); });
    app.post("/boom2", (_req, _res, next) => next(), async () => { throw new Error("secret detail 2"); });
    app.get("/ok", async (_req, res) => { res.json({ ok: true }); });
  });
  try {
    for (const [method, path] of [["GET", "/boom"], ["POST", "/boom2"]]) {
      const r = await fetch(s.base + path, { method });
      const text = await r.text();
      assert.equal(r.status, 500, path);
      assert.equal(text.includes("secret detail"), false, text);
    }
    assert.equal((await fetch(s.base + "/ok")).status, 200);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(unhandled, 0, "no unhandled rejection");
  } finally {
    process.off("unhandledRejection", onUnhandled);
    await s.close();
  }
});

test("a thrown error with a 4xx status keeps its status; app.get(setting) still works", async () => {
  const s = await serve((app) => {
    app.get("/bad", async () => { throw Object.assign(new Error("nope"), { status: 400 }); });
  });
  try {
    assert.equal((await fetch(s.base + "/bad")).status, 400);
  } finally { await s.close(); }
  const app = express();
  installAsyncErrorHandling(app);
  assert.equal(app.get("etag") !== undefined, true);
});

test("isOneOf rejects arrays, empty and unknown values", () => {
  assert.equal(isOneOf("draft", ["draft"]), true);
  assert.equal(isOneOf(["draft"], ["draft"]), false);
  assert.equal(isOneOf("garbage", ["draft"]), false);
  assert.equal(isOneOf(undefined, ["draft"]), false);
});

test("4xx errors do not echo internal messages unless marked safe; next() is passed on only once", async () => {
  let seenByNext = 0;
  const s = await serve((app) => {
    app.get("/internal4xx", async () => { throw Object.assign(new Error("secret db detail"), { status: 400 }); });
    app.get("/exposed", async () => { throw Object.assign(new Error("Bad JSON"), { status: 400, expose: true }); });
    // Handler calls next() and then fails: the follow-up handler must run once, not twice.
    app.get("/twice", async (_req, _res, next) => { next(); throw new Error("late failure"); }, (_req, res) => { seenByNext++; res.json({ ok: true }); });
  });
  try {
    const a = await fetch(s.base + "/internal4xx");
    const aText = await a.text();
    assert.equal(a.status, 400);
    assert.equal(aText.includes("secret db detail"), false, aText);
    const b = await fetch(s.base + "/exposed");
    assert.match(await b.text(), /Bad JSON/);
    const c = await fetch(s.base + "/twice");
    assert.equal(c.status, 200);
    assert.equal(seenByNext, 1);
  } finally { await s.close(); }
});
