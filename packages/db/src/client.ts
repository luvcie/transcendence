import { Database } from "bun:sqlite";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import * as schema from "./schema";

// Relative to this file, so it works whatever folder the process starts in.
const defaultMigrationsFolder = join(import.meta.dir, "../drizzle");

// Applies Drizzle migrations in one IMMEDIATE transaction so PRAGMA foreign_key_check runs before
// COMMIT (SQLite's documented schema-change order) and violations roll back both data/schema and
// __drizzle_migrations. Keeps Drizzle's SQLiteSyncDialect journal table and created_at tracking.
function applyMigrations(sqlite: Database, migrationsFolder: string) {
  const migrations = readMigrationFiles({ migrationsFolder });
  const run = sqlite.transaction(() => {
    sqlite.run(`
      CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
        id SERIAL PRIMARY KEY,
        hash text NOT NULL,
        created_at numeric
      )
    `);
    const last = sqlite
      .query<{ created_at: number }, []>(
        'SELECT created_at FROM "__drizzle_migrations" ORDER BY created_at DESC LIMIT 1',
      )
      .get();
    for (const migration of migrations) {
      if (last === null || Number(last.created_at) < migration.folderMillis) {
        for (const stmt of migration.sql) {
          if (stmt.trim() !== "") sqlite.run(stmt);
        }
        sqlite.run(
          'INSERT INTO "__drizzle_migrations" ("hash", "created_at") VALUES (?, ?)',
          [migration.hash, migration.folderMillis],
        );
      }
    }
    // Foreign keys were off for schema changes: reject and roll back any broken references before COMMIT.
    const broken = sqlite.query("PRAGMA foreign_key_check").all();
    if (broken.length > 0) {
      throw new Error(`Foreign key check failed after migrations: ${JSON.stringify(broken)}`);
    }
  });
  run.immediate();
}

// Opens the database and applies any pending migrations.
// The server runs as a single process (rooms live in memory); BEGIN IMMEDIATE still serializes
// overlapping startup opens against SQLite's write lock (within busy_timeout) instead of double-applying.
// migrationsFolder is only changed by tests.
export function openDatabase(path: string, migrationsFolder = defaultMigrationsFolder) {
  const sqlite = new Database(path, { create: true });
  try {
    // Wait up to 5 s for a lock instead of failing at once with SQLITE_BUSY.
    sqlite.run("PRAGMA busy_timeout = 5000");
    // Readers no longer block the writer. In-memory databases stay in "memory" mode.
    sqlite.run("PRAGMA journal_mode = WAL");
    // Migrate with foreign keys off, as SQLite requires for schema changes. SQLite ignores
    // PRAGMA foreign_keys inside a transaction, so with checks on, a table rebuild
    // (DROP TABLE users) would cascade and delete every session.
    sqlite.run("PRAGMA foreign_keys = OFF");
    applyMigrations(sqlite, migrationsFolder);
    // SQLite ignores foreign keys unless each connection turns them on.
    sqlite.run("PRAGMA foreign_keys = ON");
    return drizzle({ client: sqlite, schema });
  } catch (error) {
    // Never leave a half-opened database behind.
    sqlite.close();
    throw error;
  }
}

export type Db = ReturnType<typeof openDatabase>;
