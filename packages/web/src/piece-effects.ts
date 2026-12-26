import { canPlace, FRAME_MS, MINOS, ROWS, type LockResult, type PieceId } from "@42tris/core";

type Style = "jstris" | "techmino";
interface Shown { readonly board: Uint8Array; readonly piece: PieceId; readonly rot: number; readonly x: number; readonly y: number }
interface Effect { style: Style; start: number; cells: number[] | null; fall: number; rows: number[]; shake: number }
interface Board { sequence: number; effects: Effect[]; columns: number; cssCell: number; overlay?: HTMLCanvasElement }

const fade = (ms: number, duration: number) => Math.max(0, 1 - ms / duration);

// time based so the effects look the same at any refresh rate
export function jstrisFrame(ms: number) {
  const ease = .9 ** (ms / FRAME_MS);
  return { flash: .5 * fade(ms, 140), trail: .3 * fade(ms, 400), trailSpread: ease, band: fade(ms, 140), bandParted: 1 - ease, shake: fade(ms, 280) };
}

// techmino springs the field down on a hard drop, one step per 60 hz frame
const bounce: number[] = [];
for (let y = 0, speed = .6; bounce.length < 24;) bounce.push(y += speed = speed * .7 - Math.sign(y) * Math.abs(y) ** 1.2 * .1);

export function techminoFrame(ms: number) {
  const wipe = Math.min(1, ms / 125), clear = Math.min(1, ms / 200);
  return {
    beam: .6 * fade(ms, 1000 / 9), beamWidth: 1 - .5 * Math.min(1, ms * 9 / 1000),
    // the wipe grows from the left edge of each cell, then leaves through the right edge
    wipe: wipe < .5 ? 2 * wipe : 2 - 2 * wipe, wipeFrom: Math.max(0, 2 * wipe - 1), wipeTo: Math.min(1, 2 * wipe),
    clear: clear < .2 ? 5 * clear : 1 - 1.25 * (clear - .2), clearWidth: clear < .3 ? 1 - (clear / .3 - 1) ** 2 : 1,
    bounce: bounce[Math.floor(ms / FRAME_MS)] ?? 0,
  };
}
const EFFECT_MS = { jstris: 400, techmino: bounce.length * FRAME_MS };

/** Scale jstris+ line clear shake, 0 to 100 percent. */
export function setClearShake(percent: number) {
  clearShake = percent / 100;
}

/** Return the row the shown piece lands on when it drops straight down the board it fell into. */
export function landingY({ board, piece, rot, x, y }: Shown) {
  while (canPlace(board, piece, rot, x, y + 1)) y++;
  return y;
}

export const reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
const boards = new WeakMap<HTMLCanvasElement, Board>();
const active = new Set<HTMLCanvasElement>();
let style: Style | "off" = "techmino";
let clearShake = 1;
let loop = 0;

export function setPieceEffects(value: string) {
  style = value === "jstris" || value === "off" ? value : "techmino";
  for (const canvas of active) boards.get(canvas)!.effects = [];
}

/** Queue effects the first time a board shows a lock, from the piece it showed just before. */
export function observeLock(canvas: HTMLCanvasElement, before: Shown | undefined, result: LockResult | null | undefined, topRow: number) {
  const sequence = result?.sequence ?? 0;
  const board = boards.get(canvas);
  if (!board) {
    boards.set(canvas, { sequence, effects: [], columns: 0, cssCell: 0 });
    return;
  }
  if (sequence === board.sequence) return;
  const fresh = sequence === board.sequence + 1;
  board.sequence = sequence;
  if (!fresh) { board.effects.length = 0; return; }
  if (!result || !before || style === "off" || reducedMotion?.matches || !canvas.parentElement || typeof requestAnimationFrame === "undefined") return;
  board.columns = before.board.length / ROWS;
  board.cssCell = canvas.clientWidth / board.columns;
  // a hold between frames means the shown piece is not the one that locked
  const y = before.piece === result.piece ? landingY(before) : null;
  const cells = y === null ? null : Array.from(MINOS[before.piece][before.rot & 3], (v, i) => v + (i % 2 ? y - topRow : before.x));
  const attack = style === "jstris" && result.rows.length ? result.attacks.reduce((sum, packet) => sum + packet.lines, 0) : 0;
  board.effects.push({ style, start: performance.now(), cells, fall: y === null ? 0 : y - before.y, rows: result.rows.map(row => row - topRow),
    // jstris+ shakes 1 + 5 px per attack line on 24 px cells
    shake: result.rows.length ? Math.min(1 + attack * 5, 50) * board.cssCell / 24 * clearShake : 0 });
  active.add(canvas);
  loop ||= requestAnimationFrame(tick);
}

