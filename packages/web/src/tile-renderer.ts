import { GARBAGE, MINOS, pieceEdges, type PieceId } from "@42tris/core";
import { fastSkins } from "./canvas-resolution";
import type { LoadedSkin } from "./skin-loader";
import { scaledTile } from "./tile-cache";
import { TETRIO_CONNECTION_ROWS, TETRIO_SKIN_ROWS } from "./tetrio-skins";

export const COLORS = ["", "#ef4444", "#f97316", "#eab308", "#22c55e", "#22d3ee", "#3b82f6", "#a855f7", "#6b7280", "#7dd3fc"];

export function skinFrame(skin: LoadedSkin, now = performance.now()): number {
  const ends = skin.animation?.frameEnds;
  if (ends) {
    const time = now % ends[ends.length - 1];
    for (let frame = 0; frame < ends.length; frame++) if (time < ends[frame]) return frame;
  }
  return skin.animation ? Math.floor(now * 60 / (1000 * skin.animation.delay)) % skin.animation.frames : 0;
}

const ICE_CRACK_PATHS: readonly (readonly (readonly number[])[])[] = [
  // Tier 1: hairline corner crack
  [[0.14, 0.12, 0.34, 0.30, 0.44, 0.25]],
  // Tier 2: branching diagonal fracture
  [[0.14, 0.12, 0.34, 0.30, 0.56, 0.48, 0.72, 0.66], [0.34, 0.30, 0.24, 0.54], [0.56, 0.48, 0.76, 0.34]],
  // Tier 3: shattered web
  [
    [0.14, 0.12, 0.34, 0.30, 0.56, 0.48, 0.84, 0.78],
    [0.34, 0.30, 0.22, 0.58, 0.14, 0.84],
    [0.56, 0.48, 0.78, 0.28, 0.88, 0.14],
    [0.46, 0.40, 0.42, 0.74, 0.58, 0.90],
  ],
];

export function drawIceTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  col: number,
  row: number,
  hp: number,
  maxHp: number,
  skin?: LoadedSkin,
  frame = skin ? skinFrame(skin) : 0,
  sharp = !fastSkins,
  flash = false,
) {
  drawTile(ctx, GARBAGE, x, y, size, skin, 0, false, frame, sharp);
  const prevStroke = ctx.strokeStyle;
  const prevWidth = ctx.lineWidth;

  ctx.fillStyle = flash ? "rgba(185, 245, 255, 0.65)" : "rgba(110, 215, 255, 0.44)";
  ctx.fillRect(x, y, size, size);

  ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
  ctx.fillRect(x, y, size, Math.max(1, Math.round(size * 0.16)));
  ctx.fillRect(x, y, Math.max(1, Math.round(size * 0.12)), size);

  ctx.strokeStyle = "rgba(215, 248, 255, 0.65)";
  ctx.lineWidth = Math.max(1, size * 0.05);
  ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);

  if (hp < maxHp && maxHp > 0) {
    const tier = Math.max(1, Math.min(3, Math.ceil(((maxHp - hp) / maxHp) * 3)));
    const lines = ICE_CRACK_PATHS[tier - 1];
    const flipX = (col & 1) !== 0;
    const flipY = (((col >> 1) ^ row) & 1) !== 0;
    const shift = ((col % 3) - 1) * 0.04;
    const mapX = (u: number) => x + ((flipX ? 1 - u : u) + shift * 0.5) * size;
    const mapY = (v: number) => y + (flipY ? 1 - v : v) * size;
    const shadowOffset = Math.max(0.5, size * 0.03);

    const trace = (offset: number) => {
      ctx.beginPath();
      for (const poly of lines) {
        ctx.moveTo(mapX(poly[0]) + offset, mapY(poly[1]) + offset);
        for (let i = 2; i < poly.length; i += 2) {
          ctx.lineTo(mapX(poly[i]) + offset, mapY(poly[i + 1]) + offset);
        }
      }
      ctx.stroke();
    };

    ctx.strokeStyle = "rgba(12, 42, 74, 0.78)";
    ctx.lineWidth = Math.max(1.5, size * 0.09);
    trace(shadowOffset);

    ctx.strokeStyle = "rgba(235, 252, 255, 0.94)";
    ctx.lineWidth = Math.max(1, size * 0.05);
    trace(0);
  }

  ctx.strokeStyle = prevStroke;
  ctx.lineWidth = prevWidth;
}

