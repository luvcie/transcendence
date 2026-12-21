import type { AccountField } from "@42tris/protocol/client";
import type { AccountProblem } from "./account-state";

export type AccountMode = "login" | "register";

// What to say next to a field that breaks its rules. Logging in only asks for a password: its length rules
// apply when it is chosen, so they are not repeated there.
export function fieldMessage(field: AccountField, mode: AccountMode): string {
  if (field === "email") return "Enter a valid email address.";
  if (field === "username") return "Use 3 to 20 characters: letters A-Z, digits, _ or -.";
  return mode === "login" ? "Enter your password." : "Use 8 to 128 characters.";
}

// Where the dialog shows a problem from the server: next to a field, or above the buttons for the whole form.
export function problemMessage(problem: AccountProblem, mode: AccountMode): { field?: AccountField; text: string } {
  switch (problem.code) {
    case "EMAIL_TAKEN": return { field: "email", text: "An account already uses this email." };
    case "USERNAME_TAKEN": return { field: "username", text: "This username is taken." };
    case "INVALID_BODY":
      if (problem.field) return { field: problem.field, text: fieldMessage(problem.field, mode) };
      break;
    // The same words for an unknown email and a wrong password, like the server's single answer.
    case "INVALID_CREDENTIALS": return { text: "Wrong email or password." };
    case "TOO_MANY_ATTEMPTS": {
      const minutes = Math.ceil(problem.retryAfter / 60);
      return { text: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` };
    }
    case "SERVER_BUSY": return { text: "The server is busy. Try again in a moment." };
    case "OFFLINE": return { text: "Can't reach the server. Check your connection and try again." };
  }
  return { text: "Something went wrong. Try again." };
}
