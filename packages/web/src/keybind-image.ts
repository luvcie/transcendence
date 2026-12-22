import { ACTIONS, actionForKey, actionNames, keyLabel, type Action, type Keybinds } from "./keybinds";
import { keymaps } from "./keybind-keymaps";
import { desktop, type Keyboard } from "./keybind-layouts";
import { split } from "./keybind-split";
import { special } from "./keybind-special";
import { laptops } from "./keybind-laptops";
import archivo from "./assets/keybinds/archivo-keycaps.woff2?inline";
import thock from "./assets/keybinds/thock.mp3?inline";
import type { SoundPlayer } from "./sound-player";

export const keyboards = [...desktop, ...special, ...laptops, ...split];
const defaultKeyboard = keyboards.find(board => board.name === "75% ANSI")!;

const shortAction: Record<Action, string> = {
  left: "L", right: "R", softDrop: "SD", hardDrop: "HD", hold: "H",
  clockwise: "CW", counterclockwise: "CCW", rotate180: "180", restart: "RST", pause: "BACK",
};

const abbreviations = new Map(Object.entries({
  dead: "★", capsword: "Caps W", layer1: "L1", layer2: "L2", altshift: "Alt S", hyper: "HYP", keypad: "Pad",
  meta: "Win", delete: "Del", insert: "Ins", pageup: "PgUp", pagedown: "PgDn", capslock: "Caps Lock",
  printscreen: "PrtSc", scrolllock: "ScrLk", numlock: "Num", contextmenu: "Menu", altgraph: "AltGr",
  audiovolumeup: "Vol+", audiovolumedown: "Vol-", audiovolumemute: "Mute", mediaplaypause: "Play",
  "\u2014": "Dash", "\u00b7": "Dot",
}));

export function imageKeyLabel(key: string) {
  const label = abbreviations.get(key) ?? keyLabel(key);
  return label[0].toUpperCase() + label.slice(1);
}

const unit = 54, gap = 4, inset = 12;

export function keyboardLayout(bindings: Keybinds, keyboard: Keyboard = defaultKeyboard, keymap = keymaps[0]) {
  const keypadX = keyboard.keys.find(k => k.key === "numlock")?.x ?? Infinity;
  return keyboard.keys.map(cap => {
    const key = cap.x < keypadX ? keymap.legends.get(cap.key) ?? cap.key : cap.key;
    return {
      key, outline: cap.outline,
      label: cap.label ?? (key === "backspace" && cap.width <= 1.25 ? "Bksp" : imageKeyLabel(key)),
      action: actionForKey(bindings, key), hidden: false,
      x: inset + cap.x * unit, y: inset + cap.y * unit,
      width: cap.width * unit - gap, height: cap.height * unit - gap, angle: (cap.angle ?? 0) * Math.PI / 180,
    };
  });
}

type Layout = ReturnType<typeof keyboardLayout>;

export function toggleHighlight(layout: Layout, x: number, y: number) {
  const key = layout.find(k => {
    if (!k.action) return false;
    const dx = x - k.x - k.width / 2, dy = y - k.y - k.height / 2;
    const cos = Math.cos(k.angle), sin = Math.sin(k.angle);
    const u = (dx * cos + dy * sin) / k.width + 0.5;
    const v = (dy * cos - dx * sin) / k.height + 0.5;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return false;
    return !k.outline || k.outline.every(([a, b], i, points) => {
      const [c, d] = points[(i + 1) % points.length];
      return (c - a) * (v - b) >= (d - b) * (u - a);
    });
  });
  if (key) key.hidden = !key.hidden;
  return !!key;
}

// https://github.com/enkia/tokyo-night-vscode-theme/blob/master/themes/tokyo-night-color-theme.json
const darkPalette = {
  body: "#1a1b26", edge: "#51597d", key: "#515c7e4d", label: "#a9b1d6",
  boundEdge: "#9d7cd8", bound: "#bb9af7", boundLabel: "#1a1b26", action: "#1a1b26",
};
const darkEdges: Partial<Record<Action, string>> = {
  left: "#7aa2f7", right: "#7aa2f7", softDrop: "#7aa2f7", hardDrop: "#7aa2f7",
  restart: "#ff9e64", pause: "#e0af68",
};
const lightPalette = {
  body: "#e6dac5", edge: "#cbbca7", key: "#faf3e6", label: "#756958",
  boundEdge: "#be8158", bound: "#edb47e", boundLabel: "#673a21", action: "#442c18",
};

async function loadKeyboardFont() {
  if (!document.fonts || typeof FontFace === "undefined") return;
  const face = new FontFace("KeycapArchivo", `url(${archivo})`, { weight: "600 800" });
  document.fonts.add(face);
  try {
    await document.fonts.load("600 14px KeycapArchivo");
  } catch {
    document.fonts.delete(face);
  }
}

