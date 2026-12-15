import { eq } from "drizzle-orm";
import { sessions, users, type Db, type User } from "@42tris/db";

// The database, or the tx that db.transaction(tx => …) hands to its function: both run the same queries.
// Db["transaction"] is the method, its first parameter is that function, and the function's first parameter is tx.
type Queries = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

// 30 days, in seconds as the cookie's Max-Age wants.
export const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

// What our tokens look like: 32 bytes in base64url. Cookie values come from outside, so anything else is not a session.
const isToken = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

// The database keeps only this hash: whoever reads it cannot rebuild a token to open a session.
// A fast hash is enough here, unlike for passwords: the token is random and long, there is nothing to guess.
export const hashToken = (token: string) => new Bun.CryptoHasher("sha256").update(token).digest("hex");

// Returns the token for the cookie. 32 bytes (256 bits) from the system's secure generator: impossible to guess.
export function createSession(db: Queries, userId: number) {
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  db.insert(sessions).values({ id: hashToken(token), userId, expiresAt: new Date(Date.now() + SESSION_MAX_AGE * 1000) }).run();
  return token;
}

// The user behind a cookie value, if its session exists and has not expired. An expired session is deleted on sight.
export function findSessionUser(db: Db, token: unknown): User | undefined {
  if (!isToken(token)) return;
  const row = db.select({ user: users, expiresAt: sessions.expiresAt }).from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, hashToken(token))).get();
  if (row && row.expiresAt.getTime() <= Date.now()) {
    deleteSession(db, token);
    return;
  }
  return row?.user;
}

export function deleteSession(db: Queries, token: unknown) {
  if (isToken(token)) db.delete(sessions).where(eq(sessions.id, hashToken(token))).run();
}
