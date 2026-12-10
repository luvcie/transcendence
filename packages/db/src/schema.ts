import { sql } from "drizzle-orm";
import { customType, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Filled in by SQLite itself: milliseconds since 1970, like Date.now().
const now = sql`(unixepoch('subsec') * 1000)`;

// Text that SQLite compares without case, in unique indexes and in WHERE alike.
// NOCASE only folds ASCII letters (A-Z), so usernames will be limited to ASCII.
const textNoCase = customType<{ data: string }>({ dataType: () => "text COLLATE NOCASE" });

export const users = sqliteTable(
  "users",
  {
    // AUTOINCREMENT: the id of a deleted user is never given to someone else.
    id: integer().primaryKey({ autoIncrement: true }),
    // Stored as typed, compared without case: "Paul@42.fr" and "paul@42.fr" are the same account.
    email: textNoCase().notNull(),
    username: textNoCase().notNull(),
    // Null for accounts that only sign in with 42 OAuth.
    passwordHash: text("password_hash"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
  },
  // Plain column indexes, not lower(...) expressions: drizzle-kit can rebuild them safely.
  (t) => [
    uniqueIndex("users_email_unique").on(t.email),
    uniqueIndex("users_username_unique").on(t.username),
  ],
);

export const sessions = sqliteTable(
  "sessions",
  {
    // SHA-256 of the session token, never the token itself.
    id: text().primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId)],
);

export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
