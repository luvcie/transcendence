import { describe, expect, test } from "bun:test";
import { TypeCompiler } from "elysia/type-system";
import { LoginBodySchema, PublicUserSchema, RegisterBodySchema } from "./index";

const register = TypeCompiler.Compile(RegisterBodySchema);
const login = TypeCompiler.Compile(LoginBodySchema);
const publicUser = TypeCompiler.Compile(PublicUserSchema);
const valid = { email: "Paul@42.fr", username: "paul_42", password: "correct horse" };

// Path of the first error, so each rejection is checked to come from the field under test.
const rejectedAt = (check: { Errors(value: unknown): { First(): { path: string } | undefined } }, value: unknown) => check.Errors(value).First()?.path;

describe("register body", () => {
  test("accepts a valid account, at the length limits too", () => {
    expect(register.Check(valid)).toBe(true);
    for (const username of ["abc", "a".repeat(20), "A-b_9"]) expect(register.Check({ ...valid, username })).toBe(true);
    for (const password of ["x".repeat(8), "x".repeat(128), "pässwörd ✓"]) expect(register.Check({ ...valid, password })).toBe(true);
    // 254 characters: the longest address SMTP can deliver to.
    expect(register.Check({ ...valid, email: `${"a".repeat(64)}@${"b".repeat(186)}.fr` })).toBe(true);
  });

  test("rejects malformed emails and injection attempts", () => {
    const emails = ["paul", "paul@42", "paul@@42.fr", " paul@42.fr", "' OR 1=1 --", "<script>@42.fr", `${"a".repeat(64)}@${"b".repeat(187)}.fr`];
    for (const email of emails) expect(rejectedAt(register, { ...valid, email })).toBe("/email");
  });

  test("keeps usernames to 3-20 ASCII letters, digits, _ and -", () => {
    for (const username of ["", "ab", "a".repeat(21), "josé", "paul 42", "<script>", "paul@42"]) {
      expect(rejectedAt(register, { ...valid, username })).toBe("/username");
    }
  });

  test("asks for 8 to 128 characters of password", () => {
    for (const password of ["x".repeat(7), "x".repeat(129)]) expect(rejectedAt(register, { ...valid, password })).toBe("/password");
  });

  test("rejects unknown and missing fields", () => {
    expect(rejectedAt(register, { ...valid, admin: true })).toBe("/admin");
    expect(rejectedAt(register, { email: valid.email, username: valid.username })).toBe("/password");
    for (const value of [null, "paul", [valid]]) expect(register.Check(value)).toBe(false);
  });
});

describe("log in body", () => {
  test("only bounds the password: the length rules apply when it is chosen", () => {
    expect(login.Check({ email: valid.email, password: "x" })).toBe(true);
    expect(rejectedAt(login, { email: valid.email, password: "" })).toBe("/password");
    expect(rejectedAt(login, { email: valid.email, password: "x".repeat(129) })).toBe("/password");
  });

  test("rejects malformed emails and unknown fields", () => {
    expect(rejectedAt(login, { email: "' OR 1=1 --", password: valid.password })).toBe("/email");
    expect(rejectedAt(login, { ...valid })).toBe("/username");
  });
});

describe("public user", () => {
  test("never carries the password hash", () => {
    const user = { id: 1, email: valid.email, username: valid.username, createdAt: Date.now() };
    expect(publicUser.Check(user)).toBe(true);
    expect(rejectedAt(publicUser, { ...user, passwordHash: "$argon2id$..." })).toBe("/passwordHash");
  });
});
