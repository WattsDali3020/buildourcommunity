/** Spawn N child allocators against the same registry dir; print JSON array of seqs. */
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const tsx = join(process.cwd(), "node_modules/tsx/dist/cli.mjs");
const cli = join(here, "allocRunSeqCli.ts");
const n = Number(process.argv[2] || 8);
const projectId = process.argv[3] || "concurrent-alloc";
const yyyymmdd = process.argv[4] || "20261201";

function allocOnce(): Promise<number> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [tsx, cli, projectId, yyyymmdd], {
      env: process.env,
      cwd: process.cwd(),
    });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => {
      out += String(d);
    });
    p.stderr.on("data", (d) => {
      err += String(d);
    });
    p.on("close", (code) => {
      if (code !== 0) reject(new Error(`alloc child exited ${code}: ${err || out}`));
      else resolve(Number(out.trim()));
    });
  });
}

async function main(): Promise<void> {
  const seqs = await Promise.all(Array.from({ length: n }, () => allocOnce()));
  process.stdout.write(JSON.stringify(seqs));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
