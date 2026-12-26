import { expect, test as base, type Page } from "@playwright/test";

const paul = { id: 1, email: "paul@42.fr", username: "paul", createdAt: 1_765_800_000_000 };
// until: the reply waits for it, so a test can look at the page while its request is out.
type Reply = { status: number; body?: unknown; headers?: Record<string, string>; until?: Promise<void> } | "offline";

// Every test fails on a page error or a console error, as the subject requires of the real site. The browser
// itself logs one line for each HTTP error answer and each failed request, so a 4xx from /api/auth fails too:
// what the pages expect comes back as 2xx. The only lines let through are the real failures a test writes in
// its replies, a busy server (503) or no network: serveAuth notes each one as it serves it, and each note
// lets one matching line through, for that request's URL.
type ChosenFailure = { url: string; line: RegExp };
const chosenFailures = new WeakMap<Page, ChosenFailure[]>();
const BUSY_LINE = /^Failed to load resource: the server responded with a status of 503\b/;
const OFFLINE_LINE = /^Failed to load resource: net::ERR_INTERNET_DISCONNECTED$/;
const test = base.extend<{ consoleProblems: string[] }>({
  consoleProblems: [async ({ page }, use) => {
    const problems: string[] = [];
    const chosen: ChosenFailure[] = [];
    chosenFailures.set(page, chosen);
    page.on("pageerror", error => problems.push(error.message));
    page.on("console", message => {
      if (message.type() !== "error" && message.type() !== "warning") return;
      const failure = chosen.findIndex(({ url, line }) => url === message.location().url && line.test(message.text()));
      if (failure >= 0) chosen.splice(failure, 1);
      else problems.push(message.text());
    });
    await use(problems);
    expect(problems).toEqual([]);
  }, { auto: true }],
});

// The API does not run during browser tests: each test answers /api/auth with its own replies, in order,
// and checks what the page sent. /me answers a guest unless the test says otherwise.
async function serveAuth(page: Page, replies: Partial<Record<"me" | "login" | "register" | "logout", Reply[]>> = {}) {
  const requests: { method: string; path: string; body: unknown }[] = [];
  await page.route("**/api/auth/*", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice("/api/auth/".length);
    requests.push({ method: request.method(), path, body: request.postData() ? request.postDataJSON() : undefined });
    const queue = replies[path as keyof typeof replies];
    const fromTest = queue?.length ? queue.shift() : undefined;
    const reply = fromTest ?? (path === "me" ? { status: 200, body: { user: null } } : undefined);
    if (!reply) return route.fulfill({ status: 599, body: `unexpected request to ${path}` });
    // Only a failure the test wrote is noted: a default reply that breaks must still fail the test.
    const line = fromTest === "offline" ? OFFLINE_LINE : fromTest?.status === 503 ? BUSY_LINE : undefined;
    if (line) chosenFailures.get(page)?.push({ url: request.url(), line });
    if (reply === "offline") return route.abort("internetdisconnected");
    await reply.until;
    return route.fulfill({ status: reply.status, json: reply.body, headers: reply.headers });
  });
  return requests;
}

const menuButton = (page: Page) => page.locator("#guest-menu > summary");
const dialog = (page: Page) => page.locator("#account-dialog");

async function openSignIn(page: Page) {
  await menuButton(page).click();
  await page.getByRole("group", { name: "Account", exact: true }).getByRole("button", { name: "Sign in" }).click();
  await expect(dialog(page)).toBeVisible();
}

test("a guest opens Sign in from the account menu, and Escape brings the focus back", async ({ page }) => {
  const requests = await serveAuth(page);
  await page.goto("/");
  await expect.poll(() => requests.length).toBe(1);
  await expect(menuButton(page)).toHaveText("Guest");
  await menuButton(page).click();
  await expect(page.getByRole("group", { name: "Account", exact: true }).getByRole("button")).toHaveText(["Sign in"]);

  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("dialog", { name: "Sign in" })).toBeVisible();
  const email = dialog(page).getByLabel("Email");
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute("autocomplete", "username");
  await expect(dialog(page).getByLabel("Password")).toHaveAttribute("autocomplete", "current-password");

  await email.fill("paul@42.fr");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(menuButton(page)).toBeFocused();
  await openSignIn(page);
  await expect(email).toHaveValue("");
  expect(requests.map(request => request.path)).toEqual(["me"]);
});

test("each broken rule shows next to its field, before any request", async ({ page }) => {
  const requests = await serveAuth(page);
  await page.goto("/");
  await openSignIn(page);
  const email = dialog(page).getByLabel("Email");
  const password = dialog(page).getByLabel("Password");

  await email.fill("not-an-email");
  await page.keyboard.press("Enter");
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toHaveAccessibleDescription("Enter a valid email address.");
  await expect(password).toHaveAccessibleDescription("Enter your password.");
  await expect(email).toBeFocused();
  await email.fill("paul@42.fr");
  await expect(email).not.toHaveAttribute("aria-invalid");

  await dialog(page).getByRole("button", { name: "Create an account" }).click();
  await expect(page.getByRole("dialog", { name: "Create account" })).toBeVisible();
  const username = dialog(page).getByLabel("Username");
  await expect(username).toHaveAccessibleDescription("3 to 20 characters: letters A-Z, digits, _ or -.");
  await expect(password).toHaveAttribute("autocomplete", "new-password");
  await username.fill("no spaces!");
  await password.fill("short");
  await dialog(page).getByRole("button", { name: "Create account" }).click();
  await expect(username).toHaveAccessibleDescription("Use 3 to 20 characters: letters A-Z, digits, _ or -.");
  await expect(password).toHaveAccessibleDescription("Use 8 to 128 characters.");
  await expect(username).toBeFocused();
  expect(requests.map(request => request.path)).toEqual(["me"]);
});

