import { describe, expect, test } from "bun:test";
import { createClient } from "@42tris/protocol/client";
import { AccountState } from "./src/account/account-state";

const paul = { id: 1, email: "paul@42.fr", username: "paul", createdAt: 1_765_800_000_000 };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

// A server that answers each request with the next reply in the list, and remembers what it was asked.
function setup(...replies: (() => Response | Promise<Response>)[]) {
  const requests: { method: string; path: string; body: unknown }[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ method: init?.method ?? "GET", path: new URL(String(input)).pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const reply = replies.shift();
    if (!reply) throw new Error("unexpected request");
    return reply();
  }) as typeof fetch;
  const account = new AccountState(createClient("http://localhost:5173", fetcher).api.auth);
  const seen: unknown[] = [];
  account.subscribe(user => seen.push(user));
  return { account, requests, seen };
}
const offline = () => { throw new TypeError("Failed to fetch"); };

describe("refresh", () => {
  test("takes the user the cookie belongs to", async () => {
    const { account, requests, seen } = setup(() => json(200, { user: paul }));
    await account.refresh();
    expect(requests).toEqual([{ method: "GET", path: "/api/auth/me", body: undefined }]);
    expect(account.user).toEqual(paul);
    expect(seen).toEqual([paul]);
  });

  test("stays a guest when the cookie is no session, without waking the views", async () => {
    const { account, seen } = setup(() => json(200, { user: null }));
    await account.refresh();
    expect(account.user).toBeNull();
    expect(seen).toEqual([]);
  });

  test("does not sign anyone out when the server cannot answer", async () => {
    const { account } = setup(() => json(200, { user: paul }), offline, () => json(500, { error: "INTERNAL_ERROR" }));
    await account.refresh();
    await account.refresh();
    await account.refresh();
    expect(account.user).toEqual(paul);
  });

  test("drops an answer that was overtaken by a log in", async () => {
    let answerMe!: (response: Response) => void;
    const { account } = setup(() => new Promise<Response>(resolve => { answerMe = resolve; }), () => json(200, { user: paul }));
    const refreshing = account.refresh();
    expect(await account.login({ email: paul.email, password: "correct horse" })).toBeNull();
    // "A guest" was the answer before logging in: it must not undo the new session.
    answerMe(json(200, { user: null }));
    await refreshing;
    expect(account.user).toEqual(paul);
  });
});

describe("log in and sign up", () => {
  test("a log in sends the body and signs the user in", async () => {
    const { account, requests, seen } = setup(() => json(200, { user: paul }));
    expect(await account.login({ email: paul.email, password: "correct horse" })).toBeNull();
    expect(requests).toEqual([{ method: "POST", path: "/api/auth/login", body: { email: paul.email, password: "correct horse" } }]);
    expect(seen).toEqual([paul]);
  });

  test("a sign-up sends the body and signs the new user in", async () => {
    const { account, requests } = setup(() => json(201, { user: paul }));
    expect(await account.register({ email: paul.email, username: "paul", password: "correct horse" })).toBeNull();
    expect(requests[0]).toEqual({ method: "POST", path: "/api/auth/register", body: { email: paul.email, username: "paul", password: "correct horse" } });
    expect(account.user).toEqual(paul);
  });

  test("turns each refusal and failure into a problem the dialog can explain, and keeps the user a guest", async () => {
    const { account, seen } = setup(
      // Refusals come as answers (200), so the browser logs no error; real failures as HTTP errors.
      () => json(200, { error: "INVALID_CREDENTIALS" }),
      () => json(200, { error: "TOO_MANY_ATTEMPTS", retryAfter: 840 }),
      () => json(503, { error: "SERVER_BUSY" }, { "retry-after": "1" }),
      offline,
      () => json(422, { error: "INVALID_BODY", field: "/password" }),
      () => json(403, { error: "ORIGIN_REJECTED" }),
      () => new Response("Bad Gateway", { status: 502 }),
    );
    const body = { email: paul.email, password: "x" };
    const problems = [];
    for (let i = 0; i < 7; i++) problems.push(await account.login(body));
    expect(problems).toEqual([
      { code: "INVALID_CREDENTIALS" },
      { code: "TOO_MANY_ATTEMPTS", retryAfter: 840 },
      { code: "SERVER_BUSY" },
      { code: "OFFLINE" },
      { code: "INVALID_BODY", field: "password" },
      { code: "UNEXPECTED" },
      { code: "UNEXPECTED" },
    ]);
    expect(account.user).toBeNull();
    expect(seen).toEqual([]);
  });

  test("a taken email or username comes back as such", async () => {
    const { account } = setup(() => json(200, { error: "EMAIL_TAKEN" }), () => json(200, { error: "USERNAME_TAKEN" }));
    const body = { email: paul.email, username: "paul", password: "correct horse" };
    expect(await account.register(body)).toEqual({ code: "EMAIL_TAKEN" });
    expect(await account.register(body)).toEqual({ code: "USERNAME_TAKEN" });
  });

});

describe("log out", () => {
  test("signs out once the server has ended the session", async () => {
    const { account, requests, seen } = setup(() => json(200, { user: paul }), () => new Response(null, { status: 204 }));
    await account.refresh();
    expect(await account.logout()).toBeNull();
    expect(requests[1]).toEqual({ method: "POST", path: "/api/auth/logout", body: undefined });
    expect(account.user).toBeNull();
    expect(seen).toEqual([paul, null]);
  });

  test("keeps the user signed in when the server could not be reached", async () => {
    const { account } = setup(() => json(200, { user: paul }), offline);
    await account.refresh();
    expect(await account.logout()).toEqual({ code: "OFFLINE" });
    expect(account.user).toEqual(paul);
  });
});

test("a view that unsubscribes hears nothing more", async () => {
  const { account } = setup(() => json(200, { user: paul }));
  const heard: unknown[] = [];
  const unsubscribe = account.subscribe(user => heard.push(user));
  unsubscribe();
  await account.refresh();
  expect(heard).toEqual([]);
});
