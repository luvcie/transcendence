import { Bag } from "./bag";
import { addFinesse, finessePlacement, INITIAL_FINESSE, type FinesseStats } from "./finesse";
import { classifySpin, INITIAL_STATS, resolveClear, RULES_VERSION, type Attack, type ClearStats, type Spin } from "./rules";
import { canPlace, clearRows, COLS, createBoard, iceRowCount, place, ROWS, validateBoardWidth } from "./board";
import { boardEdges, copyBoardEdges } from "./board-edges";
import { copyEvent, copyLock, GAME_STATE_VERSION, readGameState, type GameState } from "./game-state";
import { kicksFor } from "./kicks";
import { DEFAULT_HANDLING, FRAME_MS, validateHandling, type Handling } from "./handling";
import { GARBAGE, ICE, MINOS, SPAWN_Y, spawnX, type PieceId } from "./pieces";
import { LEAGUE_LOCK, LEAGUE_LOCK_DELAY_FRAMES, LOCK_RESET_LIMIT, MAX_GROUNDED_MS, PRACTICE_LOCK,
  PRACTICE_LOCK_DELAY_MS, lockDelay, validateLockProfile, type LockProfile } from "./lock-profile";

export const Input = {
  LeftDown: 0,
  LeftUp: 1,
  RightDown: 2,
  RightUp: 3,
  RotateCw: 4,
  RotateCcw: 5,
  Rotate180: 6,
  HardDrop: 7,
  SoftDropDown: 8,
  SoftDropUp: 9,
  Hold: 10,
} as const;
export type InputId = (typeof Input)[keyof typeof Input];
export const LOCK_DELAY_MS = PRACTICE_LOCK_DELAY_MS;

export const UNDO_LIMIT = 1000;

export interface LockResult {
  readonly type: "lock";
  readonly sequence: number;
  readonly atMs: number;
  readonly piece: PieceId;
  readonly rows: readonly number[];
  readonly spin: Spin;
  readonly allClear: boolean;
  readonly stats: ClearStats;
  readonly attacks: readonly Attack[];
  readonly finesse: FinesseStats;
}

export type GameEvent = LockResult | Readonly<{ type: "restored"; sequence: number; atMs: number }>;

export interface PlacementSettlement {
  readonly result: LockResult;
  readonly x: number;
  readonly y: number;
  readonly rot: number;
  readonly hitIce?: readonly number[];
}

export interface SettlementEffect {
  readonly holes: readonly number[];
  readonly removeIceRows?: readonly number[];
}

/** Return incoming holes in insertion order, oldest row first, or an effect object. */
export type SettlePlacement = (placement: PlacementSettlement) => readonly number[] | SettlementEffect;

export class Game {
  readonly rulesVersion = RULES_VERSION;
  private lastResult: LockResult | null = null;
  private events: GameEvent[] = [];
  private sequence = 0;
  private finesseInputs = 0;
  private finesseInherited = false;
  private zenEnabled = false;
  private unlimitedHold: boolean;
  private history: ReturnType<Game["capture"]>[] = [];
  private turn: ReturnType<Game["capture"]> | null = null;

  readonly board: Uint8Array;
  readonly width: number;
  // upcoming pieces in deal order, refilled from the bag as pieces spawn
  readonly previews: Uint8Array;
  dealt = 0;
  piece: PieceId;
  rot = 0;
  x: number;
  y: number;
  topOut = false;
  held: PieceId | null = null;
  holdUsed = false;
  // Rotation eligibility survives failed actions.
  lastWasRotation = false;
  lastKickIndex = 0;
  lastWasClear = false;
  clutchCount = 0;
  private blitz: boolean;
  dropScore = 0;

  private bag: Bag;
  private gravityMs: number;
  private lastNow = -1;
  private observedNow = -1;
  private fallAcc = 0;
  private lockElapsed = 0;
  private lockResets = 0;
  private groundedAt: number | null = null;
  private rotationResets = 0;
  private lowestY = SPAWN_Y;
  private leagueOriginMs = 0;
  private leagueFrame = 1;
  private leaguePhase = 0;
  private leagueLockFrames = 0;
  private lockProfile: LockProfile;
  private handling: Handling;
  private leftHeld = false;
  private rightHeld = false;
  private direction = 0;
  private moveAt = Infinity;
  private softHeld = false;
  private softAt = Infinity;
  private readyMs: number;
  paused = false;
  private settlement: SettlePlacement | null;
  private inSettlement = false;

