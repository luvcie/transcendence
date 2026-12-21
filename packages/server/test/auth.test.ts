import { afterEach, describe, expect, jest, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { openDatabase, sessions, users } from "@42tris/db";
import { createApp } from "../src/app";
import { HashGate, ServerBusyError } from "../src/auth/gate";
import { LoginLimiter } from "../src/auth/limiter";
import { deleteExpiredSessions, sweepExpiredSessions } from "../src/auth/sessions";

const paul = { email: "Paul@42.fr", username: "paul_42", password: "correct horse" };
const THIRTY_DAYS = 30 * 24 * 60 * 60;

afterEach(() => { spyOn(console, "error").mockRestore(); });

function setup(production = false) {
  const db = openDatabase(":memory:");
  const app = createApp({ db, production, scheduled: false, ...(production ? { assets: `${import.meta.dir}/fixtures/public` } : {}) });
  // By default the request comes from the server's own page, as a browser on our site sends it. null: no Origin at all.
  const request = (method: string, path: string, { body, cookie, origin = "http://localhost" }: { body?: unknown; cookie?: string; origin?: string | null } = {}) =>
    app.handle(new Request(`http://localhost/api/auth${path}`, {
      method,
      headers: { ...(body !== undefined && { "content-type": "application/json" }), ...(cookie && { cookie }), ...(origin !== null && { origin }) },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }));
  const count = (table: typeof users | typeof sessions) => db.select().from(table).all().length;
  // Who /me says the cookie belongs to: the public user, or null for a guest. Always a 200, never kept by a cache.
  const me = async (cookie?: string, origin?: string) => {
    const response = await request("GET", "/me", { cookie, origin });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    return (await response.json()).user;
  };
  return { db, request, count, me };
}

// "session=<token>; Max-Age=…; Path=/; …" → "session=<token>", what the browser sends back.
const cookieOf = (response: Response) => response.headers.getSetCookie()[0]?.split(";")[0] ?? "";
const tokenOf = (cookie: string) => cookie.slice(cookie.indexOf("=") + 1);
// The body of an answer our pages expect, checking its status first: { user } when it worked, { error } when
// it was refused. Both are 2xx, so the browser logs no error, and only the body tells them apart.
const answer = async (response: Response, status = 200) => {
  expect(response.status).toBe(status);
  return response.json();
};

describe("register", () => {
  test("creates the account, logs it in and never shows the password hash", async () => {
    const { db, request, me } = setup();
    const response = await request("POST", "/register", { body: paul });
    const { user, ...rest } = await answer(response, 201);
    expect(rest).toEqual({});
    expect(Object.keys(user).sort()).toEqual(["createdAt", "email", "id", "username"]);
    expect(user).toMatchObject({ email: "Paul@42.fr", username: "paul_42" });
    // HttpOnly: no JavaScript can read it. SameSite=Lax: other sites' forms do not send it. No Secure in development.
    expect(response.headers.getSetCookie()).toEqual([expect.stringMatching(new RegExp(`^session=[A-Za-z0-9_-]{43}; Max-Age=${THIRTY_DAYS}; Path=/; HttpOnly; SameSite=Lax$`))]);
    const stored = db.select().from(users).get()!;
    expect(stored.passwordHash).toStartWith("$argon2id$v=19$m=19456,t=2,p=1$");
    expect(stored.passwordHash).not.toContain(paul.password);
    expect(await me(cookieOf(response))).toEqual(user);
  });

  test("refuses an email or a username already taken, whatever the case, as an answer", async () => {
    const { request, count } = setup();
    await request("POST", "/register", { body: paul });
    for (const [body, error] of [
      [{ ...paul, email: "PAUL@42.FR", username: "other" }, "EMAIL_TAKEN"],
      [{ ...paul, email: "other@42.fr", username: "PAUL_42" }, "USERNAME_TAKEN"],
    ] as const) {
      const response = await request("POST", "/register", { body });
      expect(await answer(response)).toEqual({ error });
      expect(response.headers.getSetCookie()).toEqual([]);
    }
    expect(count(users)).toBe(1);
  });

  test("rejects invalid bodies without storing or echoing anything", async () => {
    const { request, count } = setup();
    for (const [body, field] of [
      [{ ...paul, email: "' OR 1=1 --" }, "/email"],
      [{ ...paul, username: "<script>" }, "/username"],
      [{ ...paul, username: "josé" }, "/username"],
      [{ ...paul, password: "short" }, "/password"],
      [{ ...paul, admin: true }, "/admin"],
    ] as const) {
      const response = await request("POST", "/register", { body });
      expect(response.status).toBe(422);
      // Only the code and the field: Elysia's default details would send the password back.
      expect(await response.json()).toEqual({ error: "INVALID_BODY", field });
    }
    const broken = await request("POST", "/register", { body: "{oops" });
    expect(broken.status).toBe(400);
    expect(await broken.json()).toEqual({ error: "INVALID_BODY" });
    expect(count(users)).toBe(0);
  });

  test("if saving the session fails, no account is left behind", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    const { db, request, count } = setup();
    // Every new session fails, as it would with a full disk.
    db.$client.run("CREATE TRIGGER no_sessions BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'no room'); END");
    const failed = await request("POST", "/register", { body: paul });
    expect(failed.status).toBe(500);
    expect(failed.headers.getSetCookie()).toEqual([]);
    expect(count(users)).toBe(0);
    expect(errors).toHaveBeenCalledTimes(1);
    // Once the problem is gone, the same sign-up works: the failed one did not keep the email.
    db.$client.run("DROP TRIGGER no_sessions");
    expect((await request("POST", "/register", { body: paul })).status).toBe(201);
  });

  test("ends the session the browser already had", async () => {
    const { request, count, me } = setup();
    const before = cookieOf(await request("POST", "/register", { body: paul }));
    const response = await request("POST", "/register", { body: { email: "ana@42.fr", username: "ana", password: paul.password }, cookie: before });
    expect(response.status).toBe(201);
    expect(count(sessions)).toBe(1);
    expect(await me(before)).toBeNull();
    expect(await me(cookieOf(response))).toMatchObject({ username: "ana" });
  });

  test("a refused sign-up keeps the session the browser already had", async () => {
    const { request, count, me } = setup();
    const before = cookieOf(await request("POST", "/register", { body: paul }));
    const taken = await request("POST", "/register", { body: { ...paul, username: "other" }, cookie: before });
    expect(await answer(taken)).toEqual({ error: "EMAIL_TAKEN" });
    expect(count(sessions)).toBe(1);
    expect(await me(before)).toMatchObject({ username: "paul_42" });
  });
});

