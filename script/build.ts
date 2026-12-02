import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { rm, readFile, mkdir, cp } from "fs/promises";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "axios",
  "connect-pg-simple",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "memorystore",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "passport",
  "passport-local",
  "pg",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
  "zod-validation-error",
];

async function buildAll() {
  await rm("dist", { recursive: true, force: true });

  console.log("building client...");
  await viteBuild();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  // Auditor N12: copy scorer data into dist so a production CJS bundle can load it without the
  // source tree. Auditor F7 (US round 1): copy it ONCE. dist/projectScorer/data is found by
  // loadData.dataDir() via both cwd/dist/projectScorer/data and dirname(dist/index.cjs)/projectScorer/data.
  const dataSrc = "server/services/projectScorer/data";
  const dataDest = "dist/projectScorer/data";
  await mkdir(dataDest, { recursive: true });
  await cp(dataSrc, dataDest, { recursive: true });
  console.log("copied project scorer data to", dataDest);
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