  constructor(seed: number, gravityMs = 500, previewCount = 5, handling: Handling = DEFAULT_HANDLING, readyMs = 0,
    settlement: SettlePlacement | null = null, lockProfile: LockProfile = PRACTICE_LOCK, width = COLS,
    { unlimitedHold = false, blitz = false }: { unlimitedHold?: boolean; blitz?: boolean } = {}) {
    validateBoardWidth(width);
    this.width = width;
    this.board = createBoard(width);
    validateLockProfile(lockProfile);
    this.lockProfile = lockProfile;
    validateHandling(handling);
    if (!Number.isFinite(gravityMs) || gravityMs <= 0 || !Number.isSafeInteger(previewCount) || previewCount < 1
      || !Number.isFinite(readyMs) || readyMs < 0 || typeof unlimitedHold !== "boolean") throw new RangeError("Invalid game configuration");
    if (settlement !== null && typeof settlement !== "function") throw new TypeError("Invalid settlement callback");
    this.settlement = settlement;
    if (typeof blitz !== "boolean" || blitz && (lockProfile !== LEAGUE_LOCK || width !== COLS || unlimitedHold || !settlement)) {
      throw new RangeError("Invalid Blitz configuration");
    }
    this.blitz = blitz;
    this.unlimitedHold = unlimitedHold;
    this.handling = { ...handling };
    this.bag = new Bag(seed);
    this.gravityMs = gravityMs;
    this.readyMs = readyMs;
    this.previews = new Uint8Array(previewCount);
    for (let i = 0; i < previewCount; i++) this.previews[i] = this.bag.next();
    this.piece = this.starting ? this.previews[0] as PieceId : this.takeNext();
    this.x = spawnX(this.piece, this.width);
    this.y = SPAWN_Y;
  }

  get stats(): ClearStats { return this.lastResult?.stats ?? INITIAL_STATS; }
  get finesse(): FinesseStats { return this.lastResult?.finesse ?? INITIAL_FINESSE; }
  get lastClear(): LockResult | null { return this.lastResult; }
  get zen(): boolean { return this.zenEnabled; }
  get undoCount(): number { return this.history.length; }
  get holdLocked(): boolean { return this.holdUsed && !this.unlimitedHold; }
  get gravity(): number { return this.gravityMs; }

  setGravity(gravityMs: number): void {
    this.requireOutsideSettlement();
    if (!Number.isFinite(gravityMs) || gravityMs <= 0) throw new RangeError("Invalid gravity");
    if (gravityMs !== this.gravityMs) {
      this.fallAcc = Math.min(gravityMs, (this.fallAcc / this.gravityMs) * gravityMs);
      this.gravityMs = gravityMs;
    }
  }

  pushIceRows(holes: readonly number[]): void {
    this.requireOutsideSettlement();
    if (!Array.isArray(holes) || holes.length < 1
      || !holes.every(hole => Number.isInteger(hole) && hole >= 0 && hole < this.width)) {
      throw new RangeError("Ice row holes must be a non-empty array of valid column indices");
    }
    if (this.topOut) return;
    let overflow = false;
    const edges = boardEdges(this.board);
    for (const hole of holes) {
      overflow ||= this.board.subarray(0, this.width).some(cell => cell !== 0);
      this.board.copyWithin(0, this.width);
      this.board.fill(ICE, this.board.length - this.width);
      this.board[this.board.length - this.width + hole] = 0;
      edges.copyWithin(0, this.width);
      edges.fill(0, edges.length - this.width);
      for (let x = 0; x < this.width; x++) edges[x] &= ~(8 | 16 | 128);
    }
    if (overflow) {
      this.topOut = true;
      this.releaseInputs();
      return;
    }
    if (!this.starting) {
      const minos = MINOS[this.piece][this.rot];
      const minY = -Math.min(minos[1], minos[3], minos[5], minos[7]);
      while (this.y > minY && !canPlace(this.board, this.piece, this.rot, this.x, this.y)) this.y--;
      if (!canPlace(this.board, this.piece, this.rot, this.x, this.y)) {
        this.topOut = true;
        this.releaseInputs();
        return;
      }
      if (this.y < this.lowestY) this.lowestY = this.y;
      this.noteGroundContact();
      this.instantSoftDrop();
    }
  }

