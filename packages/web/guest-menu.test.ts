import { expect, mock, test } from "bun:test";
import { mountGuestMenuEscape } from "./src/guest-menu";
import { mountHoldExit } from "./src/hold-exit";

test("Escape closes Guest before gameplay handles the press or its repeats", () => {
  const target = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  const focus = mock(() => {});
  const menu = { open: true, querySelector: () => ({ focus }), ownerDocument: { querySelector: () => null } };
  const indicator = { hidden: true, style: { height: "", setProperty() {} } };
  const root = Object.assign(new EventTarget(), { hidden: false,
    querySelector: (selector: string) => selector === ".app-header" ? { getBoundingClientRect: () => ({ bottom: 64 }) } : indicator });
  const dispose = mountGuestMenuEscape(target as unknown as Window, menu as unknown as HTMLDetailsElement);
  const exit = mock(() => {}), gameplay = mock(() => {}), gameplayKeyup = mock(() => {});
  const hold = mountHoldExit(target as unknown as Window, root as unknown as Document, { active: () => true, exit });
  target.addEventListener("keydown", gameplay);
  target.addEventListener("keyup", gameplayKeyup);
  const key = (type: string, repeat = false) => target.dispatchEvent(Object.assign(
    new Event(type, { cancelable: true }), { key: "Escape", repeat },
  ));

  key("keydown");
  expect(indicator.hidden).toBe(true);
  key("keydown", true);
  key("keyup");
  expect(menu.open).toBe(false);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(indicator.hidden).toBe(true);
  expect(gameplay).not.toHaveBeenCalled();
  expect(gameplayKeyup).not.toHaveBeenCalled();
  expect(exit).not.toHaveBeenCalled();

  key("keydown");
  expect(indicator.hidden).toBe(false);
  key("keyup");
  hold.dispose();
  dispose();
});
