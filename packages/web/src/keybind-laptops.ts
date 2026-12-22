import { row, type Keyboard } from "./keybind-layouts";

const functions = Array.from({ length: 12 }, (_, i) => `f${i + 1}`);

function smallKeys(width: number, height: number, ...keys: string[]) {
  return keys.map((key): [string, number, number] => [key, width, height]);
}

export const laptops: Keyboard[] = [
  {
    name: "ThinkPad T480 (US)",
    keys: [
      ...row(0, 0, ["escape", 1.25, 0.65], ...smallKeys(0.8, 0.65, "f1", "f2", "f3", "f4")),
      ...row(4.62, 0, ...smallKeys(0.8, 0.65, "f5", "f6", "f7", "f8")),
      ...row(7.98, 0, ...smallKeys(0.8, 0.65, "f9", "f10", "f11", "f12")),
      ...row(11.35, 0, ...smallKeys(0.8, 0.65, "home", "end", "insert"), ["delete", 1.25, 0.65]),
      ...row(0, 0.7, ..."`1234567890-=", ["backspace", 2]),
      ...row(0, 1.7, ["tab", 1.5], ..."qwertyuiop[]", ["\\", 1.5]),
      ...row(0, 2.7, ["capslock", 1.75], ..."asdfghjkl;'", ["enter", 2.25]),
      ...row(0, 3.7, ["shift", 2.25], ..."zxcvbnm,./", ["shift", 2.75]),
      ...row(0, 4.7, "fn", ["control", 1.25], "meta", "alt", [" ", 5], "alt", "printscreen", "control"),
      ...row(12.25, 4.7, ...smallKeys(2.75 / 3, 2 / 3, "pageup", "arrowup", "pagedown")),
      ...row(12.25, 4.7 + 2 / 3, ...smallKeys(2.75 / 3, 2 / 3, "arrowleft", "arrowdown", "arrowright")),
    ],
  },
  {
    name: "MacBook Air (M2, 2022) Magic Keyboard (U.S.)",
    keys: [
      ...row(0, 0, ["escape", 1.5], ...functions, ["power", 1, 1, "Touch ID"]),
      ...row(0, 1, ..."`1234567890-=", ["backspace", 1.5, 1, "Delete"]),
      ...row(0, 2, ["tab", 1.5], ..."qwertyuiop[]\\"),
      ...row(0, 3, ["capslock", 1.75], ..."asdfghjkl;'", ["enter", 1.75, 1, "Return"]),
      ...row(0, 4, ["shift", 2.25], ..."zxcvbnm,./", ["shift", 2.25]),
      ...row(0, 5, "fn", "control", ["alt", 1, 1, "Opt"], ["meta", 1.25, 1, "Cmd"], [" ", 5],
        ["meta", 1.25, 1, "Cmd"], ["alt", 1, 1, "Opt"]),
      ...row(12.5, 5, ["arrowup", 1, 0.5]),
      ...row(11.5, 5.5, ...smallKeys(1, 0.5, "arrowleft", "arrowdown", "arrowright")),
    ],
  },
  {
    name: "Framework Laptop 13 Classic (US English)",
    // the ansi cad uses a 19 mm pitch and a 280 mm row width.
    keys: [
      ...row(0, 0, ["escape", 26 / 19, 0.7], ...smallKeys(1, 0.7, ...functions), ["delete", 26 / 19, 0.7]),
      ...row(0, 0.7, ..."`1234567890-=", ["backspace", 33 / 19]),
      ...row(0, 1.7, ["tab", 28 / 19], ..."qwertyuiop[]", ["\\", 24 / 19]),
      ...row(0, 2.7, ["capslock", 33 / 19], ..."asdfghjkl;'", ["enter", 2]),
      ...row(0, 3.7, ["shift", 43 / 19], ..."zxcvbnm,./", ["shift", 47 / 19]),
      ...row(0, 4.7, ["control", 24 / 19], "fn", "meta", "alt", [" ", 5], "alt", "control",
        ["arrowleft", 22 / 19], ["arrowup", 22 / 19, 0.5], ["arrowright", 22 / 19]),
      ...row(236 / 19, 5.2, ["arrowdown", 22 / 19, 0.5]),
    ],
  },
];
