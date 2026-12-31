import { iceRowCount, ROWS } from "./board";
import { Game, type LockResult, type PlacementSettlement, type SettlementEffect } from "./game";
import { DEFAULT_HANDLING, FRAME_MS, type Handling } from "./handling";
import type { FinesseStats } from "./finesse";
import { LEAGUE_LOCK } from "./lock-profile";
import { GARBAGE, ICE, Piece } from "./pieces";
import { Rng } from "./rng";
import type { ClearStats } from "./rules";

export const MARATHON_PLUS_VERSION = "42tris-marathon-plus-v5";
export const MARATHON_WIDTH = 10;
export const MARATHON_BASE_G = 0.02;
export const MARATHON_OPENING_LINES = 4;
export const MARATHON_MAX_G = 3.0;
export const MARATHON_GARBAGE_CAP = 8;
export const MARATHON_GARBAGE_TRAVEL_FRAMES = 20;
export const ICE_ROW_MAX_HP = 6;
export const MARATHON_BEYOND_METERS = 2500;
export const MARATHON_CONTACT_B2B = 37;

// TETR.IO Quick Play targeting grace decay interval (seconds per 1 grace point) by QP tier 1..10.
export const QP_GRACE_DECAY_SEC = [0, 4.8, 3.9, 2.1, 1.4, 1.3, 0.9, 0.6, 0.4, 0.3, 0.2] as const;

// Exponentially weighted attack and clear rates. Use simulation frames, including
// between locks, so slowing down eases pressure without losing earned points.
const PACE_FRAMES = 20 * 60;
const RESPONSE_FRAMES = 4 * 60;
export const FIRST_FROST_METERS = 260;
const CLEAN_ICE_ROWS = 4;
const FROST_WARNING_FRAMES = 10 * 60;

const PACKET_SIZES_EARLY = [2, 2, 2, 3, 3, 4] as const;
const PACKET_SIZES_MID = [1, 2, 2, 3, 4, 4, 5, 6] as const;
const PACKET_SIZES_HIGH = [2, 3, 4, 4, 5, 6, 7, 8] as const;
const PACKET_SIZES_END = [3, 4, 5, 6, 7, 8, 10, 12] as const;

const GRADE_THRESHOLDS: readonly (readonly [number, string])[] = [
  [2600, "X+"], [2200, "X"], [1800, "U"],
  [1600, "SS"], [1450, "S+"], [1300, "S"], [1150, "S-"], [1000, "A+"],
  [900, "A"], [800, "A-"], [700, "B+"], [600, "B"], [500, "B-"],
  [400, "C+"], [300, "C"], [200, "C-"], [100, "D+"], [0, "D"],
];

export type MarathonGarbagePhase = "travel" | "caution" | "danger" | "spawn";

const PHASE_PRIORITY: Record<MarathonGarbagePhase, number> = {
  travel: 0,
  caution: 1,
  danger: 2,
  spawn: 3,
};

export interface MarathonGarbagePacket {
  id: number;
  lines: number;
  status: MarathonGarbagePhase;
  phaseFrames: number;
  framesInStatus: number;
}

export interface MarathonWindupChunk {
  id: number;
  lines: number;
  triggerFrame: number;
}

export interface MarathonHudState {
  readonly meters: number;
  readonly level: number;
  readonly stage: number;
  readonly grade: string;
  readonly gravityG: number;
  readonly gravityMs: number;
  readonly pendingGarbage: number;
  readonly pendingPhase: MarathonGarbagePhase;
  readonly windupActive: boolean;
  readonly windupChunks: number;
  readonly iceHp: readonly number[];
  readonly frostEnabled: boolean;
  readonly frostCountdownSec: number | null;
  readonly targetingGrace: number;
  readonly sent: number;
  readonly canceled: number;
  readonly received: number;
  readonly iceShattered: number;
  readonly iceDamaged: number;
  readonly maxB2b: number;
  readonly maxCombo: number;
  readonly refreezeFlash: boolean;
  readonly callout: string | null;
  readonly frostWaves: number;
  readonly windupCount: number;
  readonly gradeUps: number;
}

