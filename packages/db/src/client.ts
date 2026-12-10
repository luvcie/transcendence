import { Database } from "bun:sqlite";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as schema from "./schema";

// Relative to this file, so it works whatever folder the process starts in.
const migrationsFolder = join(import.meta.dir, "../drizzle");

export function openDatabase(path: string) {
  const sqlite = new Database(path, { create: true });
  // SQLite ignores foreign keys unless each connection turns them on.
  sqlite.run("PRAGMA foreign_keys = ON");
  // Wait up to 5 s for a lock instead of failing at once with SQLITE_BUSY.
  sqlite.run("PRAGMA busy_timeout = 5000");
  // Readers no longer block the writer. In-memory databases stay in "memory" mode.
  sqlite.run("PRAGMA journal_mode = WAL");
  const db = drizzle({ client: sqlite, schema });
  // Applies the migrations this database has not seen yet, in order.
  migrate(db, { migrationsFolder });
  return db;
}

export type Db = ReturnType<typeof openDatabase>;
