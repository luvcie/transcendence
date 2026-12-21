import { treaty } from "@elysiajs/eden";
import { TypeCompiler } from "elysia/type-system";
import type { App } from "../../server/src/app";
import { LoginBodySchema, RegisterBodySchema, ServerMessageSchema, type ServerMessage } from "./index";

const serverMessage = TypeCompiler.Compile(ServerMessageSchema);
const registerBody = TypeCompiler.Compile(RegisterBodySchema);
const loginBody = TypeCompiler.Compile(LoginBodySchema);

// The account forms check what they send with the server's own schemas, so each field can show its message
// before any request. The server checks again: this only saves a round trip.
export type AccountField = "email" | "username" | "password";
export interface FormCheck {
  valid: boolean;
  // The form's fields that break their rules, in form order, once each. A body can also fail on something that is
  // not one of them (an unknown property): then valid is false and fields is empty.
  fields: AccountField[];
}

type Schema = { Check(value: unknown): boolean; Errors(value: unknown): Iterable<{ path: string }> };

// Only the form's own fields: an unknown property is reported at its own path, so a username sent to the
// log in form would otherwise look like a username field there.
function checkForm(schema: Schema, formFields: readonly AccountField[], body: unknown): FormCheck {
  if (schema.Check(body)) return { valid: true, fields: [] };
  // Walking the form's own list keeps form order and names each field once, even when it breaks several rules
  // ("<" is too short and has a bad character).
  const failing = new Set(Array.from(schema.Errors(body), error => error.path));
  return { valid: false, fields: formFields.filter(field => failing.has(`/${field}`)) };
}

export const checkRegisterForm = (body: unknown) => checkForm(registerBody, ["email", "username", "password"], body);
export const checkLoginForm = (body: unknown) => checkForm(loginBody, ["email", "password"], body);

/** Validate the transport envelope; nested simulation state remains trusted Match output. */
export function decodeServerMessage(data: unknown): ServerMessage | null {
  if (typeof data !== "string") return null;
  let value: unknown;
  try { value = JSON.parse(data); }
  catch { return null; }
  return serverMessage.Check(value) ? value : null;
}

// fetcher: the browser's fetch by default; tests pass their own to answer without a server.
export const createClient = (origin: string, fetcher?: typeof fetch) => treaty<App>(origin, { fetcher });
export type { App };