  saveState(): GameState {
    this.requireOutsideSettlement();
    const bag = this.bag.save();
    return {
      version: GAME_STATE_VERSION, rulesVersion: RULES_VERSION,
      board: copyBoardEdges(this.board, [...this.board]), previews: [...this.previews],
      bag: { rng: bag.rng, pieces: [...bag.pieces], index: bag.index },
      config: {
        width: this.width, gravityMs: this.gravityMs, lockProfile: this.lockProfile,
        ...(this.unlimitedHold && { unlimitedHold: true }),
        ...(this.blitz && { blitz: true }),
        handling: { das: this.handling.das, arr: this.handling.arr, sddas: this.handling.sddas, sdarr: this.handling.sdarr },
      },
      state: {
        piece: this.piece, rot: this.rot, x: this.x, y: this.y, dealt: this.dealt,
        topOut: this.topOut, held: this.held, holdUsed: this.holdUsed,
        lastWasRotation: this.lastWasRotation, lastKickIndex: this.lastKickIndex,
        lastWasClear: this.lastWasClear, clutchCount: this.clutchCount,
        ...(this.blitz && { dropScore: this.dropScore }),
        lastNow: this.lastNow, observedNow: this.observedNow, fallAcc: this.fallAcc, lockElapsed: this.lockElapsed,
        lockResets: this.lockResets, groundedAt: this.groundedAt, rotationResets: this.rotationResets, lowestY: this.lowestY,
        leagueOriginMs: this.leagueOriginMs, leagueFrame: this.leagueFrame,
        leaguePhase: this.leaguePhase, leagueLockFrames: this.leagueLockFrames,
        leftHeld: this.leftHeld, rightHeld: this.rightHeld, direction: this.direction,
        moveAt: this.moveAt === Infinity ? null : this.moveAt, softHeld: this.softHeld,
        softAt: this.softAt === Infinity ? null : this.softAt, readyMs: this.readyMs, paused: this.paused,
        sequence: this.sequence, finesseInputs: this.finesseInputs, finesseInherited: this.finesseInherited,
      },
      lastResult: this.lastResult === null ? null : copyLock(this.lastResult), events: this.events.map(copyEvent),
      zenEnabled: this.zenEnabled, settlementRequired: this.settlement !== null,
    };
  }

  static fromState(value: unknown, settlement: SettlePlacement | null): Game {
    const state = readGameState(value);
    const game = new Game(0, state.config.gravityMs, state.previews.length, state.config.handling, 0, null, state.config.lockProfile, state.config.width);
    game.restoreState(state, settlement);
    return game;
  }

  restoreState(value: unknown, settlement: SettlePlacement | null): void {
    this.requireOutsideSettlement();
    const s = readGameState(value);
    if (settlement !== null && typeof settlement !== "function"
      || s.settlementRequired && typeof settlement !== "function") {
      throw new TypeError("Restore requires an explicit settlement callback (or null for an unconnected game)");
    }
    if (s.config.width !== this.width) throw new RangeError("Board width differs from GameState");
    if (s.previews.length !== this.previews.length) throw new RangeError("Preview count differs from GameState");
    this.board.set(s.board);
    copyBoardEdges(s.board, this.board);
    this.previews.set(s.previews);
    this.bag.restore({ ...s.bag, pieces: new Uint8Array(s.bag.pieces) });
    Object.assign(this, s.state);
    this.moveAt = s.state.moveAt ?? Infinity;
    this.softAt = s.state.softAt ?? Infinity;
    this.gravityMs = s.config.gravityMs;
    this.lockProfile = s.config.lockProfile;
    this.unlimitedHold = s.config.unlimitedHold ?? false;
    this.blitz = s.config.blitz ?? false;
    this.dropScore = s.state.dropScore ?? 0;
    this.handling = s.config.handling;
    this.lastResult = s.lastResult;
    this.events = s.events;
    this.settlement = settlement;
    this.zenEnabled = s.zenEnabled;
    this.history = [];
    this.turn = this.zenEnabled && !this.starting && !this.topOut ? this.capture() : null;
  }

  drainEvents(): GameEvent[] {
    this.requireOutsideSettlement();
    const events = this.events;
    this.events = [];
    return events;
  }

  setZen(enabled: boolean): void {
    this.requireOutsideSettlement();
    if (enabled === this.zenEnabled) return;
    if (enabled && this.blitz) throw new RangeError("Blitz does not support Zen undo");
    if (enabled && this.observedNow >= 0) {
      this.tick(this.observedNow);
      if (!this.paused && !this.starting && !this.topOut) this.advanceTo(this.observedNow);
    }
    this.zenEnabled = enabled;
    this.history = [];
    this.turn = enabled && !this.starting && !this.topOut ? this.capture() : null;
  }

  undo(nowMs: number): boolean {
    this.requireOutsideSettlement();
    this.observe(nowMs);
    if (!this.zenEnabled || !this.history.length) return false;
    const checkpoint = this.history.pop()!;
    const elapsed = Math.max(0, nowMs - checkpoint.atMs);
    this.board.set(checkpoint.board);
    copyBoardEdges(checkpoint.board, this.board);
    this.previews.set(checkpoint.previews);
    this.bag.restore(checkpoint.bag);
    Object.assign(this, checkpoint.state);
    if (this.groundedAt !== null) this.groundedAt += elapsed;
    this.lastNow = this.observedNow = nowMs;
    this.rebaseLeagueClock(nowMs);
    this.releaseInputs();
    this.turn = checkpoint;
    this.events = [Object.freeze({ type: "restored", sequence: ++this.sequence, atMs: nowMs })];
    return true;
  }