function legend(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, x: number, y: number, width: number) {
  // the embedded font has no star for the ergo-l dead key.
  if (text === "★") {
    ctx.save();
    ctx.translate(x, y - 7);
    ctx.fill(new Path2D("M7 0 9 5 14 5 10 8.5 11.5 14 7 11 2.5 14 4 8.5 0 5 5 5Z"));
    ctx.restore();
    return;
  }
  const font = (px: number) => `${weight} ${px}px KeycapArchivo, Arial, sans-serif`;
  ctx.font = font(size);
  const measured = ctx.measureText(text).width;
  if (measured > width) ctx.font = font(size * width / measured);
  ctx.fillText(text, x, y, width);
}

function drawTrackball(ctx: CanvasRenderingContext2D, center: NonNullable<Keyboard["trackball"]>, light: boolean) {
  const palette = light ? lightPalette : darkPalette;
  ctx.save();
  ctx.translate(inset + center.x * unit - gap / 2, inset + center.y * unit - gap / 2);
  ctx.scale(unit, unit);
  ctx.fillStyle = palette.body;
  ctx.strokeStyle = palette.edge;
  ctx.lineWidth = 0.065;
  ctx.beginPath();
  ctx.moveTo(-0.9, 0);
  ctx.lineTo(-0.9, -2.56);
  ctx.arcTo(-0.9, -2.72, -0.74, -2.72, 0.16);
  ctx.lineTo(0.74, -2.72);
  ctx.arcTo(0.9, -2.72, 0.9, -2.56, 0.16);
  // the mounting arm follows the outer edge of the angled backspace key.
  ctx.arcTo(0.9, 1.61, 0, 2.1, 0.12);
  ctx.arcTo(0, 2.1, 0.71, 3.41, 0.16);
  ctx.arcTo(0.71, 3.41, 0.47, 3.54, 0.06);
  ctx.arcTo(0.47, 3.54, -1.07, 0.56, 0.06);
  ctx.lineTo(-1.07, 0.56);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = palette.key;
  ctx.fill();
  ctx.stroke();
  for (const [radius, color] of [[1.21, palette.edge], [1.12, palette.body], [0.89, light ? "#be8158" : "#f7768e"]] as const) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = "#ffffff99";
  ctx.lineWidth = 0.065;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(0, 0, 0.69, Math.PI * 1.16, Math.PI * 1.47);
  ctx.stroke();
  ctx.restore();
}

function keyPath(ctx: CanvasRenderingContext2D, key: Layout[number], inner: boolean) {
  const x = key.x + Number(inner), y = key.y + Number(inner);
  const w = key.width - (inner ? 2 : 0), h = key.height - (inner ? 4 : 0);
  const r = inner ? 5 : 6;
  ctx.beginPath();
  if (!key.outline) return ctx.roundRect(x, y, w, h, r);
  const points = key.outline;
  ctx.moveTo(x + w * (points[0][0] + points[1][0]) / 2, y + h * points[0][1]);
  for (let i = 1; i <= points.length; i++) {
    const [a, b] = points[i % points.length];
    const [c, d] = points[(i + 1) % points.length];
    ctx.arcTo(x + w * a, y + h * b, x + w * c, y + h * d, r);
  }
  ctx.closePath();
}

function drawKeyboard(canvas: HTMLCanvasElement, layout: Layout, light: boolean, trackball?: Keyboard["trackball"]) {
  const bottom = layout.map(k => k.y + (k.height + Math.abs(Math.cos(k.angle)) * k.height + Math.abs(Math.sin(k.angle)) * k.width) / 2);
  canvas.width = Math.round(Math.max(...layout.map(k => k.x + k.width)) + inset);
  canvas.height = Math.round(Math.max(...bottom) + inset);
  canvas.setAttribute("aria-label", actionNames.map(action => {
    const labels = layout.filter(k => k.action === action && !k.hidden).map(k => k.label);
    return `${ACTIONS[action].label}: ${[...new Set(labels)].join(", ") || "None shown"}`;
  }).join(". "));
  const ctx = canvas.getContext("2d")!;
  const palette = light ? lightPalette : darkPalette;
  ctx.fillStyle = palette.body;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (trackball) drawTrackball(ctx, trackball, light);
  ctx.textBaseline = "middle";
  for (const key of layout) {
    const { x, y, width: w, height: h } = key;
    if (key.angle) {
      ctx.save();
      ctx.translate(x + w / 2, y + h / 2);
      ctx.rotate(key.angle);
      ctx.translate(-x - w / 2, -y - h / 2);
    }
    const action = !key.hidden && key.action;
    const accent = action && !light ? darkEdges[action] : undefined;
    ctx.fillStyle = action ? accent ?? palette.boundEdge : palette.edge;
    keyPath(ctx, key, false);
    ctx.fill();
    keyPath(ctx, key, true);
    if (!action && !light) {
      // composite the translucent editor selection over the background, clear of the edge.
      ctx.fillStyle = palette.body;
      ctx.fill();
    }
    ctx.fillStyle = action ? palette.bound : palette.key;
    ctx.fill();
    ctx.fillStyle = action ? palette.boundLabel : palette.label;
    const short = h < 40;
    const inline = short && key.key.startsWith("arrow");
    ctx.textAlign = "left";
    if (key.outline) {
      ctx.textAlign = "center";
      legend(ctx, key.label, 600, 13, x + w * (0.5 + Math.sign(key.angle) * 0.1), y + h * 0.28, w * 0.62);
    } else if (inline) {
      legend(ctx, key.label, 700, 15, x + 4, y + h / 2, 15);
    } else if (short) {
      legend(ctx, key.label, 600, action ? 11 : 13, x + 5, y + (action ? 7 : h / 2), w - 10);
    } else {
      legend(ctx, key.label, 600, key.label.length === 1 ? 17 : 14, x + 5, y + 11, w - 10);
    }
    if (action) {
      ctx.fillStyle = palette.action;
      ctx.textAlign = inline ? "right" : "center";
      if (key.outline) {
        const offset = key.angle ? 0 : key.outline[0][0] === 0 ? 0.14 : -0.14;
        legend(ctx, shortAction[action], 800, 22, x + w * (0.5 + offset), y + h / 2 + 6, w * (key.angle ? 0.7 : 0.58));
      } else if (inline) legend(ctx, shortAction[action], 800, 16, x + w - 4, y + h / 2, w - 24);
      else legend(ctx, shortAction[action], 800, short ? 16 : 25, x + w / 2, y + h / 2 + (short ? 5 : 8), w - 6);
    }
    if (key.angle) ctx.restore();
  }
}

