/**
 * Durable run_id sequence (Auditor R3-2 / t910u).
 * Official run_id is <project_id>-<YYYYMMDD>-r<NN>. The sequence is allocated
 * atomically and must survive a process restart and a second instance.
 *
 * Backends:
 * - File store with an exclusive lock (default; used in tests and when no DB
 *   is configured). Path: PROJECT_SCORER_RUN_REGISTRY_DIR, else
 *   server/services/projectScorer/var/run_registry.
 * - Postgres run_registry table when PROJECT_SCORER_RUN_REGISTRY=postgres and
 *   DATABASE_URL is set (runRegistryPg.ts; Daniel t925u). The table comes from
 *   ./migrations/0001_run_registry.sql, applied once by Daniel after Auditor review.
 *   This module does not import server/db.ts and does not open DATABASE_URL in
 *   the default (file) mode.
 *
 * A unique-key collision fails closed (RUN_ID_COLLISION). The allocator never
 * returns a (project_id, date, seq) that is already committed. Retrying a
 * higher seq after a unique violation is allocation, not reuse. Exhaustion
 * fails closed.
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export class RunIdCollisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunIdCollisionError";
  }
}

/** Fail closed when a non-durable registry is used under NODE_ENV=production (R3-5 / R3-3). */
export class RunRegistryNotDurableError extends Error {
  readonly code = "RUN_REGISTRY_NOT_DURABLE";
  constructor(message: string) {
    super(message);
    this.name = "RunRegistryNotDurableError";
  }
}

export type RunRegistryBackend = "memory" | "postgres" | "file";

export function runRegistryBackend(): RunRegistryBackend {
  const v = process.env.PROJECT_SCORER_RUN_REGISTRY;
  if (v === "memory" || v === "postgres") return v;
  return "file";
}

/**
 * The default file store is not durable on Replit or redeploys. The in-memory
 * index is never durable. In NODE_ENV=production both are refused (fail closed,
 * RUN_REGISTRY_NOT_DURABLE) unless the file store is explicitly allowed with
 * PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL=1 (which still logs a warning).
 * Memory is never allowed in production. The scorer must stay behind
 * PROJECT_SCORER_ENABLED until the registry is backed by Postgres (needs
 * Daniel's DB go-ahead) or other durable storage.
 */
export function assertRunRegistryDurable(): void {
  if (process.env.NODE_ENV !== "production") return;
  const backend = runRegistryBackend();
  if (backend === "postgres" && !process.env.DATABASE_URL) {
    throw new RunRegistryNotDurableError("PROJECT_SCORER_RUN_REGISTRY=postgres needs DATABASE_URL (RUN_REGISTRY_NOT_DURABLE)");
  }
  if (backend === "memory") {
    throw new RunRegistryNotDurableError(
      "PROJECT_SCORER_RUN_REGISTRY=memory is not durable and is refused when NODE_ENV=production (RUN_REGISTRY_NOT_DURABLE)"
    );
  }
  if (backend === "file") {
    if (process.env.PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL === "1") {
      console.warn(
        `[project-scorer] The file store at ${runRegistryDir()} is not durable on Replit or redeploys. Allowed only because PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL=1. The scorer should stay behind PROJECT_SCORER_ENABLED until the registry is backed by Postgres (needs Daniel's DB go-ahead) or other durable storage.`
      );
      return;
    }
    throw new RunRegistryNotDurableError(
      `The file store at ${runRegistryDir()} (Auditor F8: the configured path) is not durable on Replit or redeploys. The project scorer must stay behind PROJECT_SCORER_ENABLED until the registry is backed by Postgres (needs Daniel's DB go-ahead) or other durable storage. Refusing NODE_ENV=production with the file store unless PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL=1 (RUN_REGISTRY_NOT_DURABLE).`
    );
  }
}

type FileRegistry = Record<string, number>;

let testDir: string | null = null;

export function _setRunRegistryDir(dir: string | null): void {
  testDir = dir;
}

