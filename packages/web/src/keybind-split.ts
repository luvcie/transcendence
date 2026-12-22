import { row, type Keyboard, type Outline } from "./keybind-layouts";

function reflect(outline: Outline): Outline {
  return outline.map(([x, y]): [number, number] => [1 - x, y]).reverse();
}

// coordinates are switch centers in key pitches, mirrored across the board.
function halves(span: number, stagger: number[], outer = 1, pitch = 1) {
  const keys: Keyboard["keys"] = [];
  function pair(x: number, y: number, left: string, right: string, width = 1, height = 1, angle = 0, outline?: Outline) {
    const rect = { y: y - height / 2, width, height };
    keys.push({ ...rect, key: left, x: x - width / 2, angle, outline },
      { ...rect, key: right, x: span - x - width / 2, angle: -angle, outline: outline && reflect(outline) });
  }
  function line(n: number, left: string[], right: string[], firstWidth = outer) {
    left.forEach((key, i) => pair(outer + (i ? i - 0.5 : -firstWidth / 2), n * pitch + stagger[i] + 0.5,
      key, right[right.length - 1 - i], i ? 1 : firstWidth));
  }
  return { keys, line, pair };
}

function voyager() {
  const { keys, line, pair } = halves(16, [0.424, 0.424, 0.181, 0, 0.348, 0.53], 1, 0.991);
  line(0, ["escape", ..."12345"], [..."67890-"]);
  line(1, ["capsword", ..."qwert"], [..."yuiop", "\\"]);
  line(2, ["backspace", ..."asdfg"], [..."hjkl;'"]);
  line(3, ["meta", ..."zxcvb"], [..."nm,./", "control"]);
  pair(5.576, 5.205, "enter", " ", 1, 1, 28.57);
  pair(6.363, 6.025, "tab", "backspace", 1, 1.5, 28.57);
  return keys;
}

function corne() {
  const { keys, line, pair } = halves(15, [0.375, 0.375, 0.125, 0, 0.125, 0.25]);
  line(0, ["tab", ..."qwert"], [..."yuiop", "backspace"]);
  line(1, ["control", ..."asdfg"], [..."hjkl;'"]);
  line(2, ["shift", ..."zxcvb"], [..."nm,./", "escape"]);
  pair(4.001, 3.66, "meta", "alt");
  pair(5.104, 3.802, "layer1", "layer2", 1, 1, 15);
  pair(6.276, 3.999, " ", "enter", 1, 1.5, 30);
  return keys;
}

function zsa(ergodox: boolean) {
  const { keys, line, pair } = ergodox
    ? halves(21, [0.25, 0.25, 0.094, 0, 0.094, 0.14, 0.14], 1.5, 1.045)
    : halves(17, [0.316, 0.237, 0.079, 0, 0.079, 0.237, 0.316]);
  line(0, [..."=12345", "arrowleft"], ["arrowright", ..."67890-"]);
  line(1, ["delete", ..."qwert"], [..."yuiop", "\\"]);
  line(2, ["backspace", ..."asdfg"], [..."hjkl;'"]);
  line(3, ["shift", ..."zxcvb"], [..."nm,./", "shift"]);
  line(4, ["`", ergodox ? "'" : "pair", "altshift", "arrowleft", "arrowright"],
    ["arrowup", "arrowdown", "[", "]", "layer1"], 1);
  if (ergodox) {
    pair(7, 1.91, "layer1", "layer1", 1, 1.5);
    pair(7, 3.42, "hyper", "meh", 1, 1.5);
    pair(8.18, 4.36, "contextmenu", "escape", 1, 1, 23.5);
    pair(9.1, 4.76, "meta", "alt", 1, 1, 23.5);
    pair(8.68, 5.72, "home", "pageup", 1, 1, 23.5);
    pair(8.27, 6.68, "end", "pagedown", 1, 1, 23.5);
    pair(6.63, 5.4, " ", "enter", 1, 2, 23.5);
    pair(7.55, 5.8, "backspace", "tab", 1, 2, 23.5);
  } else {
    pair(6.5, 1.816, "layer1", "layer1");
    pair(6.5, 2.816, "hyper", "meh");
    pair(7.35, 4.88, "contextmenu", "escape", 1, 2, -40, [[0, 0], [0.6, 0], [1, 0.5], [0.6, 1], [0, 1]]);
    pair(6, 5.35, " ", "enter", 1.5, 1, -40);
    pair(6.643, 6.116, "backspace", "tab", 1.5, 1, -40);
    pair(7.286, 6.882, "meta", "alt", 1.5, 1, -40);
  }
  return keys;
}

