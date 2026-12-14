import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { openDatabase, sessions, users } from "@42tris/db";
import { createApp } from "../src/app";

const paul = { email: "Paul@42.fr", username: "paul_42", password: "correct horse" };
const THIRTY_DAYS = 30 * 24 * 60 * 60;

afterEach(() => { spyOn(console, "error").mockRestore(); });

function setup(production = false) {
  const db = openDatabase(":memory:");
  const app = createApp({ db, production, scheduled: false, ...(production ? { assets: `${import.meta.dir}/fixtures/public` } : {}) });
  const request = (method: string, path: string, { body, cookie }: { body?: unknown; cookie?: string } = {}) =>
    app.handle(new Request(`http://localhost/api/auth${path}`, {
      method,
      headers: { ...(body !== undefined && { "content-type": "application/json" }), ...(cookie && { cookie }) },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }));
  const count = (table: typeof users | typeof sessions) => db.select().from(table).all().length;
  return { db, request, count };
}

// "session=<token>; Max-Age=…; Path=/; …" → "session=<token>", what the browser sends back.
const cookieOf = (response: Response) => response.headers.getSetCookie()[0]?.split(";")[0] ?? "";
const tokenOf = (cookie: string) => cookie.slice(cookie.indexOf("=") + 1);

describe("register", () => {
  test("creates the account, logs it in and never shows the password hash", async () => {
    const { db, request } = setup();
    const response = await request("POST", "/register", { body: paul });
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(["createdAt", "email", "id", "username"]);
    expect(body).toMatchObject({ email: "Paul@42.fr", username: "paul_42" });
    // HttpOnly: no JavaScript can read it. SameSite=Lax: other sites' forms do not send it. No Secure in development.
    expect(response.headers.getSetCookie()).toEqual([expect.stringMatching(new RegExp(`^session=[A-Za-z0-9_-]{43}; Max-Age=${THIRTY_DAYS}; Path=/; HttpOnly; SameSite=Lax$`))]);
    const stored = db.select().from(users).get()!;
    expect(stored.passwordHash).toStartWith("$argon2id$v=19$m=19456,t=2,p=1$");
    expect(stored.passwordHash).not.toContain(paul.password);
    const me = await request("GET", "/me", { cookie: cookieOf(response) });
    expect(await me.json()).toEqual(body);
  });

  test("refuses an email or a username already taken, whatever the case", async () => {
    const { request, count } = setup();
    await request("POST", "/register", { body: paul });
    for (const [body, error] of [
      [{ ...paul, email: "PAUL@42.FR", username: "other" }, "EMAIL_TAKEN"],
      [{ ...paul, email: "other@42.fr", username: "PAUL_42" }, "USERNAME_TAKEN"],
    ] as const) {
      const response = await request("POST", "/register", { body });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error });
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
});

describe("log in", () => {
  test("opens a new session with the right password, whatever the email case", async () => {
    const { request, count } = setup();
    const registered = cookieOf(await request("POST", "/register", { body: paul }));
    const response = await request("POST", "/login", { body: { email: "paul@42.FR", password: paul.password } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ username: "paul_42" });
    const cookie = cookieOf(response);
    expect(cookie).toStartWith("session=");
    expect(cookie).not.toBe(registered);
    expect(count(sessions)).toBe(2);
    expect((await request("GET", "/me", { cookie })).status).toBe(200);
  });

  test("gives the same answer for a wrong password and an unknown email", async () => {
    const { request } = setup();
    await request("POST", "/register", { body: paul });
    for (const body of [{ email: paul.email, password: "wrong password" }, { email: "nobody@42.fr", password: paul.password }]) {
      const response = await request("POST", "/login", { body });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "INVALID_CREDENTIALS" });
      expect(response.headers.getSetCookie()).toEqual([]);
    }
  });

  test("ends the session the browser already had", async () => {
    const { request, count } = setup();
    const before = cookieOf(await request("POST", "/register", { body: paul }));
    const login = await request("POST", "/login", { body: { email: paul.email, password: paul.password }, cookie: before });
    expect(login.status).toBe(200);
    expect(count(sessions)).toBe(1);
    expect((await request("GET", "/me", { cookie: before })).status).toBe(401);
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
    const { db, request, count } = setup();
    const cookie = cookieOf(await request("POST", "/register", { body: paul }));
    const strangers = [undefined, "session=abc", `session=${"A".repeat(43)}`, `session=${tokenOf(cookie)}x`];
    for (const other of strangers) {
      const response = await request("GET", "/me", { cookie: other });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "NOT_AUTHENTICATED" });
    }
    db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).run();
    expect((await request("GET", "/me", { cookie })).status).toBe(401);
    expect(count(sessions)).toBe(0);
  });
});

describe("log out", () => {
  test("deletes the session and expires the cookie", async () => {
    const { request, count } = setup();
    const cookie = cookieOf(await request("POST", "/register", { body: paul }));
    const response = await request("POST", "/logout", { cookie });
    expect(response.status).toBe(204);
    expect(response.headers.getSetCookie()).toEqual(["session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax"]);
    expect(count(sessions)).toBe(0);
    expect((await request("GET", "/me", { cookie })).status).toBe(401);
    // Without a session there is nothing to end, and the answer is the same.
    expect((await request("POST", "/logout")).status).toBe(204);
  });
});

describe("production", () => {
  test("names the cookie __Host-session and marks it Secure", async () => {
    const { request } = setup(true);
    const response = await request("POST", "/register", { body: paul });
    expect(response.headers.getSetCookie()).toEqual([expect.stringMatching(new RegExp(`^__Host-session=[A-Za-z0-9_-]{43}; Max-Age=${THIRTY_DAYS}; Path=/; HttpOnly; Secure; SameSite=Lax$`))]);
    expect((await request("GET", "/me", { cookie: cookieOf(response) })).status).toBe(200);
    const logout = await request("POST", "/logout", { cookie: cookieOf(response) });
    expect(logout.headers.getSetCookie()).toEqual(["__Host-session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax"]);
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
