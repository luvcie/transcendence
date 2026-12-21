import { Button, TetrisKey } from "@42tris/tetraim";

/**
 * Rebindable keyboard controls. Each action has one or more KeyboardEvent
 * codes (layout-independent: KeyW is the key in W's place on any keyboard).
 * The mouse buttons (shoot, right click for tetris) are fixed.
 */
export type Action =
  | "forward" | "back" | "left" | "right" | "jump" | "sprint" | "reload"
  | "pieceLeft" | "pieceRight" | "rotate" | "rotateCcw" | "rotate180" | "softDrop" | "hardDrop" | "hold" | "tetrisMode";

export type Bindings = Record<Action, string[]>;

export const ACTIONS: readonly { action: Action; label: string; group: "Move" | "Tetris" }[] = [
  { action: "forward", label: "Forward", group: "Move" },
  { action: "back", label: "Back", group: "Move" },
  { action: "left", label: "Left", group: "Move" },
  { action: "right", label: "Right", group: "Move" },
  { action: "jump", label: "Jump / wall jump", group: "Move" },
  { action: "sprint", label: "Run (hold)", group: "Move" },
  { action: "reload", label: "Reload", group: "Move" },
  { action: "pieceLeft", label: "Piece left", group: "Tetris" },
  { action: "pieceRight", label: "Piece right", group: "Tetris" },
  { action: "rotate", label: "Rotate clockwise", group: "Tetris" },
  { action: "rotateCcw", label: "Rotate counterclockwise", group: "Tetris" },
  { action: "rotate180", label: "Rotate 180", group: "Tetris" },
  { action: "softDrop", label: "Soft drop (hold)", group: "Tetris" },
  { action: "hardDrop", label: "Hard drop", group: "Tetris" },
  { action: "hold", label: "Hold piece", group: "Tetris" },
  { action: "tetrisMode", label: "Tetris mode (toggle)", group: "Tetris" },
];

export const DEFAULT_BINDINGS: Bindings = {
  forward: ["KeyW"], back: ["KeyS"], left: ["KeyA"], right: ["KeyD"],
  jump: ["Space"], sprint: ["ShiftLeft", "ShiftRight"], reload: ["KeyR"],
  pieceLeft: ["ArrowLeft"], pieceRight: ["ArrowRight"], rotate: ["ArrowUp"],
  softDrop: ["ArrowDown"], hardDrop: ["ControlLeft", "ControlRight"],
  tetrisMode: ["Tab"],
  // Optional: unassigned until the player picks keys in the lobby.
  rotateCcw: [], rotate180: [], hold: [],
};

/** Saved bindings merged over the defaults, ignoring anything malformed. */
export function normalizeBindings(saved: unknown): Bindings {
  const out = structuredClone(DEFAULT_BINDINGS);
  if (!saved || typeof saved !== "object") return out;
  for (const { action } of ACTIONS) {
    const keys = (saved as Record<string, unknown>)[action];
    if (Array.isArray(keys) && keys.every(k => typeof k === "string" && k.length > 0 && k.length < 32)) out[action] = [...keys];
  }
  return out;
}

/** Gives `action` the single key `code`, taking it away from any other action. */
export function rebind(bindings: Bindings, action: Action, code: string): Bindings {
  const out = structuredClone(bindings);
  for (const { action: other } of ACTIONS) out[other] = out[other].filter(k => k !== code);
  out[action] = [code];
  return out;
}

/** A short name for a key code, for buttons and hints. */
export function keyName(code: string): string {
  const named: Record<string, string> = {
    Space: "Space", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓",
    ShiftLeft: "Shift", ShiftRight: "Right Shift", ControlLeft: "Ctrl", ControlRight: "Right Ctrl",
    AltLeft: "Alt", AltRight: "Right Alt", Enter: "Enter", Tab: "Tab", Backspace: "Backspace", CapsLock: "Caps Lock",
    MetaLeft: "Meta", MetaRight: "Right Meta", Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]",
    Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
  };
  if (named[code]) return named[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad/.test(code)) return `Num ${code.slice(6)}`;
  return code;
}

/** Every key of an action, for display: "Shift / Right Shift". */
export const keysLabel = (b: Bindings, action: Action) => b[action].length ? b[action].map(keyName).join(" / ") : "—";

export interface KeyMaps {
  /** Movement keys: Button bits while held. */
  move: Record<string, number>;
  /** With right click held, the movement keys play tetris instead: held… */
  tetrisHeld: Record<string, number>;
  /** …and pressed. */
  tetrisPress: Record<string, number>;
  /** Tetris keys that always work: held directions… */
  pieceHeld: Record<string, number>;
  /** …and presses. */
  piecePress: Record<string, number>;
  /** Keys that switch tetris mode on and off: like holding right click, until pressed again. */
  modeToggle: Record<string, true>;
}

/** The lookup tables ArenaInput reads, built from bindings. */
export function keyMaps(b: Bindings): KeyMaps {
  const maps: KeyMaps = { move: {}, tetrisHeld: {}, tetrisPress: {}, pieceHeld: {}, piecePress: {}, modeToggle: {} };
  const put = (table: Record<string, number>, action: Action, bit: number) => {
    for (const code of b[action]) table[code] = (table[code] ?? 0) | bit;
  };
  put(maps.move, "forward", Button.Forward);
  put(maps.move, "back", Button.Back);
  put(maps.move, "left", Button.Left);
  put(maps.move, "right", Button.Right);
  put(maps.move, "jump", Button.Jump);
  put(maps.move, "sprint", Button.Sprint);
  put(maps.move, "reload", Button.Reload);
  // Right click held: the movement keys steer the piece, laid out the same way.
  put(maps.tetrisHeld, "left", TetrisKey.Left);
  put(maps.tetrisHeld, "right", TetrisKey.Right);
  put(maps.tetrisHeld, "back", TetrisKey.SoftDrop);
  put(maps.tetrisPress, "forward", TetrisKey.Rotate);
  put(maps.tetrisPress, "jump", TetrisKey.Drop);
  put(maps.pieceHeld, "pieceLeft", TetrisKey.Left);
  put(maps.pieceHeld, "pieceRight", TetrisKey.Right);
  put(maps.pieceHeld, "softDrop", TetrisKey.SoftDrop);
  put(maps.piecePress, "rotate", TetrisKey.Rotate);
  put(maps.piecePress, "hardDrop", TetrisKey.Drop);
  put(maps.piecePress, "rotateCcw", TetrisKey.RotateCcw);
  put(maps.piecePress, "rotate180", TetrisKey.Rotate180);
  put(maps.piecePress, "hold", TetrisKey.Hold);
  for (const code of b.tetrisMode) maps.modeToggle[code] = true;
  return maps;
}
