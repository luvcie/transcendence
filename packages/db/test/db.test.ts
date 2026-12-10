import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { openDatabase, sessions, users, type Db } from "../src";

const inOneHour = () => new Date(Date.now() + 3_600_000);

describe("openDatabase", () => {
  test("creates the tables, and opening the same file again changes nothing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "42tris-db-"));
    try {
      const path = join(dir, "test.db");
      const first = openDatabase(path);
      first.insert(users).values({ email: "paul@42.fr", username: "paul" }).run();
      first.$client.close();

      const second = openDatabase(path);
      const tables = second.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'sessions') ORDER BY name`);
      expect(tables.map(t => t.name)).toEqual(["sessions", "users"]);
      expect(second.select().from(users).all()).toHaveLength(1);
      second.$client.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("schema", () => {
  let db: Db;
  beforeEach(() => { db = openDatabase(":memory:"); });
  afterEach(() => { db.$client.close(); });

  const addPaul = () => db.insert(users).values({ email: "paul@42.fr", username: "paul" }).returning().get();

  test("creates a user with an id, a creation date and no password", () => {
    const paul = addPaul();
    expect(paul.id).toBe(1);
    expect(paul.createdAt).toBeInstanceOf(Date);
    expect(paul.passwordHash).toBeNull();
  });

  test("rejects an email already taken, whatever the case", () => {
    addPaul();
    expect(() => db.insert(users).values({ email: "PAUL@42.fr", username: "other" }).run())
      .toThrow("UNIQUE constraint failed: users.email");
  });

  test("rejects a username already taken, whatever the case", () => {
    addPaul();
    expect(() => db.insert(users).values({ email: "other@42.fr", username: "Paul" }).run())
      .toThrow("UNIQUE constraint failed: users.username");
  });

  test("keeps the case the user typed, and finds them whatever the case", () => {
    db.insert(users).values({ email: "Ana@42.fr", username: "Ana" }).run();
    expect(db.select().from(users).where(eq(users.email, "ANA@42.FR")).get()?.username).toBe("Ana");
    expect(db.select().from(users).where(eq(users.username, "ana")).get()?.email).toBe("Ana@42.fr");
  });

  test("rejects a session for a user that does not exist", () => {
    expect(() => db.insert(sessions).values({ id: "hash", userId: 999, expiresAt: inOneHour() }).run())
      .toThrow("FOREIGN KEY constraint failed");
  });

  test("deleting a user deletes their sessions", () => {
    const paul = addPaul();
    db.insert(sessions).values({ id: "hash", userId: paul.id, expiresAt: inOneHour() }).run();
    db.delete(users).where(eq(users.id, paul.id)).run();
    expect(db.select().from(sessions).all()).toHaveLength(0);
  });

  test("sends user text as a parameter, never inside the SQL", () => {
    addPaul();
    const malicious = "x' OR '1'='1";
    const query = db.select().from(users).where(eq(users.email, malicious));
    const { sql: text, params } = query.toSQL();
    expect(text).toEndWith(`where "users"."email" = ?`);
    expect(params).toEqual([malicious]);
    expect(query.all()).toEqual([]);
  });
});