export interface MarathonReplayState {
  readonly meters: number;
  readonly version: typeof MARATHON_PLUS_VERSION;
  readonly seed: number;
  readonly frame: number;
  readonly lastTickMs: number;
  readonly levelProgress: number;
  readonly highestStage: number;
  readonly highestGradeIndex: number;
  readonly directorRng: number;
  readonly holeRng: number;
  readonly gravityG: number;
  readonly recentPace: number;
  readonly incomingApm: number;
  readonly attackBudget: number;
  readonly nextPacketTarget: number;
  readonly nextPacketThreshold: number;
  readonly nextPacketId: number;
  readonly nextWindupId: number;
  readonly windupWaitUntil: number;
  readonly targetingGrace: number;
  readonly lastAttackFrame: number;
  readonly isDanger: boolean;
  readonly currentHole: number | null;
  readonly lastFrostHole: number | null;
  readonly queue: readonly MarathonGarbagePacket[];
  readonly windupChunks: readonly MarathonWindupChunk[];
  readonly iceHp: readonly number[];
  readonly nextFrostFrame: number | null;
  readonly lastFrostFrame: number | null;
  readonly lastFrostLevel: number;
  readonly lastFrostLines: number;
  readonly lastIceDamageFrame: number;
  readonly lastRefreezeFrame: number | null;
  readonly sent: number;
  readonly canceled: number;
  readonly received: number;
  readonly iceShattered: number;
  readonly iceDamaged: number;
  readonly maxB2b: number;
  readonly maxCombo: number;
  readonly contactMeters: number | null;
  readonly tSpinDoubles: number;
  readonly quads: number;
  readonly frostWaves: number;
  readonly windupCount: number;
  readonly gradeUps: number;
  readonly calloutText: string | null;
  readonly calloutFrames: number;
}

export interface MarathonResult {
  readonly meters: number;
  readonly elapsedMs: number;
  readonly level: number;
  readonly stage: number;
  readonly grade: string;
  readonly stats: Readonly<ClearStats>;
  readonly finesse: Readonly<FinesseStats>;
  readonly sent: number;
  readonly canceled: number;
  readonly received: number;
  readonly iceShattered: number;
  readonly maxB2b: number;
  readonly maxCombo: number;
  readonly contactMeters: number | null;
  readonly tSpinDoubles: number;
  readonly quads: number;
}

export function marathonGrade(level: number): string {
  for (const [minLevel, label] of GRADE_THRESHOLDS) {
    if (level >= minLevel) return label;
  }
  return "D";
}

function gradeIndex(level: number): number {
  for (let i = 0; i < GRADE_THRESHOLDS.length; i++) {
    if (level >= GRADE_THRESHOLDS[i][0]) return GRADE_THRESHOLDS.length - 1 - i;
  }
  return 0;
}

function rngFloat(rng: Rng): number {
  return rng.next() / 4294967296;
}

function packetSizesForStage(stage: number): readonly number[] {
  if (stage === 1) return [2];
  if (stage === 2) return PACKET_SIZES_EARLY;
  if (stage <= 5) return PACKET_SIZES_MID;
  if (stage <= 8) return PACKET_SIZES_HIGH;
  return PACKET_SIZES_END;
}

export function qpParamsForStage(effectiveStage: number, targetingGrace: number) {
  const qpTier = Math.max(1, Math.min(10, effectiveStage));
  let baseInner: number;
  let baseChange: number;
  if (effectiveStage <= 1) {
    baseInner = 0;
    baseChange = 0;
  } else if (effectiveStage === 2) {
    baseInner = 0;
    baseChange = 0.075;
  } else {
    const messinessTier = Math.min(10, effectiveStage - 2);
    baseInner = 0.03 * messinessTier;
    baseChange = 2.5 * baseInner;
  }
  const messinessInner = Math.max(0, baseInner - 0.015 * targetingGrace);
  const messinessChange = Math.max(0, baseChange - 0.0375 * targetingGrace);
  const messinessCenter = baseInner <= 0.15 && effectiveStage <= 6;
  const garbageFavor = 33 - 3 * qpTier;
  const phaseFrames = 165 - 15 * qpTier;
  return { qpTier, messinessInner, messinessChange, messinessCenter, garbageFavor, phaseFrames };
}

