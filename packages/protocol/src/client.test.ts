import { describe, expect, test } from "bun:test";
import { checkLoginForm, checkRegisterForm } from "./client";

const valid = { email: "paul@42.fr", username: "paul_42", password: "correct horse" };

describe("register form", () => {
  test("passes a valid account", () => {
    expect(checkRegisterForm(valid)).toEqual({ valid: true, fields: [] });
  });

  test("names the one field that breaks its rules", () => {
    expect(checkRegisterForm({ ...valid, email: "paul@42" }).fields).toEqual(["email"]);
    expect(checkRegisterForm({ ...valid, username: "<script>" }).fields).toEqual(["username"]);
    expect(checkRegisterForm({ ...valid, password: "short" }).fields).toEqual(["password"]);
    expect(checkRegisterForm({ email: valid.email, username: valid.username }).fields).toEqual(["password"]);
  });

  test("lists every failing field in form order, once each", () => {
    // "<" breaks two username rules (length and characters): it is still listed once.
    const check = checkRegisterForm({ password: "x", username: "<", email: "' OR 1=1 --" });
    expect(check).toEqual({ valid: false, fields: ["email", "username", "password"] });
  });

  test("refuses a body with an unknown field, though no field is wrong", () => {
    expect(checkRegisterForm({ ...valid, admin: true })).toEqual({ valid: false, fields: [] });
  });
});

describe("log in form", () => {
  test("passes any password that is not empty", () => {
    expect(checkLoginForm({ email: valid.email, password: "x" })).toEqual({ valid: true, fields: [] });
  });

  test("names the email and an empty password", () => {
    expect(checkLoginForm({ email: "paul", password: "" })).toEqual({ valid: false, fields: ["email", "password"] });
  });

  test("uses the log in rules, not the sign-up ones", () => {
    // A username is not part of logging in, and a short password is fine there.
    expect(checkLoginForm(valid)).toEqual({ valid: false, fields: [] });
    expect(checkLoginForm({ email: valid.email, password: "short" }).valid).toBe(true);
  });
});
