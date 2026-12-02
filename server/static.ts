import express, { type Express } from "express";
import fs from "fs";
import path from "path";

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  app.use(express.static(distPath));

  // Removed public routes: plain 404 (no redirect). The client renders the not-found page.
  const removedRoutes = /^\/(invest|tokenize|explore|litepaper|transfers|properties(\/[^/]+)?)\/?$/i;
  app.use((req, res, next) => {
    if (req.method === "GET" && removedRoutes.test(req.path)) {
      res.status(404).sendFile(path.resolve(distPath, "index.html"));
      return;
    }
    next();
  });

  // fall through to index.html if the file doesn't exist
  app.use("*", (_req, res) => {
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