// Indexed by the combo counter, starting at zero on the first consecutive clear.
const COMBO_METERS = [0, 1, 1, 2, 2, 3, 3, 3, 4, 4, 4, 5] as const;

function placementMeters({ rows, stats }: LockResult): number {
  if (!rows.length) return 1; // An empty lock can still have an active B2B chain.
  const base = stats.chainLength === 0 ? 1 + rows.length : stats.chainLength === 1 ? 7 : 9;
  return base + COMBO_METERS[Math.min(stats.combo, COMBO_METERS.length - 1)];
}

/** Deterministic singleplayer Marathon+ simulation engine paired with a core Game. */
export class MarathonPlusEngine {
  readonly version = MARATHON_PLUS_VERSION;
  readonly game: Game;

  private frame = 0;
  private lastTickMs = 0;
  private levelProgress = 0;
  private meters = 0;
  private gravityG = MARATHON_BASE_G;
  private recentPace = 0;
  private incomingApm = 0;
  private highestGradeIndex = 0;

  private directorRng: Rng;
  private holeRng: Rng;
  private attackBudget = 0;
  private nextPacketTarget = 1;
  private nextPacketThreshold = 1;
  private nextPacketId = 0;
  private nextWindupId = 0;
  private windupWaitUntil = 0;
  private targetingGrace = 0;
  private lastAttackFrame = 0;
  private isDanger = false;
  private currentHole: number | null = null;
  private lastFrostHole: number | null = null;

  private queue: MarathonGarbagePacket[] = [];
  private windupChunks: MarathonWindupChunk[] = [];
  private iceHp: number[] = [];
  private nextFrostFrame: number | null = null;
  private lastFrostFrame: number | null = null;
  private lastFrostLevel = 0;
  private lastFrostLines = 0;
  private lastIceDamageFrame = 0;
  private lastRefreezeFrame: number | null = null;

  private sent = 0;
  private canceled = 0;
  private received = 0;
  private iceShattered = 0;
  private iceDamaged = 0;
  private contactMeters: number | null = null;
  private maxB2b = 0;
  private maxCombo = 0;
  private tSpinDoubles = 0;
  private quads = 0;

  private frostWaves = 0;
  private windupCount = 0;
  private gradeUps = 0;
  private calloutText: string | null = null;
  private calloutFrames = 0;

  constructor(readonly seed: number, handling: Handling = DEFAULT_HANDLING) {
    const s = seed | 0;
    this.directorRng = new Rng(s ^ 0x51f15e1d);
    this.holeRng = new Rng(s ^ 0x2c1b3c6d);
    this.scheduleNextPacket(1);
    this.game = new Game(
      seed,
      FRAME_MS / MARATHON_BASE_G,
      5,
      handling,
      0,
      placement => this.settle(placement),
      LEAGUE_LOCK,
      MARATHON_WIDTH,
    );
  }

  get nextFrameAtMs(): number {
    if (this.game.topOut || this.game.paused || this.game.starting) {
      return Infinity;
    }
    return (this.frame + 1) * FRAME_MS;
  }

  private get level(): number {
    return Math.floor(this.levelProgress);
  }

  private levelStage(): number {
    return Math.floor(this.level / 100) + 1;
  }

  // Packet size, hole changes and shorter warnings progress every three stages.
  private garbageTier(): number {
    return Math.min(10, Math.floor(this.level / 300) + 1);
  }

  private setCallout(text: string, frames: number): void {
    this.calloutText = text;
    this.calloutFrames = frames;
  }

  private scheduleNextPacket(stage: number): void {
    const table = packetSizesForStage(stage);
    this.nextPacketTarget = table[this.directorRng.nextBelow(table.length)];
    this.nextPacketThreshold = this.nextPacketTarget * (0.8 + 0.4 * rngFloat(this.directorRng));
  }