type Feedback = Pick<SoundPlayer, "volume" | "preview">;

export function playKeySound(player: Feedback) {
  if (!player.volume) return;
  void player.preview([{ url: thock }]).catch(() => {});
}

export function setupKeybindImage(bindings: Keybinds, cancelCapture: () => void, player?: Feedback) {
  const toggle = document.querySelector<HTMLButtonElement>("#keybind-image-toggle")!;
  const panel = document.querySelector<HTMLDivElement>("#keybind-image")!;
  const canvas = document.querySelector<HTMLCanvasElement>("#keybind-preview")!;
  const status = document.querySelector<HTMLParagraphElement>("#keybind-image-note")!;
  const light = document.querySelector<HTMLInputElement>("#keybind-light")!;
  const picker = document.querySelector<HTMLSelectElement>("#keybind-layout")!;
  const mapping = document.querySelector<HTMLSelectElement>("#keybind-keymap")!;
  const missing = document.querySelector<HTMLParagraphElement>("#keybind-missing")!;
  function addOptions(select: HTMLSelectElement, items: { name: string }[]) {
    for (const item of items) {
      const option = document.createElement("option");
      option.textContent = item.name;
      select.append(option);
    }
  }
  addOptions(picker, keyboards);
  picker.value = defaultKeyboard.name;
  addOptions(mapping, keymaps);
  let layout: Layout = [];
  function render() {
    status.textContent = "";
    drawKeyboard(canvas, layout, light.checked, keyboards[picker.selectedIndex].trackball);
  }
  function update() {
    if (toggle.getAttribute("aria-expanded") !== "true") return;
    layout = keyboardLayout(bindings, keyboards[picker.selectedIndex], keymaps[mapping.selectedIndex]);
    const absent = actionNames.flatMap(action => bindings[action]).filter(key => key && !layout.some(k => k.key === key));
    missing.hidden = !absent.length;
    missing.textContent = absent.length ? `Not on this layout: ${absent.map(imageKeyLabel).join(", ")}` : "";
    render();
  }
  picker.addEventListener("change", update);
  mapping.addEventListener("change", update);
  light.addEventListener("change", render);
  canvas.addEventListener("click", event => {
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) * canvas.width / rect.width;
    const y = (event.clientY - rect.top) * canvas.height / rect.height;
    if (!toggleHighlight(layout, x, y)) return;
    render();
    if (player) playKeySound(player);
  });
  let fontReady: Promise<void> | undefined;
  toggle.addEventListener("click", async () => {
    cancelCapture();
    await (fontReady ??= loadKeyboardFont());
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    toggle.textContent = panel.hidden ? "Show keyboard image" : "Hide keyboard image";
    update();
    if (!panel.hidden) panel.scrollIntoView({ block: "nearest" });
  });
  document.querySelector("#keybind-copy")!.addEventListener("click", async () => {
    try {
      const png = new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(), "image/png"));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      status.textContent = "Image copied.";
    } catch {
      status.textContent = "Could not copy the image. Use Download to save the PNG.";
    }
  });
  document.querySelector("#keybind-download")!.addEventListener("click", () => {
    const link = document.createElement("a");
    link.download = "42tris-keybinds.png";
    link.href = canvas.toDataURL("image/png");
    link.click();
  });
  return update;
}