  private capture() {
    return {
      atMs: this.lastNow,
      board: copyBoardEdges(this.board, this.board.slice()), previews: this.previews.slice(), bag: this.bag.save(),
      state: {
        piece: this.piece, rot: this.rot, x: this.x, y: this.y, dealt: this.dealt,
        held: this.held, holdUsed: this.holdUsed, topOut: this.topOut,
        lastWasRotation: this.lastWasRotation, lastKickIndex: this.lastKickIndex,
        lastWasClear: this.lastWasClear, clutchCount: this.clutchCount,
        fallAcc: this.fallAcc, lockElapsed: this.lockElapsed, readyMs: this.readyMs,
        lockResets: this.lockResets, groundedAt: this.groundedAt,
        rotationResets: this.rotationResets, lowestY: this.lowestY,
        leagueLockFrames: this.leagueLockFrames,
        lastResult: this.lastResult, finesseInputs: this.finesseInputs, finesseInherited: this.finesseInherited,
      },
    };
  }

  private beginTurn(): void {
    this.turn = this.zenEnabled && !this.topOut ? this.capture() : null;
  }

  get starting(): boolean {
    return this.readyMs > 0;
  }

  private takeNext(): PieceId {
    const next = this.previews[0] as PieceId;
    this.previews.copyWithin(0, 1);
    this.previews[this.previews.length - 1] = this.bag.next();
    this.dealt++;
    return next;
  }

  apply(input: InputId, nowMs: number): void {
    this.requireOutsideSettlement();
    this.observe(nowMs);
    if (this.paused || this.topOut) return;
    this.tick(nowMs);
    if (this.topOut || this.starting) return;
    this.advanceTo(nowMs);
    if (this.topOut) return;
    if (input === Input.LeftDown || input === Input.RightDown) {
      const left = input === Input.LeftDown;
      if (left ? this.leftHeld : this.rightHeld) return;
      this.finesseInputs++;
      if (left) this.leftHeld = true;
      else this.rightHeld = true;
      this.direction = left ? -1 : 1;
      // Techmino charges DAS immediately if the manual move hits a wall.
      this.moveAt = nowMs + (this.tryMove(this.direction) ? this.handling.das * FRAME_MS : 0);
      this.repeatMove(nowMs);
    } else if (input === Input.LeftUp || input === Input.RightUp) {
      const left = input === Input.LeftUp;
      if (left) this.leftHeld = false;
      else this.rightHeld = false;
      if (this.direction === (left ? -1 : 1)) {
        this.direction = this.leftHeld ? -1 : this.rightHeld ? 1 : 0;
        this.moveAt = this.direction ? nowMs + this.handling.das * FRAME_MS : Infinity;
      }
    } else if (input === Input.SoftDropDown) {
      if (this.softHeld) return;
      this.finesseInherited = true;
      this.softHeld = true;
      this.softAt = nowMs + this.handling.sddas * FRAME_MS;
      // Techmino takes two steps on press when SD DAS is zero.
      this.fallOne();
      if (this.handling.sddas === 0) {
        if (this.handling.sdarr === 0) this.dropToSurface();
        else this.fallOne();
      }
    } else if (input === Input.SoftDropUp) {
      this.softHeld = false;
      this.softAt = Infinity;
    }
    else if (input === Input.RotateCw || input === Input.RotateCcw || input === Input.Rotate180) {
      this.finesseInputs++;
      this.rotate(input === Input.RotateCw ? 1 : input === Input.RotateCcw ? 3 : 2);
    }
    else if (input === Input.HardDrop) this.hardDrop();
    else if (input === Input.Hold) this.hold();
    this.instantSoftDrop();
    this.lockIfDue();
  }

  private hold(): void {
    if (this.holdLocked) return;
    const next = this.held;
    this.held = this.piece;
    this.spawn(next ?? this.takeNext(), true);
    this.holdUsed = true;
  }

  private hardDrop(): void {
    this.dropToSurface(2);
    this.lock();
  }

