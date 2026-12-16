import { Elysia, t } from "elysia";
import { eq } from "drizzle-orm";
import { users, type Db, type User } from "@42tris/db";
import { LoginBodySchema, PublicUserSchema, RegisterBodySchema, type PublicUser } from "@42tris/protocol";
import { HashGate, ServerBusyError } from "./gate";
import { LoginLimiter } from "./limiter";
import { createSession, deleteSession, findSessionUser, SESSION_MAX_AGE, sweepExpiredSessions } from "./sessions";

// OWASP's baseline for argon2id: 19 MiB and 2 passes (about 30 ms). Bun's default, 64 MiB per hash,
// would let a few simultaneous logins take hundreds of MB on our 512 MB machine.
const HASHING = { algorithm: "argon2id", memoryCost: 19456, timeCost: 2 } as const;

// The browser logs every 4xx answer as an error in the console, which the subject requires to stay clean.
// So what our pages expect (a guest, a wrong password, a taken email, too many attempts) is answered with
// 2xx, and the body says it: { user } or { error: "CODE" }. HTTP errors are left for what our pages never
// send: an invalid body, another site's request, a busy server, our own bugs.
// Error bodies: { error: "CODE" }. Declared per route so Eden tells the front which codes each one can return.
const failure = <T extends string>(code: T) => t.Object({ error: t.Literal(code) }, { additionalProperties: false });
const SignedInSchema = t.Object({ user: PublicUserSchema }, { additionalProperties: false });
const SessionUserSchema = t.Object({ user: t.Union([PublicUserSchema, t.Null()]) }, { additionalProperties: false });
// Seconds until the email may try again, in the body: a Retry-After header means nothing on a 200.
const TooManyAttemptsSchema = t.Object({ error: t.Literal("TOO_MANY_ATTEMPTS"), retryAfter: t.Integer({ minimum: 1 }) }, { additionalProperties: false });

const toPublic = (user: User): PublicUser => ({ id: user.id, email: user.email, username: user.username, createdAt: user.createdAt.getTime() });

export interface AuthOptions {
  db: Db;
  production?: boolean;
  // Pages allowed to send requests that change something: the same list as the WebSocket's (ALLOWED_ORIGINS).
  origins?: ReadonlySet<string>;
}

