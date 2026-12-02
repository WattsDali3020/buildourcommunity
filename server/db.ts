import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "@shared/schema";
import { logError } from "./requestLogger";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
// An idle client error (for example a dropped connection) must not crash the process.
pool.on("error", (err) => {
  logError("[db] idle client error:", err);
});
export const db = drizzle(pool, { schema });
