import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";

export function openDatabase(path: string) {
  const sqlite = new Database(path, { create: true });
  // SQLite ignores foreign keys unless each connection turns them on.
  sqlite.run("PRAGMA foreign_keys = ON");
  // Wait up to 5 s for a lock instead of failing at once with SQLITE_BUSY.
  sqlite.run("PRAGMA busy_timeout = 5000");
  // Readers no longer block the writer. In-memory databases stay in "memory" mode.
  sqlite.run("PRAGMA journal_mode = WAL");
  return drizzle({ client: sqlite });
}

export type Db = ReturnType<typeof openDatabase>;