  private admitPacket(lines: number, phaseFrames: number): void {
    if (lines <= 0) return;
    this.queue.push({
      id: ++this.nextPacketId,
      lines,
      status: "travel",
      phaseFrames,
      framesInStatus: 0,
    });
    this.targetingGrace = Math.min(18, this.targetingGrace + lines);
    this.lastAttackFrame = this.frame;
  }

  private enqueueAttack(lines: number, phaseFrames: number): void {
    if (lines <= 0) return;
    if (lines < 8) {
      this.admitPacket(lines, phaseFrames);
      return;
    }
    // Split 8+ line spikes into up to 4 staggered windup waves (cap 16 lines per burst; excess is discarded).
    const chunks: number[] = [];
    for (let left = Math.min(lines, 16); left > 0; left -= 4) {
      chunks.push(Math.min(4, left));
    }
    const startFrame = Math.max(this.frame, this.windupWaitUntil);
    for (let i = 0; i < chunks.length; i++) {
      this.windupChunks.push({
        id: ++this.nextWindupId,
        lines: chunks[i],
        triggerFrame: startFrame + 60 + 30 * i,
      });
    }
    this.windupWaitUntil = startFrame + 120 + 30 * chunks.length;
    this.windupCount++;
    this.setCallout("INCOMING SPIKE!", 90);
  }

  private rerollHole(board: Uint8Array, width: number, messinessCenter: boolean, garbageFavor: number): number {
    const ice = iceRowCount(board, width);
    const playableRows = ROWS - ice;
    let garbageHole = -1;
    for (let y = playableRows - 1; y >= 0; y--) {
      const start = y * width;
      let firstEmpty = -1;
      let hasGarbage = false;
      for (let x = 0; x < width; x++) {
        const cell = board[start + x];
        if (firstEmpty === -1 && cell === 0) firstEmpty = x;
        if (cell === GARBAGE) hasGarbage = true;
      }
      if (firstEmpty !== -1) {
        if (hasGarbage) garbageHole = firstEmpty;
        break;
      }
    }
    const ranked: { col: number; score: number; cumul: number }[] = [];
    for (let col = 0; col < width; col++) {
      let score = 0.1 * rngFloat(this.holeRng);
      for (let y = 0; y < playableRows; y++) {
        if (board[y * width + col] !== 0) {
          const height = playableRows - y;
          const dist = garbageHole === -1 ? 0 : Math.abs(col - garbageHole);
          score += height + 5 * dist;
          break;
        }
      }
      ranked.push({ col, score, cumul: 0 });
    }
    ranked.sort((a, b) => a.score - b.score);
    const margin = messinessCenter ? Math.round(width / 5) : 0;
    const span = Math.max(1, width - 1);
    let total = 0;
    for (let s = 0; s < ranked.length; s++) {
      let w = Math.max(0, 10 + garbageFavor + s * ((20 - 2 * (10 + garbageFavor)) / span));
      if (messinessCenter && (ranked[s].col < margin || ranked[s].col >= width - margin)) w = 0;
      total += w;
      ranked[s].cumul = total;
    }
    if (total > 0) {
      const pick = rngFloat(this.holeRng) * total;
      for (let s = 0; s < ranked.length; s++) {
        if (ranked[s].cumul > 0 && pick <= ranked[s].cumul) {
          this.currentHole = ranked[s].col;
          return this.currentHole;
        }
      }
    }
    const fallback = margin + this.holeRng.nextBelow(Math.max(1, width - 2 * margin));
    this.currentHole = fallback;
    return fallback;
  }

  private pickFrostHole(width: number, messinessCenter: boolean): number {
    const margin = messinessCenter ? Math.round(width / 5) : 0;
    const span = Math.max(1, width - 2 * margin);
    const excludeLast = span > 1 && this.lastFrostHole !== null
      && this.lastFrostHole >= margin && this.lastFrostHole < width - margin;
    let hole = margin + this.holeRng.nextBelow(excludeLast ? span - 1 : span);
    // Keep the shared RNG in step with ordinary garbage. Count shattered rows
    // too, so clearing the opening well doesn't start another clean stretch.
    if (this.lastFrostHole !== null && this.iceShattered + this.iceHp.length < CLEAN_ICE_ROWS) {
      return this.lastFrostHole;
    }
    if (excludeLast && hole >= this.lastFrostHole!) hole++;
    this.lastFrostHole = hole;
    return hole;
  }