export function drawTile(ctx: CanvasRenderingContext2D, id: number, x: number, y: number,
  size: number, skin?: LoadedSkin, connections = 0, ghost = false, frame = skin ? skinFrame(skin) : 0, sharp = !fastSkins) {
  // without the skin's own ghost, ghosts stay flat colors
  if (skin && (!ghost || skin.ghost) && id >= 1 && id <= 8) {
    const row = skin.connected ? TETRIO_CONNECTION_ROWS[connections]
      : skin.def.join ? (connections & 8 ? skin.def.join.joined : skin.def.join.open) : 0;
    const columns = skin.tiles ? skin.image.width / skin.tile : 9;
    // sheets keep the jstris order: garbage, ghost, then Z to T
    const slot = skin.tiles ? skin.tiles[(frame * TETRIO_SKIN_ROWS + row) * 9 + (ghost ? 8 : id - 1)]
      : row * 9 + (ghost ? 1 : (id + 1) % 9);
    const sx = slot % columns * skin.tile, sy = Math.floor(slot / columns) * skin.tile;
    const cached = sharp ? scaledTile(ctx, skin, size, slot, sx, sy) : undefined;
    if (ctx.imageSmoothingEnabled === sharp) ctx.imageSmoothingEnabled = !sharp;
    if (cached) ctx.drawImage(cached.page.bitmap ?? cached.page.ctx.canvas, cached.x, cached.y, size, size, x, y, size, size);
    else ctx.drawImage(skin.image, sx, sy, skin.tile, skin.tile, x, y, size, size);
  } else {
    ctx.fillStyle = COLORS[id];
    ctx.fillRect(x, y, size, size);
  }
}

export function connectionMask(edges: number): number {
  const top = edges & 8, right = edges & 4, bottom = edges & 2, left = edges & 1;
  let mask = edges & 15;
  if (top && right && !(edges & 16) || right && bottom && !(edges & 32)
    || bottom && left && !(edges & 64) || left && top && !(edges & 128)) mask |= 16;
  return mask;
}

export function pieceConnections(minos: ArrayLike<number>, index: number): number {
  return connectionMask(pieceEdges(minos, index));
}

export function previewLayout(piece: PieceId, width: number, height: number, cell: number, rotation = 0) {
  const minos = MINOS[piece][rotation];
  let minX = 4, maxX = 0, minY = 4, maxY = 0;
  for (let i = 0; i < 8; i += 2) {
    minX = Math.min(minX, minos[i]); maxX = Math.max(maxX, minos[i]);
    minY = Math.min(minY, minos[i + 1]); maxY = Math.max(maxY, minos[i + 1]);
  }
  return { x: Math.round((width - (maxX - minX + 1) * cell) / 2) - minX * cell,
    y: Math.round((height - (maxY - minY + 1) * cell) / 2) - minY * cell };
}

export function drawPiecePreview(ctx: CanvasRenderingContext2D, piece: PieceId, cell: number,
  width: number, height: number, offsetY = 0, skin?: LoadedSkin, frame = skin ? skinFrame(skin) : 0, rotation = 0) {
  const minos = MINOS[piece][rotation];
  const offset = previewLayout(piece, width, height, cell, rotation);
  for (let i = 0; i < 8; i += 2) {
    const x = offset.x + minos[i] * cell, y = offsetY + offset.y + minos[i + 1] * cell;
    drawTile(ctx, piece, x, y, cell, skin, pieceConnections(minos, i), false, frame);
    if (!skin) {
      ctx.strokeStyle = "#333";
      ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
    }
  }
}
