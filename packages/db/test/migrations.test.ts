import { afterEach, expect, test } from "bun:test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { openDatabase, sessions, users } from "../src";

// What drizzle-kit writes when a schema change needs SQLite to rebuild a table:
// create a copy, move the rows, drop the original, rename the copy. Here the rebuild changes nothing.
const rebuildUsers = [
  "PRAGMA foreign_keys=OFF;",
  "CREATE TABLE `__new_users` (`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL, `email` text COLLATE NOCASE NOT NULL, `username` text COLLATE NOCASE NOT NULL, `password_hash` text, `created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL);",
  "INSERT INTO `__new_users`(\"id\", \"email\", \"username\", \"password_hash\", \"created_at\") SELECT \"id\", \"email\", \"username\", \"password_hash\", \"created_at\" FROM `users`;",
  "DROP TABLE `users`;",
  "ALTER TABLE `__new_users` RENAME TO `users`;",
  "PRAGMA foreign_keys=ON;",
  "CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);",
  "CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`);",
].join("--> statement-breakpoint\n");

const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

// A database file in use, with one user and one session, migrated with a copy of the real migrations.
async function databaseInUse() {
  const dir = await mkdtemp(join(tmpdir(), "42tris-migrations-"));
  dirs.push(dir);
  const migrations = join(dir, "drizzle");
  await cp(join(import.meta.dir, "../drizzle"), migrations, { recursive: true });
  const path = join(dir, "test.db");
  const db = openDatabase(path, migrations);
  const paul = db.insert(users).values({ email: "paul@42.fr", username: "Paul" }).returning().get();
  db.insert(sessions).values({ id: "hash", userId: paul.id, expiresAt: new Date(Date.now() + 3_600_000) }).run();
  db.$client.close();
  return { path, migrations, paulId: paul.id };
}

// Adds a migration after the last one, the way drizzle-kit does: a .sql file plus a journal entry.
async function addMigration(migrations: string, tag: string, body: string) {
  const journalPath = join(migrations, "meta/_journal.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  const last = journal.entries.at(-1);
  journal.entries.push({ ...last, idx: last.idx + 1, when: last.when + 1, tag });
  await writeFile(journalPath, JSON.stringify(journal, null, 2));
  await writeFile(join(migrations, `${tag}.sql`), body);
}

// Removes the last migration from the copied folder so tests can simulate reverting a bad migration.
async function removeLastMigration(migrations: string) {
  const journalPath = join(migrations, "meta/_journal.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  const removed = journal.entries.pop();
  await writeFile(journalPath, JSON.stringify(journal, null, 2));
  if (removed) await rm(join(migrations, `${removed.tag}.sql`), { force: true });
}

test("a migration that rebuilds users keeps every user and their sessions", async () => {
  const { path, migrations, paulId } = await databaseInUse();
  await addMigration(migrations, "0001_rebuild_users", rebuildUsers);

  const db = openDatabase(path, migrations);
  try {
    expect(db.all(sql`SELECT id FROM __drizzle_migrations`)).toHaveLength(2);
    expect(db.select().from(users).all()).toHaveLength(1);
    expect(db.select().from(sessions).where(eq(sessions.userId, paulId)).all()).toHaveLength(1);
    // Case-insensitive lookup and unique indexes survive the rebuild.
    expect(db.select().from(users).where(eq(users.email, "PAUL@42.FR")).get()?.id).toBe(paulId);
    // Foreign keys are on again once the database is open.
    expect(() => db.insert(sessions).values({ id: "orphan", userId: 999, expiresAt: new Date() }).run())
      .toThrow("FOREIGN KEY constraint failed");
  } finally {
    db.$client.close();
  }
});

test("rolls back a migration that leaves broken references so the database reopens cleanly", async () => {
  const { path, migrations, paulId } = await databaseInUse();
  await addMigration(
    migrations,
    "0001_orphan_session",
    "INSERT INTO `sessions` (`id`, `user_id`, `expires_at`) VALUES ('ghost', 999, 0);",
  );

  expect(() => openDatabase(path, migrations)).toThrow("Foreign key check failed after migrations");

  // Reverting the bad migration leaves the on-disk database intact and ready for a valid migration.
  await removeLastMigration(migrations);
  const reopened = openDatabase(path, migrations);
  try {
    expect(reopened.all(sql`SELECT id FROM __drizzle_migrations`)).toHaveLength(1);
    expect(reopened.select().from(users).all()).toHaveLength(1);
    expect(reopened.select().from(sessions).all().map((s) => s.id)).toEqual(["hash"]);
    expect(() => reopened.insert(sessions).values({ id: "orphan", userId: 999, expiresAt: new Date() }).run())
      .toThrow("FOREIGN KEY constraint failed");
  } finally {
    reopened.$client.close();
  }

  // A valid rebuild migration still applies cleanly afterwards.
  await addMigration(migrations, "0001_rebuild_users", rebuildUsers);
  const rebuilt = openDatabase(path, migrations);
  try {
    expect(rebuilt.all(sql`SELECT id FROM __drizzle_migrations`)).toHaveLength(2);
    expect(rebuilt.select().from(sessions).where(eq(sessions.userId, paulId)).all()).toHaveLength(1);
  } finally {
    rebuilt.$client.close();
  }
});

test("rolls back a mid-migration SQL error so the database reopens cleanly", async () => {
  const { path, migrations, paulId } = await databaseInUse();
  await addMigration(
    migrations,
    "0001_fail_midway",
    [
      "CREATE TABLE `temp_data` (`id` integer PRIMARY KEY);",
      "DELETE FROM `users` WHERE `id` = 1;",
      "THIS IS INVALID SQL;",
    ].join("--> statement-breakpoint\n"),
  );

  expect(() => openDatabase(path, migrations)).toThrow();

  await removeLastMigration(migrations);
  const reopened = openDatabase(path, migrations);
  try {
    expect(reopened.all(sql`SELECT id FROM __drizzle_migrations`)).toHaveLength(1);
    expect(reopened.select().from(users).all().map((u) => u.id)).toEqual([paulId]);
    expect(reopened.select().from(sessions).all().map((s) => s.id)).toEqual(["hash"]);
    expect(
      reopened.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'temp_data'`),
    ).toEqual([]);
    expect(() => reopened.insert(sessions).values({ id: "orphan", userId: 999, expiresAt: new Date() }).run())
      .toThrow("FOREIGN KEY constraint failed");
  } finally {
    reopened.$client.close();
  }
});