test("signing up shows the new account, and logging out returns to Guest", async ({ page }) => {
  const requests = await serveAuth(page, { register: [{ status: 201, body: { user: paul } }], logout: [{ status: 204 }] });
  await page.goto("/");
  await openSignIn(page);
  await dialog(page).getByRole("button", { name: "Create an account" }).click();
  await dialog(page).getByLabel("Email").fill(" paul@42.fr ");
  await dialog(page).getByLabel("Username").fill("paul");
  await dialog(page).getByLabel("Password").fill("correct horse battery");
  await page.keyboard.press("Enter");

  await expect(dialog(page)).toBeHidden();
  await expect(menuButton(page)).toHaveText("paul");
  await expect(menuButton(page)).toBeFocused();
  expect(requests[1]).toEqual({ method: "POST", path: "register",
    body: { email: "paul@42.fr", username: "paul", password: "correct horse battery" } });

  await menuButton(page).click();
  const panel = page.getByRole("group", { name: "Account", exact: true });
  await expect(panel.getByRole("button")).toHaveText(["Profile", "Log out"]);
  await expect(panel.getByRole("button", { name: "Profile" })).toBeDisabled();
  await expect(panel.getByRole("button", { name: "Profile" })).toHaveAccessibleDescription("Planned");
  await panel.getByRole("button", { name: "Log out" }).click();
  await expect(menuButton(page)).toHaveText("Guest");
  await expect(menuButton(page)).toBeFocused();
  expect(requests[2]).toEqual({ method: "POST", path: "logout", body: undefined });
});

test("the server's answers become messages the player can act on", async ({ page }) => {
  await serveAuth(page, {
    login: [
      { status: 200, body: { error: "INVALID_CREDENTIALS" } },
      { status: 200, body: { error: "TOO_MANY_ATTEMPTS", retryAfter: 840 } },
      "offline",
      { status: 503, body: { error: "SERVER_BUSY" }, headers: { "retry-after": "1" } },
    ],
    register: [{ status: 200, body: { error: "EMAIL_TAKEN" } }],
  });
  await page.goto("/");
  await openSignIn(page);
  await dialog(page).getByLabel("Email").fill("paul@42.fr");
  await dialog(page).getByLabel("Password").fill("wrong password");
  const submit = dialog(page).getByRole("button", { name: "Sign in", exact: true });
  for (const message of [
    "Wrong email or password.",
    "Too many attempts. Try again in 14 minutes.",
    "Can't reach the server. Check your connection and try again.",
    "The server is busy. Try again in a moment.",
  ]) {
    await submit.click();
    await expect(dialog(page).getByRole("alert")).toHaveText(message);
  }
  await expect(menuButton(page)).toHaveText("Guest");

  await dialog(page).getByRole("button", { name: "Create an account" }).click();
  await dialog(page).getByLabel("Username").fill("paul");
  await dialog(page).getByLabel("Password").fill("correct horse battery");
  await dialog(page).getByRole("button", { name: "Create account" }).click();
  const email = dialog(page).getByLabel("Email");
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toHaveAccessibleDescription("An account already uses this email.");
  await expect(email).toBeFocused();
});

test("the form keeps its mode until the server answers", async ({ page }) => {
  let answer!: () => void;
  const answered = new Promise<void>(resolve => { answer = resolve; });
  await serveAuth(page, { login: [{ status: 200, body: { error: "INVALID_CREDENTIALS" }, until: answered }] });
  await page.goto("/");
  await openSignIn(page);
  await dialog(page).getByLabel("Email").fill("paul@42.fr");
  await dialog(page).getByLabel("Password").fill("wrong password");
  await page.keyboard.press("Enter");

  const switchMode = dialog(page).getByRole("button", { name: "Create an account" });
  await expect(dialog(page).locator("form")).toHaveAttribute("aria-busy", "true");
  await expect(switchMode).toBeDisabled();
  answer();
  await expect(dialog(page).getByRole("alert")).toHaveText("Wrong email or password.");
  await expect(page.getByRole("dialog", { name: "Sign in" })).toBeVisible();
  await expect(switchMode).toBeEnabled();
});

test("a saved session shows on load, and a log out that cannot reach the server keeps it", async ({ page }) => {
  await serveAuth(page, { me: [{ status: 200, body: { user: paul } }], logout: ["offline"] });
  await page.goto("/");
  await expect(menuButton(page)).toHaveText("paul");
  await menuButton(page).click();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("status")).toHaveText("Couldn't log out. Can't reach the server. Check your connection and try again.");
  await expect(menuButton(page)).toHaveText("paul");
});

test("Escape closes the dialog during a Sprint without leaving the game", async ({ page }) => {
  await serveAuth(page);
  // Keep the account console check independent of YouTube's third-party iframe script.
  await page.addInitScript(() => localStorage.setItem("42tris.music-library.v1", '{"selected":"zen","tracks":[]}'));
  await page.goto("/");
  await page.getByRole("button", { name: /^Sprint 40L\b/ }).click();
  await page.getByRole("group", { name: "Sprint 40L options", exact: true }).getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("#game-view")).toBeVisible();
  await expect(page.locator("#sprint-countdown")).toBeHidden();

  await openSignIn(page);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator("#game-view")).toBeVisible();
  await expect(page.locator("#game-view")).toBeFocused();
});