// POST /api/auth/register, POST /api/auth/login, POST /api/auth/logout, GET /api/auth/me.
export function auth({ db, production = false, origins = new Set() }: AuthOptions) {
  // __Host-: the browser only accepts it with Secure, Path=/ and no Domain, so no other site or subdomain can set it.
  // Plain http in development cannot carry a Secure cookie, hence the plain name there.
  const name = production ? "__Host-session" : "session";
  const attributes = { httpOnly: true, sameSite: "lax", path: "/", secure: production } as const;
  // Unknown emails are still checked against this hash, so the response time does not tell which emails exist.
  const decoy = Bun.password.hash(crypto.randomUUID(), HASHING);
  const limiter = new LoginLimiter();
  // Every hash of a request goes through here: at most 2 at once, 32 waiting (gate.ts).
  const hashing = new HashGate();
  let stopSweep: (() => void) | undefined;

  return new Elysia({ prefix: "/api/auth" })
    // Expired sessions are deleted while the server listens, and the timer ends with it (main.ts stops the app
    // before closing the database). app.handle() alone, as in most tests, starts nothing.
    .onStart(() => { stopSweep = sweepExpiredSessions(db); })
    .onStop(() => { stopSweep?.(); })
    .onError(({ code, error, set, status }) => {
      if (error instanceof ServerBusyError) {
        set.headers["retry-after"] = "1";
        return status(503, { error: "SERVER_BUSY" });
      }
      // Our own short body instead of Elysia's details, which echo what was sent, passwords included.
      if (code === "VALIDATION" && error.type === "body") return status(422, { error: "INVALID_BODY", field: error.valueError?.path ?? "" });
      if (code === "PARSE") return status(400, { error: "INVALID_BODY" });
      if (code === "NOT_FOUND") return;
      // Anything else is our fault. The default 500 sends the error message, and a failed query's message lists its values.
      console.error("Auth request failed:", error instanceof Error ? error.name : code);
      return status(500, { error: "INTERNAL_ERROR" });
    })
    // CSRF, the layer after SameSite=Lax: a request that changes something must come from our own pages.
    // Same list as the WebSocket gate in app.ts. Browsers send Origin on every POST, so a request without
    // one is refused too: our pages never send that, and the check must not depend on which client is asking.
    .onBeforeHandle(({ request, status }) => {
      if (request.method === "GET" || request.method === "HEAD") return;
      const origin = request.headers.get("origin");
      if (!origin || (origin !== new URL(request.url).origin && !origins.has(origin))) return status(403, { error: "ORIGIN_REJECTED" });
    })
    .post("/register", async ({ body, cookie, status }) => {
      const passwordHash = await hashing.run(() => Bun.password.hash(body.password, HASHING));
      let created: { user: User; token: string };
      try {
        // All or nothing: if saving the session fails, no account is left behind without one.
        created = db.transaction(tx => {
          const user = tx.insert(users).values({ email: body.email, username: body.username, passwordHash }).returning().get();
          // As when logging in, the session the browser already had ends here (and stays if anything fails).
          deleteSession(tx, cookie[name].value);
          return { user, token: createSession(tx, user.id) };
        });
      } catch (error) {
        // The UNIQUE indexes decide, not a SELECT beforehand: two simultaneous sign-ups cannot both win.
        if (!(error instanceof Error) || (error as { code?: string }).code !== "SQLITE_CONSTRAINT_UNIQUE") throw error;
        return { error: error.message.includes("users.email") ? "EMAIL_TAKEN" as const : "USERNAME_TAKEN" as const };
      }
      cookie[name].set({ ...attributes, value: created.token, maxAge: SESSION_MAX_AGE });
      return status(201, { user: toPublic(created.user) });
    }, { body: RegisterBodySchema, response: { 200: t.Union([failure("EMAIL_TAKEN"), failure("USERNAME_TAKEN")]), 201: SignedInSchema } })
    .post("/login", ({ body, cookie }) => hashing.run(async () => {
      // Counted inside the gate: a request refused with 503 tried nothing, so it does not use up an attempt.
      // First thing in it, and for unknown emails too: TOO_MANY_ATTEMPTS must not reveal which emails have an account.
      const wait = limiter.take(body.email);
      if (wait > 0) return { error: "TOO_MANY_ATTEMPTS" as const, retryAfter: Math.ceil(wait / 1000) };
      const user = db.select().from(users).where(eq(users.email, body.email)).get();
      // The same work whether the account exists or not. Accounts made with 42 (M6) have no password and fail too.
      const valid = await Bun.password.verify(body.password, user?.passwordHash ?? await decoy);
      if (!user?.passwordHash || !valid) return { error: "INVALID_CREDENTIALS" as const };
      limiter.clear(body.email);
      // Always a new token, never the one the browser already had (session fixation), whose session ends here.
      deleteSession(db, cookie[name].value);
      cookie[name].set({ ...attributes, value: createSession(db, user.id), maxAge: SESSION_MAX_AGE });
      return { user: toPublic(user) };
    }), { body: LoginBodySchema, response: { 200: t.Union([SignedInSchema, failure("INVALID_CREDENTIALS"), TooManyAttemptsSchema]) } })
    .post("/logout", ({ cookie, status }) => {
      deleteSession(db, cookie[name].value);
      // Same attributes as when it was set: the browser ignores an expired __Host- cookie without Secure.
      cookie[name].set({ ...attributes, value: "", maxAge: 0 });
      return status(204);
    })
    // Every page asks this on startup, so a guest is an answer (user: null), not an error.
    // A wrapper and not a bare null: Elysia sends null as an empty body, which Eden reads as "".
    .get("/me", ({ cookie, set }) => {
      // It depends on who asks and changes with every log in or out: no cache may keep it.
      set.headers["cache-control"] = "no-store";
      const user = findSessionUser(db, cookie[name].value);
      return { user: user ? toPublic(user) : null };
    }, { response: { 200: SessionUserSchema } });
}
