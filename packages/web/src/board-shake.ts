import { Input, type InputId } from "@42tris/core";
import type { GameDisplay } from "./game-display";

const durationMs = 160;
const maxOffsetPx = 6;

export class BoardShake {
  private identity: unknown;
  private sequence = 0;
  private garbage = 0;
  private startedAt = -Infinity;
  private direction = 1;

  observe(game: Pick<GameDisplay, "lastClear" | "paused">, identity: unknown, now: number, garbage: number, input?: InputId) {
    const sequence = game.lastClear?.sequence ?? 0;
    const garbageLanded = garbage > this.garbage;
    const hardDropped = input === Input.HardDrop && sequence > this.sequence;
    if (identity !== this.identity || sequence < this.sequence) {
      this.startedAt = -Infinity;
    } else if (!game.paused && (garbageLanded || hardDropped)) {
      this.startedAt = now;
      this.direction = garbageLanded ? -1 : 1;
    }
    this.identity = identity;
    this.sequence = sequence;
    this.garbage = garbage;
  }

  offset(now: number, strength: number): number {
    const progress = Math.max(0, now - this.startedAt) / durationMs;
    if (strength === 0 || progress >= 1) return 0;
    const amplitude = this.direction * maxOffsetPx * strength / 100;
    return amplitude * (1 - progress) ** 2 * Math.cos(3 * Math.PI * progress);
  }
}