  private lock(): void {
    const spin = classifySpin(this.board, this.piece, this.rot, this.x, this.y, this.lastWasRotation, this.lastKickIndex, this.blitz);
    const board = copyBoardEdges(this.board, this.board.slice());
    place(board, this.piece, this.rot, this.x, this.y);
    const { rows, garbage, hitIce } = clearRows(board);
    const allClear = rows.length > 0 && board.every(cell => cell === 0);
    const { stats, attacks } = resolveClear(this.stats, { lines: rows.length, spin, allClear, garbage }, this.blitz);
    const result: LockResult = Object.freeze({
      type: "lock", sequence: this.sequence + 1, atMs: this.lastNow, piece: this.piece,
      rows: Object.freeze(rows), spin, allClear, stats, attacks,
      finesse: addFinesse(this.finesse, finessePlacement(this.board, this.piece, this.rot, this.x, this.y,
        this.finesseInputs, this.finesseInherited || this.handling.das === 0, spin !== "none", this.handling.arr === 0)),
    });
    let holes: number[];
    let removeIceRows: readonly number[] | undefined;
    this.inSettlement = true;
    try {
      const incoming = this.settlement
        ? this.settlement(Object.freeze(hitIce?.length
          ? { result, x: this.x, y: this.y, rot: this.rot, hitIce: Object.freeze(hitIce) }
          : { result, x: this.x, y: this.y, rot: this.rot }))
        : [];
      if (Array.isArray(incoming)) {
        holes = Array.from(incoming);
      } else if (incoming !== null && typeof incoming === "object" && Array.isArray((incoming as SettlementEffect).holes)) {
        const effect = incoming as SettlementEffect;
        holes = Array.from(effect.holes);
        if (effect.removeIceRows !== undefined) {
          if (!Array.isArray(effect.removeIceRows)
            || !effect.removeIceRows.every(idx => Number.isSafeInteger(idx) && idx >= 0)) {
            throw new RangeError("Settlement removeIceRows must be an array of nonnegative integers");
          }
          removeIceRows = effect.removeIceRows;
        }
      } else {
        throw new RangeError("Settlement must return an array of hole columns or a settlement effect");
      }
      if (!holes.every(hole => Number.isInteger(hole) && hole >= 0 && hole < this.width)) {
        throw new RangeError("Settlement must return hole columns within the board");
      }
    } catch (error) {
      // A controller may already have sent attacks. Stop rather than retrying that side effect.
      this.topOut = true;
      this.releaseInputs();
      throw error;
    } finally {
      this.inSettlement = false;
    }
    if (removeIceRows?.length) {
      const iceStart = ROWS - iceRowCount(board, this.width);
      const removeSet = new Set(removeIceRows);
      const edges = boardEdges(board);
      let target = ROWS - 1;
      for (let y = ROWS - 1; y >= 0; y--) {
        if (removeSet.has(y - iceStart)) {
          if (y > 0) for (let x = 0; x < this.width; x++) edges[(y - 1) * this.width + x] &= ~(2 | 32 | 64);
          if (target < ROWS - 1) for (let x = 0; x < this.width; x++) edges[(target + 1) * this.width + x] &= ~(8 | 16 | 128);
        } else {
          if (target !== y) {
            board.copyWithin(target * this.width, y * this.width, (y + 1) * this.width);
            edges.copyWithin(target * this.width, y * this.width, (y + 1) * this.width);
          }
          target--;
        }
      }
      board.fill(0, 0, (target + 1) * this.width);
      edges.fill(0, 0, (target + 1) * this.width);
    }
    let overflow = false;
    const ice = holes.length ? iceRowCount(board, this.width) : 0;
    const normalEnd = (ROWS - ice) * this.width;
    for (const hole of holes) {
      overflow ||= ice >= ROWS || board.subarray(0, this.width).some(cell => cell !== 0);
      if (normalEnd >= this.width) {
        board.copyWithin(0, this.width, normalEnd);
        board.fill(GARBAGE, normalEnd - this.width, normalEnd);
        board[normalEnd - this.width + hole] = 0;
        const edges = boardEdges(board);
        edges.copyWithin(0, this.width, normalEnd);
        edges.fill(0, normalEnd - this.width, normalEnd);
        for (let x = 0; x < this.width; x++) edges[x] &= ~(8 | 16 | 128);
      }
    }
    if (this.turn) {
      if (this.history.length === UNDO_LIMIT) this.history.shift();
      this.history.push(this.turn);
    }
    this.board.set(board);
    copyBoardEdges(board, this.board);
    this.sequence++;
    this.lastResult = result;
    this.events.push(result);
    this.lastWasClear = rows.length > 0;
    if (overflow) this.topOut = true;
    else this.spawn();
    this.beginTurn();
  }

  private tryMove(dx: number): boolean {
    this.noteGroundContact();
    if (canPlace(this.board, this.piece, this.rot, this.x + dx, this.y)) {
      this.x += dx;
      this.lastWasRotation = false;
      this.refreshLock("move");
      this.noteGroundContact();
      this.instantSoftDrop();
      return true;
    }
    return false;
  }

  private repeatMove(nowMs: number): void {
    if (!this.direction || nowMs < this.moveAt) return;
    if (this.handling.arr === 0) {
      while (this.tryMove(this.direction)) {}
      this.moveAt = Infinity;
    } else {
      const moved = this.tryMove(this.direction);
      // Blocked repeats stay charged, retrying on the next logical frame.
      this.moveAt = nowMs + (moved ? this.handling.arr : 1) * FRAME_MS;
    }
  }