  private computeIceDamage(result: LockResult): number {
    const lines = result.rows.length;
    if (lines === 0) return 0;
    // A positive chain after a line clear includes the first qualifying clear.
    if (result.stats.chainLength > 0) return ICE_ROW_MAX_HP;
    const surgeLines = result.attacks.reduce((sum, a) => sum + (a.kind === "surge" ? a.lines : 0), 0);
    return lines + Math.ceil(surgeLines / 2);
  }

  private pendingLines(): number {
    let total = 0;
    for (const packet of this.queue) total += packet.lines;
    return total;
  }

  private checkMilestones(): void {
    const gIdx = gradeIndex(this.level);
    if (gIdx > this.highestGradeIndex) {
      this.highestGradeIndex = gIdx;
      this.gradeUps++;
    }
  }

  settle(placement: PlacementSettlement): SettlementEffect {
    const { result } = placement;
    const tier = this.garbageTier();
    const { messinessInner, messinessChange, messinessCenter, garbageFavor } = qpParamsForStage(tier, this.targetingGrace);

    this.meters += placementMeters(result);
    // A previous peak that broke before Beyond doesn't count. A chain carried in does.
    if (this.contactMeters === null && this.meters >= MARATHON_BEYOND_METERS && result.stats.b2b >= MARATHON_CONTACT_B2B) {
      this.contactMeters = this.meters;
    }
    if (result.stats.b2b > this.maxB2b) this.maxB2b = result.stats.b2b;
    if (result.stats.combo > this.maxCombo) this.maxCombo = result.stats.combo;
    if (result.piece === Piece.T && result.spin === "full" && result.rows.length === 2) this.tSpinDoubles++;
    if (result.rows.length === 4) this.quads++;

    let placementCanceled = 0;
    let placementNetSent = 0;

    for (const attack of result.attacks) {
      const bonus = result.stats.pieces <= 14 && this.pendingLines() >= this.sent ? attack.lines : 0;
      let normal = attack.lines;
      let extra = bonus;
      while (this.queue.length > 0 && normal + extra > 0) {
        const packet = this.queue[0];
        const spent = Math.min(packet.lines, normal + extra);
        const spentNormal = Math.min(spent, normal);
        normal -= spentNormal;
        extra -= spent - spentNormal;
        packet.lines -= spent;
        placementCanceled += spent;
        if (packet.lines === 0) {
          this.queue.shift();
        }
      }
      if (normal > 0) placementNetSent += normal;
    }

    this.canceled += placementCanceled;
    this.sent += placementNetSent;

    const hitIce = placement.hitIce ?? [];
    const removeIceRows: number[] = [];
    if (hitIce.length > 0 && this.iceHp.length > 0) {
      const damage = this.computeIceDamage(result);
      const removedSet = new Set<number>();
      for (const idx of hitIce) {
        if (idx >= 0 && idx < this.iceHp.length) {
          this.iceHp[idx] -= damage;
          if (damage > 0 && this.iceHp[idx] > 0) this.iceDamaged++;
          if (this.iceHp[idx] <= 0 && !removedSet.has(idx)) {
            removedSet.add(idx);
            removeIceRows.push(idx);
          }
        }
      }
      removeIceRows.sort((a, b) => a - b);
      for (let i = removeIceRows.length - 1; i >= 0; i--) {
        this.iceHp.splice(removeIceRows[i], 1);
      }
      this.iceShattered += removeIceRows.length;
      this.lastIceDamageFrame = this.frame;
    }

    // Count attack before cancellation so sending and blocking advance equally.
    const generatedAttack = result.attacks.reduce((sum, attack) => sum + attack.lines, 0);
    const miniSpinBonus = result.rows.length > 0 && result.spin === "mini" ? 4 : 0;
    this.levelProgress += result.rows.length + 4 * generatedAttack + miniSpinBonus + 10 * removeIceRows.length;
    // A single surge or all clear earns full points without setting the pace
    // of the whole run. Even isolated singles count when no attack is produced.
    this.recentPace += (0.6 * Math.min(generatedAttack, 6) + 0.08 * result.rows.length) * 3600 / PACE_FRAMES;
    this.checkMilestones();

    const holes: number[] = [];
    if (result.rows.length === 0) {
      const board = this.game.board;
      const width = this.game.width;
      const riseCap = Math.min(MARATHON_GARBAGE_CAP, 2 * tier);
      for (let i = 0; i < this.queue.length && holes.length < riseCap;) {
        const packet = this.queue[i];
        if (packet.status !== "spawn") {
          i++;
          continue;
        }
        while (packet.lines > 0 && holes.length < riseCap) {
          if (this.currentHole === null || rngFloat(this.holeRng) < messinessInner) {
            this.rerollHole(board, width, messinessCenter, garbageFavor);
          }
          holes.push(this.currentHole!);
          packet.lines--;
          if (packet.lines === 0) {
            this.queue.splice(i, 1);
            if (rngFloat(this.holeRng) < messinessChange) this.currentHole = null;
          }
        }
      }
      this.received += holes.length;
    }

    return { holes, removeIceRows };
  }