describe("log in", () => {
  test("opens a new session with the right password, whatever the email case", async () => {
    const { request, count, me } = setup();
    const registered = cookieOf(await request("POST", "/register", { body: paul }));
    const response = await request("POST", "/login", { body: { email: "paul@42.FR", password: paul.password } });
    expect(await answer(response)).toEqual({ user: expect.objectContaining({ username: "paul_42" }) });
    const cookie = cookieOf(response);
    expect(cookie).toStartWith("session=");
    expect(cookie).not.toBe(registered);
    expect(count(sessions)).toBe(2);
    expect(await me(cookie)).toMatchObject({ username: "paul_42" });
  });

  test("gives the same answer for a wrong password and an unknown email, and no error status", async () => {
    const { request } = setup();
    await request("POST", "/register", { body: paul });
    for (const body of [{ email: paul.email, password: "wrong password" }, { email: "nobody@42.fr", password: paul.password }]) {
      const response = await request("POST", "/login", { body });
      expect(await answer(response)).toEqual({ error: "INVALID_CREDENTIALS" });
      expect(response.headers.getSetCookie()).toEqual([]);
    }
  });

  test("ends the session the browser already had", async () => {
    const { request, count, me } = setup();
    const before = cookieOf(await request("POST", "/register", { body: paul }));
    const login = await request("POST", "/login", { body: { email: paul.email, password: paul.password }, cookie: before });
    expect((await answer(login)).user).toMatchObject({ username: "paul_42" });
    expect(count(sessions)).toBe(1);
    expect(await me(before)).toBeNull();
  });
});