export function runRegistryDir(): string {
  if (testDir) return testDir;
  if (process.env.PROJECT_SCORER_RUN_REGISTRY_DIR) return process.env.PROJECT_SCORER_RUN_REGISTRY_DIR;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    return join(here, "var", "run_registry");
  } catch {
    return join(process.cwd(), "server/services/projectScorer/var/run_registry");
  }
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function withExclusiveLock<T>(lockPath: string, fn: () => T): T {
  mkdirSync(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + 5_000;
  while (true) {
    try {
      const fd = openSync(lockPath, "wx");
      try {
        return fn();
      } finally {
        closeSync(fd);
        try {
          unlinkSync(lockPath);
        } catch {
          // lock file already gone
        }
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") throw err;
      if (Date.now() > deadline) {
        throw new RunIdCollisionError(
          `run_id registry lock timed out at ${lockPath}; failing closed rather than reusing a sequence`
        );
      }
      sleepMs(10);
    }
  }
}

function fileKey(projectId: string, yyyymmdd: string): string {
  return `${projectId}|${yyyymmdd}`;
}

function allocateInFile(projectId: string, yyyymmdd: string): number {
  const dir = runRegistryDir();
  mkdirSync(dir, { recursive: true });
  const dataPath = join(dir, "registry.json");
  const lockPath = join(dir, "registry.lock");
  return withExclusiveLock(lockPath, () => {
    let data: FileRegistry = {};
    if (existsSync(dataPath)) {
      data = JSON.parse(readFileSync(dataPath, "utf8")) as FileRegistry;
    }
    const key = fileKey(projectId, yyyymmdd);
    const prev = data[key] ?? 0;
    const next = prev + 1;
    if (next < 1 || next <= prev) {
      throw new RunIdCollisionError(
        `run_id sequence collision for ${projectId} on ${yyyymmdd}: refusing to reuse r${String(prev).padStart(2, "0")}`
      );
    }
    data[key] = next;
    const tmp = join(dir, `registry.json.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`);
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, dataPath);
    return next;
  });
}

/** In-memory unique-index stand-in for the DB unique (project_id, date, seq) contract. Not a production store. */
const memoryIndex = new Set<string>();
const memoryLast = new Map<string, number>();

export function _resetMemoryIndex(): void {
  memoryIndex.clear();
  memoryLast.clear();
}

export function allocateInMemoryIndex(projectId: string, yyyymmdd: string): number {
  const prefix = `${projectId}|${yyyymmdd}`;
  const next = (memoryLast.get(prefix) ?? 0) + 1;
  const key = `${prefix}|${next}`;
  if (memoryIndex.has(key) || next < 1) {
    throw new RunIdCollisionError(`run_id sequence collision for ${projectId} on ${yyyymmdd}; failing closed rather than reusing r${String(next).padStart(2, "0")}`);
  }
  memoryIndex.add(key);
  memoryLast.set(prefix, next);
  return next;
}

/**
 * Allocate the next seq for (project_id, YYYYMMDD). Sync so scoreProject stays sync.
 * The file lock is the default durable store. A Postgres path is reserved behind
 * PROJECT_SCORER_RUN_REGISTRY=postgres and is not opened by tests or the default path.
 */
export function allocateRunSeq(projectId: string, yyyymmdd: string): number {
  assertRunRegistryDurable();
  if (process.env.PROJECT_SCORER_RUN_REGISTRY === "memory") {
    return allocateInMemoryIndex(projectId, yyyymmdd);
  }
  if (process.env.PROJECT_SCORER_RUN_REGISTRY === "postgres") {
    // Postgres allocation is async and happens in the route (runRegistryPg.ts) before scoring; the
    // seq is passed in via ScoreOptions.preallocatedRun. Reaching here means none was given: fail closed.
    throw new RunIdCollisionError(
      "PROJECT_SCORER_RUN_REGISTRY=postgres allocates run_ids in the async route path (runRegistryPg.ts); no preallocated seq was supplied, failing closed"
    );
  }
  return allocateInFile(projectId, yyyymmdd);
}

/** Test hook: wipe the current file/memory registry so the next seq is r01. Never points at a production DB. */
export function _resetPersistentRegistry(): void {
  _resetMemoryIndex();
  const dir = testDir ?? process.env.PROJECT_SCORER_RUN_REGISTRY_DIR;
  if (!dir) return;
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
  mkdirSync(dir, { recursive: true });
}