  stepFrame(atMs: number): void {
    const game = this.game;
    if (game.topOut || game.paused || game.starting) return;

    this.frame++;
    this.lastTickMs = atMs;
    if (this.calloutFrames > 0) {
      this.calloutFrames--;
      if (this.calloutFrames === 0) this.calloutText = null;
    }

    const tier = this.garbageTier();
    const lines = game.stats.lines;

    // Ease toward the earned speed, even when a large clear skips a grade.
    const targetG = Math.min(MARATHON_MAX_G, MARATHON_BASE_G + this.level / 40000 + this.level ** 2 / 1e7);
    this.gravityG += (targetG - this.gravityG) / RESPONSE_FRAMES;
    game.setGravity(FRAME_MS / this.gravityG);

    // 2. Check danger status every 15 frames (top 5 visible rows + hidden buffer, excluding ice).
    if (this.frame % 15 === 0) {
      const width = game.width;
      const checkEnd = 25 * width;
      let danger = false;
      for (let idx = 0; idx < checkEnd; idx++) {
        const cell = game.board[idx];
        if (cell !== 0 && cell !== ICE) {
          // Any non-empty non-ICE cell in rows 0..24 triggers danger.
          danger = true;
          break;
        }
      }
      this.isDanger = danger;
    }

    // 3. Advance incoming queue status timers.
    for (const packet of this.queue) {
      if (packet.status === "spawn") continue;
      packet.framesInStatus++;
      if (packet.status === "travel" && packet.framesInStatus >= MARATHON_GARBAGE_TRAVEL_FRAMES) {
        packet.status = "caution";
        packet.framesInStatus = 0;
      } else if (packet.status === "caution" && packet.framesInStatus >= packet.phaseFrames) {
        packet.status = "danger";
        packet.framesInStatus = 0;
      } else if (packet.status === "danger" && packet.framesInStatus >= packet.phaseFrames) {
        packet.status = "spawn";
        packet.framesInStatus = 0;
      }
    }

    // 4. Decay targeting grace using exact QP tier table.
    const { qpTier, messinessCenter, phaseFrames: basePhaseFrames } = qpParamsForStage(tier, this.targetingGrace);
    const phaseFrames = Math.max(60, basePhaseFrames);
    const decayFrames = Math.round(60 * QP_GRACE_DECAY_SEC[qpTier]);
    if (this.targetingGrace > 0 && this.frame >= this.lastAttackFrame + decayFrames) {
      this.targetingGrace--;
      this.lastAttackFrame = this.frame;
    }

    // 5. Trigger scheduled windup chunks whose countdown elapsed.
    for (let i = 0; i < this.windupChunks.length;) {
      if (this.frame >= this.windupChunks[i].triggerFrame) {
        const chunk = this.windupChunks.splice(i, 1)[0];
        this.admitPacket(chunk.lines, phaseFrames);
      } else {
        i++;
      }
    }

    // No budget accrues before the opening clears or while a full packet
    // would overflow the queue. Recovery never creates a catch-up burst.
    if (lines >= MARATHON_OPENING_LINES) {
      const targetApm = Math.min(110, 3 + this.level / 100 + this.recentPace);
      this.incomingApm += (targetApm - this.incomingApm) / RESPONSE_FRAMES;
      const queueCap = Math.min(12, 2 + 2 * tier);
      const reserved = this.windupChunks.reduce((sum, chunk) => sum + chunk.lines, 0);
      if (this.pendingLines() + reserved + this.nextPacketTarget <= queueCap) {
        const graceFactor = Math.max(0.25, 1 - 0.045 * this.targetingGrace);
        this.attackBudget += this.incomingApm / 3600 * graceFactor * (this.isDanger ? 0.35 : 1);
        if (this.attackBudget >= this.nextPacketThreshold) {
          this.attackBudget -= this.nextPacketThreshold;
          this.enqueueAttack(this.nextPacketTarget, phaseFrames);
          this.scheduleNextPacket(tier);
        }
      }
    }
    this.recentPace *= 1 - 1 / PACE_FRAMES;

    // Every wave needs new progress. Cooldowns limit frequency, never unlock
    // waves on their own. Once warned, a wave keeps its advertised deadline.
    if (this.nextFrostFrame === null) {
      const earned = this.lastFrostFrame === null ? this.meters >= FIRST_FROST_METERS
        : this.level - this.lastFrostLevel >= 180 || lines - this.lastFrostLines >= 20;
      const interval = (50 - 2 * (tier - 1)) * 60;
      const ready = this.lastFrostFrame === null || this.frame + FROST_WARNING_FRAMES >= this.lastFrostFrame + interval;
      if (earned && ready && !this.isDanger) {
        this.nextFrostFrame = this.frame + FROST_WARNING_FRAMES;
        this.setCallout("FROST APPROACHING", 120);
      }
    } else if (this.frame >= this.nextFrostFrame) {
      const rowsToPush = this.frostWaves > 0 && this.level >= 1500 ? 2 : 1;
      const frostHole = this.pickFrostHole(game.width, messinessCenter);
      game.pushIceRows(Array.from({ length: rowsToPush }, () => frostHole));
      for (let i = 0; i < rowsToPush; i++) this.iceHp.push(ICE_ROW_MAX_HP);
      const boardIce = iceRowCount(game.board, game.width);
      while (this.iceHp.length > boardIce) this.iceHp.shift();
      if (game.topOut) return;
      this.nextFrostFrame = null;
      this.lastFrostFrame = this.frame;
      this.lastFrostLevel = this.level;
      this.lastFrostLines = lines;
      this.lastIceDamageFrame = this.frame;
      this.frostWaves++;
      this.setCallout(`FROST WAVE +${rowsToPush} ICE`, 90);
    }

    const damagedIdx = this.iceHp.findIndex(hp => hp < ICE_ROW_MAX_HP);
    if (tier >= 8 && damagedIdx !== -1) {
      const refreezeFrames = tier >= 10 ? 360 : 480;
      if (this.frame >= this.lastIceDamageFrame + refreezeFrames) {
        this.iceHp[damagedIdx] = Math.min(ICE_ROW_MAX_HP, this.iceHp[damagedIdx] + 1);
        this.lastIceDamageFrame = this.frame;
        this.lastRefreezeFrame = this.frame;
        this.setCallout("ICE RE-FROZEN!", 60);
      }
    }
  }