describe("sessions", () => {
  test("the database keeps only the SHA-256 of the token", async () => {
    const { db, request } = setup();
    const token = tokenOf(cookieOf(await request("POST", "/register", { body: paul })));
    const row = db.select().from(sessions).get()!;
    expect(row.id).toBe(createHash("sha256").update(token).digest("hex"));
    expect(row.id).not.toContain(token);
    expect(row.expiresAt.getTime()).toBeWithin(Date.now() + THIRTY_DAYS * 1000 - 5000, Date.now() + THIRTY_DAYS * 1000 + 1);
  });

  test("/me needs a known, unexpired session", async () => {
    const { db, request, count, me } = setup();
    const cookie = cookieOf(await request("POST", "/register", { body: paul }));
    const strangers = [undefined, "session=abc", `session=${"A".repeat(43)}`, `session=${tokenOf(cookie)}x`];
    expect(await me(cookie)).toMatchObject({ username: "paul_42" });
    for (const other of strangers) expect(await me(other)).toBeNull();
    db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).run();
    expect(await me(cookie)).toBeNull();
    expect(count(sessions)).toBe(0);
  });
});

describe("expired sessions cleanup", () => {
  const HOUR = 60 * 60 * 1000;
  // Fake timers: an hour passes in an instant, and Date.now() moves with it.
  afterEach(() => { jest.useRealTimers(); });

  // One account with sessions expiring at the given times, written straight into the database.
  function withSessions(...expiries: number[]) {
    const db = openDatabase(":memory:");
    const { id } = db.insert(users).values({ email: paul.email, username: paul.username }).returning().get();
    const add = (...times: number[]) => {
      for (const time of times) db.insert(sessions).values({ id: `session-${time}`, userId: id, expiresAt: new Date(time) }).run();
    };
    add(...expiries);
    // The expiry times of the sessions still there, oldest first.
    const left = () => db.select().from(sessions).all().map(row => row.expiresAt.getTime()).sort((a, b) => a - b);
    return { db, add, left };
  }

  test("deletes only the sessions whose expiry has passed, expiring now included as for /me", () => {
    const now = Date.now();
    const { db, left } = withSessions(now - 1, now, now + 1);
    deleteExpiredSessions(db, now);
    expect(left()).toEqual([now + 1]);
  });

  test("sweeps at once, then every hour, until it is stopped", () => {
    jest.useFakeTimers();
    const now = Date.now();
    const { db, add, left } = withSessions(now - 1, now + HOUR / 2);
    const stop = sweepExpiredSessions(db);
    // At once: what expired while the server was off.
    expect(left()).toEqual([now + HOUR / 2]);
    // Expired after half an hour, but nothing looks before the next sweep, an hour after the first.
    jest.advanceTimersByTime(HOUR - 1);
    expect(left()).toEqual([now + HOUR / 2]);
    jest.advanceTimersByTime(1);
    expect(left()).toEqual([]);
    // Stopped: no timer left, and an expired session stays.
    stop();
    expect(jest.getTimerCount()).toBe(0);
    add(Date.now());
    jest.advanceTimersByTime(2 * HOUR);
    expect(left()).toHaveLength(1);
  });

  test("a failed sweep is logged, never thrown: thrown from a timer, it would stop the server", () => {
    jest.useFakeTimers();
    const logged = spyOn(console, "error").mockImplementation(() => {});
    const { db } = withSessions();
    db.$client.close();
    // The first sweep, at once, fails, and so does the next one an hour later.
    const stop = sweepExpiredSessions(db);
    jest.advanceTimersByTime(HOUR);
    stop();
    expect(logged).toHaveBeenCalledTimes(2);
    expect(logged.mock.calls.map(call => call[0])).toEqual(["Session cleanup failed:", "Session cleanup failed:"]);
  });

  test("the server sweeps from listen until stop", async () => {
    jest.useFakeTimers();
    const { db, add, left } = withSessions(Date.now() - 1);
    const app = createApp({ db, scheduled: false }).listen({ port: 0, hostname: "127.0.0.1" });
    const afterListen = left();
    await app.stop();
    expect(afterListen).toEqual([]);
    add(Date.now());
    jest.advanceTimersByTime(HOUR);
    expect(left()).toHaveLength(1);
  });
});

