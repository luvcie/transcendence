import { row, type Keyboard } from "./keybind-layouts";

function grid(rows: 4 | 5, split = false) {
  const keys = [
    ...(rows === 5 ? row(0, 0, ..."`1234567890", ["backspace", 1, 1, "Bksp"]) : []),
    ...row(0, rows - 4, "tab", ..."qwertyuiop", rows === 5 ? "delete" : ["backspace", 1, 1, "Bksp"]),
    ...row(0, rows - 3, "escape", ..."asdfghjkl;'"),
    ...row(0, rows - 2, "shift", ..."zxcvbnm,./", "enter"),
    ...(split
      ? row(0, 4, "control", "fn", "alt", ["meta", 1, 1, "Cmd"], "fn", " ", " ", "fn")
      : row(0, rows - 1, "brite", "control", "alt", ["meta", 1, 1, "GUI"], "lower", " ", " ", "raise")),
    ...row(8, rows - 1, "arrowleft", "arrowdown", "arrowup", "arrowright"),
  ];
  return split ? keys.map(k => k.x < 6 ? k : { ...k, x: k.x + 3 }) : keys;
}

export const special: Keyboard[] = [
  { name: "50% (OLKB Preonic)", keys: grid(5) },
  { name: "40% (OLKB Planck)", keys: grid(4) },
  {
    name: "Topre (HHKB Professional Classic)",
    keys: [
      ...row(0, 0, "escape", ..."1234567890-=\\`"),
      ...row(0, 1, ["tab", 1.5], ..."qwertyuiop[]", ["delete", 1.5]),
      ...row(0, 2, ["control", 1.75], ..."asdfghjkl;'", ["enter", 2.25, 1, "Return"]),
      ...row(0, 3, ["shift", 2.25], ..."zxcvbnm,./", ["shift", 1.75], "fn"),
      ...row(1.5, 4, "alt", ["meta", 1.5, 1, "Meta"], [" ", 6], ["meta", 1.5, 1, "Meta"], "alt"),
    ],
  },
  {
    name: "REALFORCE 87U",
    keys: [
      ...row(0, 0, "escape"),
      ...row(2, 0, "f1", "f2", "f3", "f4"),
      ...row(6.5, 0, "f5", "f6", "f7", "f8"),
      ...row(11, 0, "f9", "f10", "f11", "f12"),
      ...row(15.5, 0, "printscreen", "numlock", "pause"),
      ...row(0, 1.5, ..."`1234567890-=", ["backspace", 2]),
      ...row(0, 2.5, ["tab", 1.5], ..."qwertyuiop[]", ["\\", 1.5]),
      ...row(0, 3.5, ["capslock", 1.75], ..."asdfghjkl;'", ["enter", 2.25]),
      ...row(0, 4.5, ["shift", 2.25], ..."zxcvbnm,./", ["shift", 2.75]),
      ...row(0, 5.5, ["control", 1.5], "meta", ["alt", 1.5], [" ", 6], ["alt", 1.5], "meta", "contextmenu", ["control", 1.5]),
      ...row(15.5, 1.5, "insert", "home", "pageup"),
      ...row(15.5, 2.5, "delete", "end", "pagedown"),
      ...row(16.5, 4.5, "arrowup"),
      ...row(15.5, 5.5, "arrowleft", "arrowdown", "arrowright"),
    ],
  },
  { name: "Split (Lumberjack)", keys: grid(5, true) },
];