  hud(): MarathonHudState {
    const level = this.level;
    const stage = this.levelStage();
    let pendingGarbage = 0;
    let pendingPhase: MarathonGarbagePhase = "travel";
    for (const packet of this.queue) {
      pendingGarbage += packet.lines;
      if (PHASE_PRIORITY[packet.status] > PHASE_PRIORITY[pendingPhase]) pendingPhase = packet.status;
    }
    const gravityG = this.gravityG;
    const gravityMs = this.game.gravity;
    return {
      meters: this.meters,
      level,
      stage,
      grade: marathonGrade(level),
      gravityG,
      gravityMs,
      pendingGarbage,
      pendingPhase,
      windupActive: this.windupChunks.length > 0,
      windupChunks: this.windupChunks.length,
      iceHp: [...this.iceHp],
      frostEnabled: this.nextFrostFrame !== null || this.frostWaves > 0,
      frostCountdownSec: this.nextFrostFrame === null ? null : Math.max(0, (this.nextFrostFrame - this.frame) / 60),
      targetingGrace: this.targetingGrace,
      sent: this.sent,
      canceled: this.canceled,
      received: this.received,
      iceShattered: this.iceShattered,
      iceDamaged: this.iceDamaged,
      maxB2b: this.maxB2b,
      maxCombo: this.maxCombo,
      refreezeFlash: this.lastRefreezeFrame !== null && this.frame - this.lastRefreezeFrame < 24,
      callout: this.calloutFrames > 0 ? this.calloutText : null,
      frostWaves: this.frostWaves,
      windupCount: this.windupCount,
      gradeUps: this.gradeUps,
    };
  }