  private repeatChargedMove(): void {
    if (!this.topOut && this.direction && this.handling.arr === 0 && this.moveAt === Infinity) {
      while (this.tryMove(this.direction)) { /* keep charged across spawns */ }
    }
  }

  private fallOne(points = this.softHeld ? 1 : 0): boolean {
    if (!canPlace(this.board, this.piece, this.rot, this.x, this.y + 1)) return false;
    this.y++;
    if (this.blitz) this.dropScore += points;
    this.lastWasRotation = false;
    this.refreshLock("fall");
    this.noteGroundContact();
    return true;
  }

  private refreshLock(action: "move" | "rotate" | "fall"): void {
    if (action === "fall") {
      if (this.lockProfile !== LEAGUE_LOCK) return;
      const depth = this.y + this.fallAcc / this.gravityMs;
      if (depth > this.lowestY) {
        this.lowestY = Math.ceil(depth);
        // Historical depth renews the excess-rotation speed penalty, not the
        // per-piece lock-reset budget.
        this.rotationResets = 0;
      }
      return;
    }
    // Successful actions before first ground contact are free. After contact,
    // every successful move or rotation consumes one reset, including actions
    // that leave the ground. The first LOCK_RESET_LIMIT actions restart the
    // lock timer; later actions leave the timer and grounded lifetime untouched.
    if (this.groundedAt !== null && this.lockResets < LOCK_RESET_LIMIT) {
      this.lockResets++;
      this.lockElapsed = 0;
      if (this.lockProfile === LEAGUE_LOCK) this.leagueLockFrames = 0;
    }
    if (this.lockProfile === LEAGUE_LOCK && action === "rotate") {
      this.rotationResets = Math.min(63, this.rotationResets + 1);
    }
  }

  private noteGroundContact(): void {
    if (this.groundedAt === null && this.lastNow >= 0
      && !canPlace(this.board, this.piece, this.rot, this.x, this.y + 1)) {
      this.groundedAt = this.lastNow;
    }
  }

  private groundDeadline(): number {
    return this.groundedAt === null ? Infinity : this.groundedAt + MAX_GROUNDED_MS;
  }

  /** Lock at a grounded simulation point when either timer has expired. Never in midair. */
  private lockIfDue(): boolean {
    if (this.topOut || canPlace(this.board, this.piece, this.rot, this.x, this.y + 1)) return false;
    const expired = this.groundedAt !== null && this.lastNow >= this.groundedAt + MAX_GROUNDED_MS;
    const timedOut = this.lockProfile === LEAGUE_LOCK
      ? this.leagueLockFrames > LEAGUE_LOCK_DELAY_FRAMES : this.lockRemaining() === 0;
    if (!expired && !timedOut) return false;
    this.lock();
    return true;
  }

  private dropToSurface(points?: number): void {
    while (this.fallOne(points)) {}
  }

  private instantSoftDrop(): void {
    if (!this.topOut && this.softHeld && this.handling.sdarr === 0 && this.lastNow >= this.softAt) {
      this.dropToSurface();
    }
  }

  setHandling(handling: Handling): void {
    this.requireOutsideSettlement();
    validateHandling(handling);
    if (this.observedNow >= 0) {
      this.tick(this.observedNow);
      if (!this.paused && !this.starting && !this.topOut) this.advanceTo(this.observedNow);
    }
    if (this.leftHeld || this.rightHeld || this.softHeld || this.handling.das !== handling.das
      || this.handling.arr !== handling.arr || this.handling.sddas !== handling.sddas
      || this.handling.sdarr !== handling.sdarr) this.finesseInherited = true;
    this.handling = { ...handling };
    this.releaseInputs();
  }

  private releaseInputs(): void {
    this.leftHeld = this.rightHeld = this.softHeld = false;
    this.direction = 0;
    this.moveAt = this.softAt = Infinity;
  }

  setPaused(paused: boolean, nowMs: number): void {
    this.requireOutsideSettlement();
    this.observe(nowMs);
    if (paused === this.paused) return;
    if (paused) {
      this.tick(nowMs);
      if (!this.starting && !this.topOut) this.advanceTo(nowMs);
    } else if (this.groundedAt !== null) {
      // A paused interval is not grounded lifetime.
      this.groundedAt += nowMs - this.lastNow;
    }
    this.paused = paused;
    this.lastNow = this.observedNow = nowMs;
    this.rebaseLeagueClock(nowMs);
    this.releaseInputs();
  }

  private rotate(turns: number): void {
    this.noteGroundContact();
    const to = (this.rot + turns) & 3;
    if (canPlace(this.board, this.piece, to, this.x, this.y)) {
      this.rot = to;
      this.lastKickIndex = 0;
      this.lastWasRotation = true;
      this.refreshLock("rotate");
      this.noteGroundContact();
      return;
    }
    const table = kicksFor(this.piece, this.rot, to);
    for (let i = 0; i < table.length; i += 2) {
      const nx = this.x + table[i];
      const ny = this.y + table[i + 1];
      if (canPlace(this.board, this.piece, to, nx, ny)) {
        this.rot = to;
        this.x = nx;
        this.y = ny;
        this.lastKickIndex = i / 2 + 1;
        this.lastWasRotation = true;
        this.refreshLock("rotate");
        this.noteGroundContact();
        return;
      }
    }
  }