function advantage() {
  const { keys, line, pair } = halves(18.25, [0.15, 0.25, 0, 0, 0, 0], 1.25, 1.07);
  const functions = ["escape", ...Array.from({ length: 12 }, (_, i) => "f" + (i + 1)), "printscreen", "scrolllock", "pause", "keypad", "progm"];
  const width = 6.25 / 9;
  for (let i = 0; i < 9; i++) pair((i + 0.5) * width, 0.425, functions[i], functions[17 - i], width, 0.85);
  line(1, [..."=12345"], [..."67890-"]);
  line(2, ["tab", ..."qwert"], [..."yuiop", "\\"]);
  line(3, ["capslock", ..."asdfg"], [..."hjkl;'"]);
  line(4, ["shift", ..."zxcvb"], [..."nm,./", "shift"]);
  pair(1.75, 6.1, "`", "]");
  pair(2.75, 5.85, "\\", "[");
  pair(3.75, 5.85, "arrowleft", "arrowdown");
  pair(4.75, 5.85, "arrowright", "arrowup");
  pair(7.5, 5.92, "control", "control", 1, 1, 20);
  pair(8.44, 6.262, "alt", "meta", 1, 1, 20);
  pair(6.047, 6.988, "backspace", " ", 1, 2, 20);
  pair(6.987, 7.33, "delete", "enter", 1, 2, 20);
  pair(8.098, 7.202, "home", "pageup", 1, 1, 20);
  pair(7.756, 8.141, "end", "pagedown", 1, 1, 20);
  return keys;
}

const gap = 1.06;
const taper: Outline = [[0, 0], [1, 0], [1, 1], [0.35, 1]];
const raise = [
  ...row(0, 0, "escape", ..."123456"), ...row(7 + gap, 0, ..."7890-=", ["backspace", 2]),
  ...row(0, 1, ["tab", 1.5], ..."qwert"), ...row(6.5 + gap, 1, ..."yuiop[]", ["\\", 1.5]),
  ...row(0, 2, ["capslock", 1.75], ..."asdfg"), ...row(6.75 + gap, 2, ..."hjkl;'", ["enter", 2.25]),
  ...row(0, 3, ["shift", 2.25], ..."zxcvb"), ...row(7.25 + gap, 3, ..."nm,./", ["shift", 2.75]),
  ...row(0, 4, ["control", 1.25], ["meta", 1.25], ["alt", 1.25], [" ", 1.75], [" ", 1.5]),
  ...row(7 + gap, 4, [" ", 1.25], [" ", 1.75], ["alt", 1.25], ["meta", 1.25], ["contextmenu", 1.25], ["control", 1.25]),
  { ...row(4.75, 5, ["backspace", 1.25])[0], outline: taper }, ...row(6, 5, "enter"),
  ...row(7 + gap, 5, "layer2"), { ...row(8 + gap, 5, ["delete", 1.25])[0], outline: reflect(taper) },
];

const voyagerKeys = voyager();
export const split: Keyboard[] = [
  { name: "ZSA Voyager", keys: voyagerKeys },
  { name: "ZSA Voyager + Navigator Trackball", keys: voyagerKeys, trackball: { x: 8.55, y: 3.38 } },
  { name: "ZSA Moonlander Mark I", keys: zsa(false) },
  { name: "ErgoDox EZ", keys: zsa(true) },
  { name: "Corne (crkbd)", keys: corne() },
  { name: "Kinesis Advantage2", keys: advantage() },
  { name: "Dygma Raise (ANSI)", keys: raise },
];
