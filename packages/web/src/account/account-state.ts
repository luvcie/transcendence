import type { LoginBody, PublicUser, RegisterBody } from "@42tris/protocol";
import type { AccountField, createClient } from "@42tris/protocol/client";

// The /api/auth routes, through Eden: createClient(location.origin).api.auth in the app.
export type AuthApi = ReturnType<typeof createClient>["api"]["auth"];

// Why a request failed, for the account dialog to explain. The server's codes, plus OFFLINE when it
// could not be reached and UNEXPECTED for anything our pages should never get (403, 500…).
export type AccountProblem =
  | { code: "INVALID_CREDENTIALS" | "EMAIL_TAKEN" | "USERNAME_TAKEN" | "SERVER_BUSY" | "OFFLINE" | "UNEXPECTED" }
  | { code: "TOO_MANY_ATTEMPTS"; retryAfter: number }
  | { code: "INVALID_BODY"; field?: AccountField };

interface Failure {
  error: { status: number; value: unknown };
  response?: Response;
}

// What the server refused, said in a 2xx answer so the browser logs no error: a wrong password,
// a taken email or username, too many attempts (with the seconds to wait).
type Refusal =
  | { error: "INVALID_CREDENTIALS" | "EMAIL_TAKEN" | "USERNAME_TAKEN" }
  | { error: "TOO_MANY_ATTEMPTS"; retryAfter: number };

const refusal = (answer: Refusal): AccountProblem =>
  answer.error === "TOO_MANY_ATTEMPTS" ? { code: answer.error, retryAfter: answer.retryAfter } : { code: answer.error };

const FIELDS: readonly string[] = ["email", "username", "password"];

// A request that failed: the server could not be reached, or answered with an HTTP error.
function problem({ error, response }: Failure): AccountProblem {
  // Eden turns a failed fetch (no network, server down) into a 503 of its own, without a response.
  // Our server's 503 SERVER_BUSY has one.
  if (!response) return { code: "OFFLINE" };
  const body = typeof error.value === "object" && error.value !== null ? error.value as { error?: unknown; field?: unknown } : {};
  switch (body.error) {
    case "SERVER_BUSY":
      return { code: body.error };
    case "INVALID_BODY": {
      // The server names the field as a path ("/password"). The form checks first, so this is rare.
      const field = typeof body.field === "string" ? body.field.slice(1) : "";
      return FIELDS.includes(field) ? { code: "INVALID_BODY", field: field as AccountField } : { code: "INVALID_BODY" };
    }
  }
  return { code: "UNEXPECTED" };
}

// Who is signed in, for every screen that shows it. The source of truth, like SkinState: Solid views subscribe.
// The session itself is the HttpOnly cookie, which the browser keeps and sends: this code never sees the token.
export class AccountState {
  private current: PublicUser | null = null;
  private readonly listeners = new Set<(user: PublicUser | null) => void>();
  // Bumped by every change, so an answer that was already on its way when the account changed is dropped.
  private version = 0;

  constructor(private readonly api: AuthApi) {}

  get user() { return this.current; }

  subscribe(listener: (user: PublicUser | null) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  // On startup: is the browser's cookie still a session? Only an answer changes anything (the user, or
  // null for a guest), so a failed request does not sign anyone out.
  async refresh(): Promise<void> {
    const seen = this.version;
    const result = await this.api.me.get();
    // Someone logged in or out while we waited: their answer is newer than this one.
    if (seen !== this.version) return;
    if (result.data) this.set(result.data.user);
  }

  async login(body: LoginBody): Promise<AccountProblem | null> {
    const result = await this.api.login.post(body);
    if (!result.data) return problem(result as Failure);
    if ("error" in result.data) return refusal(result.data);
    this.set(result.data.user);
    return null;
  }

  async register(body: RegisterBody): Promise<AccountProblem | null> {
    const result = await this.api.register.post(body);
    if (!result.data) return problem(result as Failure);
    if ("error" in result.data) return refusal(result.data);
    this.set(result.data.user);
    return null;
  }

  // Signed out only once the server has ended the session. If it could not be reached, the session is
  // still alive there, so the menu keeps saying so.
  async logout(): Promise<AccountProblem | null> {
    const result = await this.api.logout.post();
    if (result.error) return problem(result as Failure);
    this.set(null);
    return null;
  }

  private set(user: PublicUser | null) {
    this.version++;
    if (user === null && this.current === null) return;
    this.current = user;
    for (const listener of this.listeners) listener(user);
  }
}
