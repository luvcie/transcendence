export type Outline = [number, number][];
type Key = { key: string; x: number; y: number; width: number; height: number; angle?: number; outline?: Outline; label?: string };
export type Keyboard = { name: string; keys: Key[]; trackball?: { x: number; y: number } };

export function row(x: number, y: number, ...items: (string | [string, number, number?, string?])[]): Key[] {
  return items.map(item => {
    const [key, width, height = 1, label] = typeof item === "string" ? [item, 1] : item;
    const rect = { key, x, y, width, height, label };
    x += width;
    return rect;
  });
}

function typing(y: number, first = "`", rightShift = 2.75) {
  return [
    ...row(0, y, first, ..."1234567890-=", ["backspace", 2]),
    ...row(0, y + 1, ["tab", 1.5], ..."qwertyuiop[]", ["\\", 1.5]),
    ...row(0, y + 2, ["capslock", 1.75], ..."asdfghjkl;'", ["enter", 2.25]),
    ...row(0, y + 3, ["shift", 2.25], ..."zxcvbnm,./", ["shift", rightShift]),
    ...row(0, y + 4, ["control", 1.25], ["meta", 1.25], ["alt", 1.25], [" ", 6.25]),
  ];
}

function ansi(y: number) {
  return [...typing(y), ...row(10, y + 4, ["alt", 1.25], ["meta", 1.25], ["contextmenu", 1.25], ["control", 1.25])];
}

function arrows(x: number, y: number) {
  return [...row(x + 1, y, "arrowup"), ...row(x, y + 1, "arrowleft", "arrowdown", "arrowright")];
}

function numpad(x: number, y: number, compact: boolean) {
  return [
    ...row(x, y, "numlock", "/", "*", "-"),
    ...row(x, y + 1, ..."789", ["+", 1, 2]),
    ...row(x, y + 2, ..."456"),
    ...row(x, y + 3, ..."123", ["enter", 1, 2]),
    ...row(x + Number(compact), y + 4, ["0", compact ? 1 : 2], "."),
  ];
}

const tkl = [
  ...row(0, 0, "escape"),
  ...row(2, 0, "f1", "f2", "f3", "f4"),
  ...row(6.5, 0, "f5", "f6", "f7", "f8"),
  ...row(11, 0, "f9", "f10", "f11", "f12"),
  ...row(15.25, 0, "printscreen", "scrolllock", "pause"),
  ...ansi(1.25),
  ...row(15.25, 1.25, "insert", "home", "pageup"),
  ...row(15.25, 2.25, "delete", "end", "pagedown"),
  ...arrows(15.25, 4.25),
];

function compact(y: 0 | 1) {
  return [
    ...typing(y, y ? "`" : "escape", 1.75),
    ...row(10, y + 4, "alt", y ? "meta" : "fn", "control"),
    ...arrows(13, y + 3),
    ...["home", "pageup", "pagedown", "end"].flatMap((key, i) => row(15, y + i, key)),
  ];
}

const compactFull = [
  ...row(0, 0, "escape"),
  ...row(1.25, 0, "f1", "f2", "f3", "f4"),
  ...row(5.5, 0, "f5", "f6", "f7", "f8"),
  ...row(9.75, 0, "f9", "f10", "f11", "f12"),
  ...row(14, 0, "delete"),
  ...typing(1.25, "`", 1.75),
  ...arrows(13.25, 4.5),
];

export const desktop: Keyboard[] = [
  { name: "100% (Fullsize ANSI)", keys: [...tkl, ...numpad(18.5, 1.25, false)] },
  {
    name: "1800 compact (Drop SHIFT V2)",
    keys: [
      ...compactFull,
      ...row(10, 5.25, ["alt", 1.5], ["fn", 1.5]),
      ...row(15.5, 0, "home", "end", "pageup", "pagedown"),
      ...row(15.5, 1.25, "numlock", "/", "*", "printscreen"),
      ...row(15.5, 2.25, ..."789", "-"),
      ...row(15.5, 3.25, ..."456", "+"),
      ...row(15.5, 4.25, ..."123", ["enter", 1, 2]),
      ...row(16.5, 5.25, "0", "."),
    ],
  },
  {
    name: "95% (ATK A98 Pro)",
    keys: [
      ...compactFull,
      ...row(10, 5.25, "alt", "fn", "control"),
      ...row(15.5, 0, "insert", "home", "pageup", "pagedown"),
      ...numpad(15.5, 1.25, true),
    ],
  },
  { name: "80% (Tenkeyless ANSI)", keys: tkl },
  {
    name: "75% ANSI",
    keys: [
      ...row(0, 0, "escape", "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12", "printscreen", "pause", "delete"),
      ...compact(1),
    ],
  },
  { name: "65% ANSI", keys: compact(0) },
  { name: "60% ANSI", keys: ansi(0) },
];