function tick() {
  // same clock as the effect start times
  const now = performance.now();
  loop = 0;
  for (const canvas of active) {
    const board = boards.get(canvas)!;
    board.effects = canvas.isConnected && !reducedMotion?.matches
      ? board.effects.filter(effect => now - effect.start < EFFECT_MS[effect.style]) : [];
    draw(canvas, board, now);
    if (!board.effects.length) active.delete(canvas);
  }
  if (active.size) loop = requestAnimationFrame(tick);
}

function bounds(cells: number[]) {
  const xs = cells.filter((_, i) => i % 2 === 0), ys = cells.filter((_, i) => i % 2);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

function drawJstris(ctx: CanvasRenderingContext2D, { cells, rows, shake }: Effect, ms: number, cell: number, width: number) {
  const fx = jstrisFrame(ms);
  if (cells) {
    ctx.fillStyle = `rgba(255,255,255,${fx.flash})`;
    for (let i = 0; i < cells.length; i += 2) ctx.fillRect(cells[i] * cell, cells[i + 1] * cell, cell, cell);
    // the trail ends at the top of the piece's lowest row and narrows toward its middle
    const { left, right, bottom } = bounds(cells), spread = (right - left) * fx.trailSpread;
    const trail = ctx.createLinearGradient(0, 0, 0, bottom * cell);
    trail.addColorStop(0, "rgba(255,255,255,0)");
    trail.addColorStop(1, `rgba(255,255,255,${fx.trail})`);
    ctx.fillStyle = trail;
    ctx.fillRect((left + right - spread) / 2 * cell, 0, (spread + 1) * cell, bottom * cell);
  }
  const span = width / 2 * (1 - fx.bandParted);
  for (const row of rows) for (const [wall, gap] of [[0, span], [width, width - span]]) {
    const band = ctx.createLinearGradient(wall, 0, gap, 0);
    band.addColorStop(0, `rgba(255,255,255,${fx.band})`);
    band.addColorStop(1, "rgba(255,170,0,0)");
    ctx.fillStyle = band;
    ctx.fillRect(Math.min(wall, gap), row * cell, span, cell);
  }
  return shake * fx.shake;
}

function drawTechmino(ctx: CanvasRenderingContext2D, { cells, fall, rows }: Effect, ms: number, cell: number, width: number) {
  const fx = techminoFrame(ms);
  if (cells) {
    // the beam runs from under the piece where it was shown down to the top of where it landed
    const { left, right, top, bottom } = bounds(cells), span = right - left + 1;
    ctx.fillStyle = `rgba(255,255,255,${fx.beam})`;
    if (fall > bottom - top) ctx.fillRect((left + span * (1 - fx.beamWidth) / 2) * cell, (bottom - fall + 1) * cell,
      span * fx.beamWidth * cell, (top - bottom + fall) * cell);
    ctx.fillStyle = `rgba(255,255,255,${fx.wipe})`;
    for (let i = 0; i < cells.length && !rows.length; i += 2) ctx.fillRect((cells[i] + fx.wipeFrom) * cell, cells[i + 1] * cell, (fx.wipeTo - fx.wipeFrom) * cell, cell);
  }
  ctx.fillStyle = `rgba(255,255,255,${fx.clear})`;
  for (const row of rows) ctx.fillRect(width * (1 - fx.clearWidth) / 2, (row + (1 - fx.clear) / 2) * cell, width * fx.clearWidth, fx.clear * cell);
  return fall > 0 ? fx.bounce : 0;
}

function draw(canvas: HTMLCanvasElement, board: Board, now: number) {
  if (board.overlay?.previousElementSibling !== canvas) {
    board.overlay = Object.assign(canvas.ownerDocument.createElement("canvas"), { ariaHidden: "true" });
    board.overlay.style.pointerEvents = "none";
    canvas.after(board.overlay);
  }
  const overlay = board.overlay, ctx = overlay.getContext("2d")!;
  if (overlay.width !== canvas.width) overlay.width = canvas.width;
  if (overlay.height !== canvas.height) overlay.height = canvas.height;
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  if (overlay.style.translate !== canvas.style.translate) overlay.style.translate = canvas.style.translate;
  const cell = overlay.width / board.columns;
  let shake = 0, drop = 0;
  for (const effect of board.effects) {
    if (effect.style === "jstris") shake = drawJstris(ctx, effect, now - effect.start, cell, overlay.width) || shake;
    else drop = drawTechmino(ctx, effect, now - effect.start, cell, overlay.width) || drop;
  }
  // jstris+ jumps to a new offset every 60 hz frame, techmino draws twice its spring offset on 30 px cells
  const step = Math.floor(now / FRAME_MS), jump = (k: number) => Math.round((step * k % 1 * 2 - 1) * shake);
  canvas.parentElement?.style.setProperty("translate", shake >= .5 ? `${jump(.618)}px ${jump(.755)}px`
    : drop ? `0 ${(drop * 2 * board.cssCell / 30).toFixed(2)}px` : "");
}