  private fallSpeed(): number {
    return (this.softHeld && this.lastNow >= this.softAt && this.handling.sdarr > 0
      ? 1 + this.gravityMs / (this.handling.sdarr * FRAME_MS) : 1);
  }

  private lockRemaining(): number {
    const remaining = lockDelay(this.lockProfile) - this.lockElapsed;
    // Summing fractional frame times can leave a remainder far below what the
    // next timestamp can represent: the deadline would round to now and the
    // tick loop would wait on it forever. Treat such a crumb as expired.
    return remaining > 1e-6 ? remaining : 0;
  }

  private lockDeadline(): number {
    return this.lockProfile === PRACTICE_LOCK
      ? this.lastNow + LOCK_DELAY_MS - this.lockElapsed : this.lastNow + this.lockRemaining();
  }

  /** Next internal deadline, for controllers interleaving several games. */
  get nextStepAt(): number {
    this.requireOutsideSettlement();
    if (this.topOut || this.paused || this.lastNow < 0) return Infinity;
    if (this.starting) return this.lastNow + this.readyMs;
    if (this.lockProfile === LEAGUE_LOCK) return Math.min(
      this.leagueOriginMs + this.leagueFrame * FRAME_MS,
      this.moveAt, this.softAt > this.lastNow ? this.softAt : Infinity,
    );
    const airborne = canPlace(this.board, this.piece, this.rot, this.x, this.y + 1);
    return Math.min(this.moveAt, this.softAt > this.lastNow ? this.softAt : Infinity,
      airborne ? this.lastNow + (this.gravityMs - this.fallAcc) / this.fallSpeed()
        : Math.min(this.lockDeadline(), this.groundDeadline()));
  }

  private advanceTo(nowMs: number): void {
    if (this.lockProfile === LEAGUE_LOCK) {
      this.leagueCheckpoint(nowMs);
      return;
    }
    this.noteGroundContact();
    if (canPlace(this.board, this.piece, this.rot, this.x, this.y + 1)) {
      this.fallAcc += (nowMs - this.lastNow) * this.fallSpeed();
    } else {
      this.lockElapsed += nowMs - this.lastNow;
    }
    this.lastNow = nowMs;
  }

  tick(nowMs: number): void {
    this.requireOutsideSettlement();
    this.observe(nowMs);
    if (this.topOut || this.paused) return;
    if (this.lastNow < 0) {
      this.lastNow = nowMs;
      this.rebaseLeagueClock(nowMs);
      this.noteGroundContact();
      return;
    }
    if (nowMs < this.lastNow) return;
    if (this.starting) {
      const elapsed = Math.min(nowMs - this.lastNow, this.readyMs);
      this.readyMs -= elapsed;
      this.lastNow += elapsed;
      if (this.starting) return;
      this.spawn();
      this.rebaseLeagueClock(this.lastNow);
      this.beginTurn();
    }
    if (this.lockProfile === LEAGUE_LOCK) {
      while (!this.topOut && this.nextStepAt <= nowMs) this.leagueCheckpoint(this.nextStepAt);
      return;
    }
    while ((this.lastNow < nowMs || this.nextStepAt <= nowMs) && !this.topOut) {
      this.noteGroundContact();
      if (this.lockIfDue()) continue;
      this.instantSoftDrop();
      this.repeatChargedMove();
      const airborne = canPlace(this.board, this.piece, this.rot, this.x, this.y + 1);
      const speed = this.fallSpeed();
      const gravityAt = airborne ? this.lastNow + (this.gravityMs - this.fallAcc) / speed : Infinity;
      const lockAt = airborne ? Infinity : this.lockDeadline();
      const groundAt = airborne ? Infinity : this.groundDeadline();
      const next = Math.min(this.moveAt, this.softAt > this.lastNow ? this.softAt : Infinity,
        gravityAt, lockAt, groundAt);
      // Render-only ticks must not accumulate rounding error in the simulation clock.
      if (next > nowMs) return;
      this.advanceTo(next);
      this.repeatMove(next);
      this.instantSoftDrop();
      if (next >= gravityAt) {
        this.fallAcc = 0;
        this.fallOne();
      }
      if (this.lockIfDue()) {
        this.repeatChargedMove();
        continue;
      }
      this.repeatChargedMove();
    }
  }

  private rebaseLeagueClock(nowMs: number): void {
    this.leagueOriginMs = nowMs;
    this.leagueFrame = 1;
    this.leaguePhase = 0;
  }