  replayState(): MarathonReplayState {
    return {
      meters: this.meters,
      version: this.version,
      seed: this.seed,
      frame: this.frame,
      lastTickMs: this.lastTickMs,
      levelProgress: this.levelProgress,
      highestStage: this.levelStage(),
      gravityG: this.gravityG,
      recentPace: this.recentPace,
      incomingApm: this.incomingApm,
      highestGradeIndex: this.highestGradeIndex,
      directorRng: this.directorRng.save(),
      holeRng: this.holeRng.save(),
      attackBudget: this.attackBudget,
      nextPacketTarget: this.nextPacketTarget,
      nextPacketThreshold: this.nextPacketThreshold,
      nextPacketId: this.nextPacketId,
      nextWindupId: this.nextWindupId,
      windupWaitUntil: this.windupWaitUntil,
      targetingGrace: this.targetingGrace,
      lastAttackFrame: this.lastAttackFrame,
      isDanger: this.isDanger,
      currentHole: this.currentHole,
      lastFrostHole: this.lastFrostHole,
      queue: this.queue.map(p => ({ ...p })),
      windupChunks: this.windupChunks.map(w => ({ ...w })),
      iceHp: [...this.iceHp],
      nextFrostFrame: this.nextFrostFrame,
      lastFrostFrame: this.lastFrostFrame,
      lastFrostLevel: this.lastFrostLevel,
      lastFrostLines: this.lastFrostLines,
      lastIceDamageFrame: this.lastIceDamageFrame,
      lastRefreezeFrame: this.lastRefreezeFrame,
      sent: this.sent,
      canceled: this.canceled,
      received: this.received,
      iceShattered: this.iceShattered,
      iceDamaged: this.iceDamaged,
      maxB2b: this.maxB2b,
      maxCombo: this.maxCombo,
      contactMeters: this.contactMeters,
      tSpinDoubles: this.tSpinDoubles,
      quads: this.quads,
      frostWaves: this.frostWaves,
      windupCount: this.windupCount,
      gradeUps: this.gradeUps,
      calloutText: this.calloutText,
      calloutFrames: this.calloutFrames,
    };
  }

  buildResult(elapsedMs: number): MarathonResult {
    const game = this.game;
    const level = this.level;
    const stage = this.levelStage();
    return Object.freeze({
      meters: this.meters,
      elapsedMs,
      level,
      stage,
      grade: marathonGrade(level),
      stats: Object.freeze({ ...game.stats }),
      finesse: Object.freeze({ ...game.finesse }),
      sent: this.sent,
      canceled: this.canceled,
      received: this.received,
      iceShattered: this.iceShattered,
      maxB2b: this.maxB2b,
      maxCombo: this.maxCombo,
      contactMeters: this.contactMeters,
      tSpinDoubles: this.tSpinDoubles,
      quads: this.quads,
    });
  }
}
