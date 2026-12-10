import { Database } from "bun:sqlite";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as schema from "./schema";

// Relative to this file, so it works whatever folder the process starts in.
const defaultMigrationsFolder = join(import.meta.dir, "../drizzle");

// Opens the database and applies the migrations it has not seen yet.
// Only one process should open it at startup: the server runs as a single process
// (rooms live in memory), and two processes migrating at once could apply the same migration twice.
// migrationsFolder is only changed by tests.
export function openDatabase(path: string, migrationsFolder = defaultMigrationsFolder) {
  const sqlite = new Database(path, { create: true });
  try {
    // Wait up to 5 s for a lock instead of failing at once with SQLITE_BUSY.
    sqlite.run("PRAGMA busy_timeout = 5000");
    // Readers no longer block the writer. In-memory databases stay in "memory" mode.
    sqlite.run("PRAGMA journal_mode = WAL");
    const db = drizzle({ client: sqlite, schema });
    // Migrate with foreign keys off, as SQLite requires for schema changes. migrate() runs inside
    // a transaction, where SQLite ignores PRAGMA foreign_keys, so with the checks on, a table
    // rebuild (DROP TABLE users) would cascade and delete every session.
    sqlite.run("PRAGMA foreign_keys = OFF");
    migrate(db, { migrationsFolder });
    // The checks were off: make sure no row points to a row that no longer exists.
    const broken = sqlite.query("PRAGMA foreign_key_check").all();
    if (broken.length > 0) throw new Error(`Foreign key check failed after migrations: ${JSON.stringify(broken)}`);
    // SQLite ignores foreign keys unless each connection turns them on.
    sqlite.run("PRAGMA foreign_keys = ON");
    return db;
  } catch (error) {
    // Never leave a half-opened database behind.
    sqlite.close();
    throw error;
  }
}

export type Db = ReturnType<typeof openDatabase>;
