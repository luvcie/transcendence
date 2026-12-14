const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
// Enough for every real user; attempts on made-up emails cannot grow the map without limit.
const MAX_EMAILS = 10_000;

// Login attempts per email, in memory: 5 in a row, then the email waits until 15 minutes after the first one.
// Per email, not per IP, so it works behind any proxy. The per-IP limit comes with Caddy (M4).
export class LoginLimiter {
  private readonly attempts = new Map<string, { count: number; since: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  get size() { return this.attempts.size; }

  // Counts one attempt and returns 0, or the milliseconds to wait if this email has used up its window.
  // Counted before the password is checked, so parallel guesses cannot slip in while one is being verified.
  take(email: string) {
    const key = email.toLowerCase();
    const now = this.now();
    let entry = this.attempts.get(key);
    if (entry && now - entry.since >= WINDOW_MS) {
      this.attempts.delete(key);
      entry = undefined;
    }
    if (entry && entry.count >= MAX_ATTEMPTS) return entry.since + WINDOW_MS - now;
    if (!entry) {
      this.makeRoom(now);
      entry = { count: 0, since: now };
      this.attempts.set(key, entry);
    }
    entry.count++;
    return 0;
  }

  // A successful login clears the count: only failures in a row matter.
  clear(email: string) {
    this.attempts.delete(email.toLowerCase());
  }

  private makeRoom(now: number) {
    if (this.attempts.size < MAX_EMAILS) return;
    for (const [key, entry] of this.attempts) if (now - entry.since >= WINDOW_MS) this.attempts.delete(key);
    // Still full of recent attempts: forget the oldest (a Map keeps insertion order).
    if (this.attempts.size >= MAX_EMAILS) this.attempts.delete(this.attempts.keys().next().value!);
  }
}
