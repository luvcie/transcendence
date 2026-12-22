import { DEFAULT_HANDLING, validateHandling, type Handling } from "@42tris/core";

/** Where the site's settings page saves tetris handling (DAS, ARR, soft-drop DAS and ARR). */
export const HANDLING_STORAGE_KEY = "42tris.handling";

/** Saved handling, or the defaults when nothing is saved. Throws on a malformed value. */
export function parseHandling(saved: string | null): Handling {
  if (!saved) return { ...DEFAULT_HANDLING };
  const value = JSON.parse(saved);
  validateHandling(value);
  return value;
}
