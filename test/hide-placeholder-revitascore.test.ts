import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { getRevitaScorePublicResponse } from "../server/services/revitascore-public-response";

function assertNoScoreOrRoi(payload: unknown, label: string) {
  assert.ok(payload && typeof payload === "object", `${label} should be an object`);
  const body = payload as Record<string, unknown>;
  const raw = JSON.stringify(body);
  assert.equal(body.status, "coming_soon", `${label} status`);
  assert.equal(body.message, "Score coming soon", `${label} message`);
  assert.equal("projectedAnnualROI" in body, false, `${label} must omit projectedAnnualROI`);
  assert.equal("metrics" in body, false, `${label} must omit metrics`);
  assert.equal("score" in body, false, `${label} must omit score`);
  assert.equal(raw.includes("projectedAnnualROI"), false, `${label} JSON must not include projectedAnnualROI`);
  assert.match(raw, /coming_soon/);
}

async function listen(app: express.Express): Promise<{ server: http.Server; url: string }> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("failed to bind test server");
  }
  return { server, url: `http://127.0.0.1:${addr.port}` };
}

async function main() {
  const helperBody = getRevitaScorePublicResponse();
  assertNoScoreOrRoi(helperBody, "helper");

  const app = express();
  // Mirrors the public scoring route in server/routes.ts.
  app.get("/api/revitascore/:county/:projectType", (_req, res) => {
    res.json(getRevitaScorePublicResponse());
  });

  const { server, url } = await listen(app);
  try {
    const response = await fetch(
      `${url}/api/revitascore/Fulton/Affordable%20Housing?budget=500000`
    );
    assert.equal(response.status, 200);
    const apiBody = await response.json();
    console.log("API_RESPONSE=" + JSON.stringify(apiBody));
    assertNoScoreOrRoi(apiBody, "GET /api/revitascore/:county/:projectType");
    console.log("hide-placeholder-revitascore tests passed");
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