  private leagueCheckpoint(nowMs: number): void {
    if (nowMs <= this.lastNow || this.topOut) return;
    this.noteGroundContact();
    const boundary = this.leagueOriginMs + this.leagueFrame * FRAME_MS;
    let phase = nowMs === boundary ? this.leagueFrame : (nowMs - this.leagueOriginMs) / FRAME_MS;
    if (nowMs < boundary && phase >= this.leagueFrame) {
      // Division can round up while the millisecond boundary is still pending.
      // For a positive integer frame, this is its preceding representable double.
      phase = this.leagueFrame - Number.EPSILON * this.leagueFrame / 2;
    }
    const duration = phase - this.leaguePhase;
    const speed = this.fallSpeed();
    this.lastNow = nowMs;
    this.leaguePhase = phase;
    if (nowMs === boundary) this.leagueFrame++;
    // Shift precedes Fall, including the remaining segment before a key event.
    this.repeatMove(nowMs);
    this.repeatChargedMove();
    this.instantSoftDrop();
    let cells = duration * FRAME_MS / this.gravityMs * speed;
    cells += 0.5 * duration * Math.max(0, this.rotationResets - 30);
    // Compute the whole Fall distance before depth renewal changes rotresets.
    while (cells > 0) {
      const step = Math.min(1, cells);
      if (!canPlace(this.board, this.piece, this.rot, this.x, this.y + 1)) {
        if (this.groundedAt === null) this.groundedAt = nowMs;
        this.leagueLockFrames += duration;
        // Subtracting fractional phases can put an exact 30 just above 30.
        // Normalize only the threshold's clock-scale rounding neighborhood.
        const lockRounding = 8 * Number.EPSILON * Math.max(LEAGUE_LOCK_DELAY_FRAMES, phase);
        if (this.leagueLockFrames > LEAGUE_LOCK_DELAY_FRAMES
          && this.leagueLockFrames - LEAGUE_LOCK_DELAY_FRAMES <= lockRounding) {
          this.leagueLockFrames = LEAGUE_LOCK_DELAY_FRAMES;
        }
        if (this.leagueLockFrames > LEAGUE_LOCK_DELAY_FRAMES
          || this.lastNow >= this.groundedAt + MAX_GROUNDED_MS) this.lock();
        return;
      }
      let progress = this.fallAcc / this.gravityMs + step;
      const nearest = Math.round(progress);
      if (Math.abs(progress - nearest) <= 8 * Number.EPSILON) progress = nearest;
      const rows = Math.floor(progress);
      this.fallAcc = (progress - rows) * this.gravityMs;
      if (rows > 0) {
        this.y += rows;
        if (this.blitz && this.softHeld) this.dropScore += rows;
        this.lastWasRotation = false;
      }
      this.refreshLock("fall");
      this.noteGroundContact();
      cells -= step;
    }
  }

  private requireOutsideSettlement(): void {
    if (this.inSettlement) throw new Error("Game operations are not allowed during settlement");
  }

  private observe(nowMs: number): void {
    if (!Number.isFinite(nowMs) || nowMs < 0 || nowMs < this.observedNow) {
      throw new RangeError("Timestamp must be finite, nonnegative and not precede observedNow");
    }
    this.observedNow = nowMs;
  }

  private spawn(piece = this.takeNext(), fromHold = false): void {
    this.piece = piece;
    this.finesseInputs = 0;
    this.finesseInherited = this.leftHeld || this.rightHeld || this.softHeld;
    this.holdUsed = false;
    this.rot = 0;
    this.x = spawnX(this.piece, this.width);
    this.y = SPAWN_Y;
    this.lastWasRotation = false;
    this.lastKickIndex = 0;
    this.fallAcc = 0;
    this.lockElapsed = 0;
    this.leagueLockFrames = 0;
    this.lockResets = this.rotationResets = 0;
    this.groundedAt = null;
    this.lowestY = SPAWN_Y;
    if (canPlace(this.board, this.piece, this.rot, this.x, this.y)) {
      if (!fromHold) this.clutchCount = 0;
      // A spawn that is already resting on the stack starts its grounded clock.
      this.noteGroundContact();
      return;
    }
    if (this.lastWasClear) {
      const minos = MINOS[this.piece][this.rot];
      const minY = -Math.min(minos[1], minos[3], minos[5], minos[7]);
      for (let candidateY = SPAWN_Y - 1; candidateY >= minY; candidateY--) {
        if (canPlace(this.board, this.piece, this.rot, this.x, candidateY)) {
          this.y = candidateY;
          this.lowestY = candidateY;
          if (!fromHold) this.clutchCount++;
          this.noteGroundContact();
          return;
        }
      }
    }
    this.topOut = true;
  }
}