describe("log out", () => {
  test("deletes the session and expires the cookie", async () => {
    const { request, count, me } = setup();
    const cookie = cookieOf(await request("POST", "/register", { body: paul }));
    const response = await request("POST", "/logout", { cookie });
    expect(response.status).toBe(204);
    expect(response.headers.getSetCookie()).toEqual(["session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax"]);
    expect(count(sessions)).toBe(0);
    expect(await me(cookie)).toBeNull();
    // Without a session there is nothing to end, and the answer is the same.
    expect((await request("POST", "/logout")).status).toBe(204);
  });
});

describe("production", () => {
  test("names the cookie __Host-session and marks it Secure", async () => {
    const { request, me } = setup(true);
    const response = await request("POST", "/register", { body: paul });
    expect(response.headers.getSetCookie()).toEqual([expect.stringMatching(new RegExp(`^__Host-session=[A-Za-z0-9_-]{43}; Max-Age=${THIRTY_DAYS}; Path=/; HttpOnly; Secure; SameSite=Lax$`))]);
    expect(await me(cookieOf(response))).toMatchObject({ username: "paul_42" });
    const logout = await request("POST", "/logout", { cookie: cookieOf(response) });
    expect(logout.headers.getSetCookie()).toEqual(["__Host-session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax"]);
  });
});

describe("cross-site requests", () => {
  const evil = "https://evil.example";

  test("a POST from another site, or with no Origin, is refused, even with a valid session cookie", async () => {
    const { request, count, me } = setup();
    const cookie = cookieOf(await request("POST", "/register", { body: paul }));
    // "null" is what a sandboxed page or a no-referrer form sends; no header at all is not a page of ours either.
    for (const origin of [evil, "null", null]) {
      for (const [path, body] of [["/register", { ...paul, email: "other@42.fr", username: "other" }], ["/login", { email: paul.email, password: paul.password }], ["/logout", undefined]] as const) {
        const response = await request("POST", path, { body, cookie, origin });
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({ error: "ORIGIN_REJECTED" });
        expect(response.headers.getSetCookie()).toEqual([]);
      }
    }
    // Nothing happened: no new account, and the forged logout did not end the session.
    expect(count(users)).toBe(1);
    expect(count(sessions)).toBe(1);
    expect(await me(cookie)).toMatchObject({ username: "paul_42" });
  });

  test("lets in our own pages, and reading is not checked", async () => {
    const { request, me } = setup();
    // The Vite page in development (the default list), and the server's own origin.
    const vite = await request("POST", "/register", { body: paul, origin: "http://localhost:5173" });
    expect(vite.status).toBe(201);
    const self = await request("POST", "/login", { body: { email: paul.email, password: paul.password }, origin: "http://localhost" });
    expect((await answer(self)).user).toMatchObject({ username: "paul_42" });
    // A GET changes nothing; another site cannot read the answer anyway (no CORS headers).
    expect(await me(cookieOf(self), evil)).toMatchObject({ username: "paul_42" });
  });
});

