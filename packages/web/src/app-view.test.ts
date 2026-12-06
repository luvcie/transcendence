import { expect, test } from "bun:test";
import { hasGameView, initialView } from "./app-view";

test("arena has a direct browser route without changing room-entry precedence", () => {
  expect(initialView("https://42tris.test/arena", false)).toBe("arena");
  expect(initialView("https://42tris.test/arena/", false)).toBe("arena");
  expect(initialView("https://42tris.test/?room=ABC234", false)).toBe("lobby");
  expect(hasGameView("arena")).toBe(false);
});
