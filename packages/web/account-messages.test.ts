import { describe, expect, test } from "bun:test";
import { fieldMessage, problemMessage } from "./src/account/account-messages";

describe("problemMessage", () => {
  test("puts a taken email or username next to its field", () => {
    expect(problemMessage({ code: "EMAIL_TAKEN" }, "register")).toEqual({ field: "email", text: "An account already uses this email." });
    expect(problemMessage({ code: "USERNAME_TAKEN" }, "register")).toEqual({ field: "username", text: "This username is taken." });
  });

  test("says the same for an unknown email and a wrong password, above the buttons", () => {
    expect(problemMessage({ code: "INVALID_CREDENTIALS" }, "login")).toEqual({ text: "Wrong email or password." });
  });

  test("rounds the wait up to whole minutes", () => {
    const wait = (retryAfter: number) => problemMessage({ code: "TOO_MANY_ATTEMPTS", retryAfter }, "login").text;
    expect(wait(840)).toBe("Too many attempts. Try again in 14 minutes.");
    expect(wait(60)).toBe("Too many attempts. Try again in 1 minute.");
    expect(wait(61)).toBe("Too many attempts. Try again in 2 minutes.");
    expect(wait(1)).toBe("Too many attempts. Try again in 1 minute.");
  });

  test("a body the server rejected goes to the field it names, with that field's rule", () => {
    expect(problemMessage({ code: "INVALID_BODY", field: "password" }, "register"))
      .toEqual({ field: "password", text: "Use 8 to 128 characters." });
    expect(problemMessage({ code: "INVALID_BODY" }, "register")).toEqual({ text: "Something went wrong. Try again." });
  });

  test("tells a busy server from an unreachable one", () => {
    expect(problemMessage({ code: "SERVER_BUSY" }, "login").text).toBe("The server is busy. Try again in a moment.");
    expect(problemMessage({ code: "OFFLINE" }, "login").text).toBe("Can't reach the server. Check your connection and try again.");
    expect(problemMessage({ code: "UNEXPECTED" }, "login").text).toBe("Something went wrong. Try again.");
  });
});

test("logging in only asks for a password; signing up states its length rule", () => {
  expect(fieldMessage("password", "login")).toBe("Enter your password.");
  expect(fieldMessage("password", "register")).toBe("Use 8 to 128 characters.");
  expect(fieldMessage("username", "register")).toBe("Use 3 to 20 characters: letters A-Z, digits, _ or -.");
  expect(fieldMessage("email", "login")).toBe("Enter a valid email address.");
});