describe("failed logins", () => {
  const wrong = { email: paul.email, password: "wrong password" };

  test("after 5 in a row, the email waits, even with the right password", async () => {
    const { request } = setup();
    await request("POST", "/register", { body: paul });
    await request("POST", "/register", { body: { email: "ana@42.fr", username: "ana", password: paul.password } });
    // Any case of the email counts for the same account.
    for (const email of [paul.email, "PAUL@42.FR", "paul@42.fr", paul.email, paul.email]) {
      expect((await answer(await request("POST", "/login", { body: { ...wrong, email } }))).error).toBe("INVALID_CREDENTIALS");
    }
    // A blocked attempt costs the server nothing: argon2 does not even run.
    const verify = spyOn(Bun.password, "verify");
    const blocked = await request("POST", "/login", { body: { email: paul.email, password: paul.password } });
    expect(verify).not.toHaveBeenCalled();
    verify.mockRestore();
    const { retryAfter, ...rest } = await answer(blocked);
    expect(rest).toEqual({ error: "TOO_MANY_ATTEMPTS" });
    // The seconds to wait are in the body: a Retry-After header means nothing on a 200.
    expect(retryAfter).toBeWithin(899, 901);
    expect(blocked.headers.get("retry-after")).toBeNull();
    expect(blocked.headers.getSetCookie()).toEqual([]);
    // Other accounts are not affected.
    expect((await answer(await request("POST", "/login", { body: { email: "ana@42.fr", password: paul.password } }))).user).toMatchObject({ username: "ana" });
  });

  test("unknown emails are limited too, so TOO_MANY_ATTEMPTS reveals nothing", async () => {
    const { request } = setup();
    const errors = [];
    for (let i = 0; i < 6; i++) errors.push((await answer(await request("POST", "/login", { body: { email: "nobody@42.fr", password: "guess" } }))).error);
    expect(errors).toEqual([...Array(5).fill("INVALID_CREDENTIALS"), "TOO_MANY_ATTEMPTS"]);
  });

  test("a successful login clears the count", async () => {
    const { request } = setup();
    await request("POST", "/register", { body: paul });
    for (let i = 0; i < 4; i++) await request("POST", "/login", { body: wrong });
    expect((await answer(await request("POST", "/login", { body: { email: paul.email, password: paul.password } }))).user).toBeDefined();
    for (let i = 0; i < 4; i++) expect((await answer(await request("POST", "/login", { body: wrong }))).error).toBe("INVALID_CREDENTIALS");
  });

  test("parallel guesses cannot slip past the limit", async () => {
    const { request } = setup();
    await request("POST", "/register", { body: paul });
    const responses = await Promise.all(Array.from({ length: 20 }, () => request("POST", "/login", { body: wrong })));
    const errors = await Promise.all(responses.map(async response => (await answer(response)).error));
    expect(errors.filter(error => error === "INVALID_CREDENTIALS")).toHaveLength(5);
    expect(errors.filter(error => error === "TOO_MANY_ATTEMPTS")).toHaveLength(15);
  });

  test("a login refused for lack of room (503) does not use up an attempt", async () => {
    const { request } = setup();
    await request("POST", "/register", { body: paul });
    // 34 logins on other emails take the 2 slots and the 32 places in the queue: Paul's 5 guesses find no room.
    const others = Array.from({ length: 34 }, (_, i) => request("POST", "/login", { body: { email: `nobody${i}@42.fr`, password: "guess" } }));
    const guesses = await Promise.all(Array.from({ length: 5 }, () => request("POST", "/login", { body: wrong })));
    expect(guesses.map(response => response.status)).toEqual([503, 503, 503, 503, 503]);
    await Promise.all(others);
    expect((await answer(await request("POST", "/login", { body: { email: paul.email, password: paul.password } }))).user).toMatchObject({ username: "paul_42" });
  });
});

describe("password hashes", () => {
  test("past 2 running and 32 waiting, sign-ups get a quick 503", async () => {
    const { request, count } = setup();
    const responses = await Promise.all(Array.from({ length: 50 }, (_, i) =>
      request("POST", "/register", { body: { email: `user${i}@42.fr`, username: `user${i}`, password: paul.password } })));
    const busy = responses.filter(response => response.status === 503);
    expect(responses.filter(response => response.status === 201)).toHaveLength(34);
    expect(busy).toHaveLength(16);
    for (const response of busy) {
      expect(await response.json()).toEqual({ error: "SERVER_BUSY" });
      expect(response.headers.get("retry-after")).toBe("1");
      expect(response.headers.getSetCookie()).toEqual([]);
    }
    expect(count(users)).toBe(34);
  });

  // Work that the test finishes by hand: started lists the jobs that got a slot, finish[i]() ends job i.
  function jobs(gate: HashGate) {
    const started: number[] = [];
    const finish: (() => void)[] = [];
    const job = (i: number, fail = false) => gate.run(() => {
      started.push(i);
      const { promise, resolve, reject } = Promise.withResolvers<number>();
      finish[i] = () => fail ? reject(new Error("hash failed")) : resolve(i);
      return promise;
    });
    return { started, finish, job };
  }

  test("the gate runs 2 at a time, the rest in order of arrival, and refuses when the queue is full", async () => {
    const { started, finish, job } = jobs(new HashGate(2, 3));
    const results = [0, 1, 2, 3, 4].map(i => job(i));
    // Refused at once. Not awaited: if the gate were broken, job 5 would never end and the test would hang.
    let refused: unknown;
    job(5).catch(error => { refused = error; });
    await Bun.sleep(0);
    expect(refused).toBeInstanceOf(ServerBusyError);
    expect(started).toEqual([0, 1]);
    // Whichever job ends, the next to start is the one that has waited longest.
    for (const [done, next] of [[1, 2], [0, 3], [3, 4]] as const) {
      finish[done]!();
      await Bun.sleep(0);
      expect(started.at(-1)).toBe(next);
    }
    for (const i of [2, 4]) finish[i]!();
    expect(await Promise.all(results)).toEqual([0, 1, 2, 3, 4]);
  });

  test("a hash that fails still frees its slot", async () => {
    const { started, finish, job } = jobs(new HashGate(1, 1));
    const failing = job(0, true);
    const waiting = job(1);
    finish[0]!();
    await expect(failing).rejects.toThrow("hash failed");
    await Bun.sleep(0);
    expect(started).toEqual([0, 1]);
    finish[1]!();
    expect(await waiting).toBe(1);
    // Nothing running and nobody waiting: the next job starts at once.
    void job(2);
    expect(started).toEqual([0, 1, 2]);
    finish[2]!();
  });
});

describe("login limiter", () => {
  test("lets the email try again 15 minutes after its first attempt", () => {
    let now = 0;
    const limiter = new LoginLimiter(() => now);
    for (let i = 0; i < 5; i++) expect(limiter.take("paul@42.fr")).toBe(0);
    now = 60_000;
    expect(limiter.take("paul@42.fr")).toBe(14 * 60_000);
    now = 15 * 60_000 - 1;
    expect(limiter.take("Paul@42.FR")).toBe(1);
    now = 15 * 60_000;
    expect(limiter.take("paul@42.fr")).toBe(0);
  });

  test("does not grow past 10 000 emails", () => {
    let now = 0;
    const limiter = new LoginLimiter(() => now);
    for (let i = 0; i < 10_000; i++) limiter.take(`user${i}@42.fr`);
    expect(limiter.size).toBe(10_000);
    // Still within their window, all with one attempt: the oldest is forgotten to make room.
    limiter.take("one-more@42.fr");
    expect(limiter.size).toBe(10_000);
    // user0 was the one: it starts again from zero, with 5 tries before it waits.
    for (let i = 0; i < 5; i++) expect(limiter.take("user0@42.fr")).toBe(0);
    expect(limiter.take("user0@42.fr")).toBeGreaterThan(0);
    // Once their window is over, they are all cleared at once.
    now = 15 * 60_000;
    limiter.take("later@42.fr");
    expect(limiter.size).toBe(1);
  });

  test("made-up emails cannot push out an email someone is guessing at", () => {
    const limiter = new LoginLimiter(() => 0);
    // The two oldest entries: Paul's email is locked, Ana's has 4 failures.
    for (let i = 0; i < 5; i++) limiter.take("paul@42.fr");
    for (let i = 0; i < 4; i++) limiter.take("ana@42.fr");
    // Made-up emails with one attempt each fill the map, and keep coming after that.
    for (let i = 0; i < 10_100; i++) limiter.take(`fake${i}@42.fr`);
    expect(limiter.size).toBe(10_000);
    expect(limiter.take("paul@42.fr")).toBe(15 * 60_000);
    // Ana kept her count too: one more try, then she waits.
    expect(limiter.take("ana@42.fr")).toBe(0);
    expect(limiter.take("ana@42.fr")).toBe(15 * 60_000);
  });
});

test("an internal failure answers a bare 500 and logs no secret", async () => {
  const errors = spyOn(console, "error").mockImplementation(() => {});
  const { db, request } = setup();
  db.$client.close();
  const response = await request("POST", "/register", { body: paul });
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "INTERNAL_ERROR" });
  expect(errors).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(errors.mock.calls)).not.toContain(paul.password);
  expect(JSON.stringify(errors.mock.calls)).not.toContain("argon2");
});
