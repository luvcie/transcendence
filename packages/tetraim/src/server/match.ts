import { SPAWNS, type SpawnPoint } from "../arena";
import {
  COUNTDOWN_TICKS, FRAG_LIMIT, HISTORY_TICKS, KILL_Y, MAX_HP, MAX_INPUT_TOKENS, MAX_QUEUED_INPUTS,
  MAX_REWIND_TICKS, PLAYER_HALF_HEIGHT, PLAYER_HALF_WIDTH, RESPAWN_TICKS, SNAPSHOT_EVERY, SPAWN_PROTECTION_TICKS, STARVE_TICKS, TICK_RATE,
} from "../constants";
import {
  CRUSHED, DROP_EVERY_TICKS, DROP_FIRST_TICKS, DropField, dropCubes, dropY, pickDrop, SCATTER_PIECES, scatterDrops, type Drop,
} from "../drops";
import { TERRAIN_CUBE } from "../arena";
import type { ArenaPhysics, Hitbox } from "../physics";
import {
  cleanName, EndReason, encodeDrops, encodeHit, encodeKill, encodePhase, encodeRoster, encodeShot, encodeSnapshot, encodeTetris,
  encodeUpgrade, encodeWelcome, Msg, type Phase, type PlayerSnapshot,
} from "../protocol";
import { VIEW_TICK_SCALE, quantYaw } from "../quant";
import { equip, eyeOf, shotDirections, spawnState, stepPlayer, tracePellet, type InputCmd, type PlayerState, type ShotTarget } from "../sim";
import { cleanHandling, TetrisRunner } from "../tetris";
import type { Handling } from "@42tris/core";
import { WEAPONS } from "../weapons";

/** Where a match sends a player's messages; a Colyseus client in production. */
export interface MatchPeer {
  send(type: number, bytes: Uint8Array): void;
}

export interface MatchPlayer {
  readonly id: number;
  peer: MatchPeer;
  readonly name: string;
  /** The player's tetris handling from the site's settings; their board uses it. */
  readonly handling: Handling;
  readonly state: PlayerState;
  readonly hitbox: Hitbox;
  yaw: number;
  pitch: number;
  alive: boolean;
  hp: number;
  score: number;
  respawnTick: number;
  protectedUntil: number;
  readonly queue: InputCmd[];
  tokens: number;
  /** Last input simulated, acknowledged in snapshots. */
  ack: number;
  /** Last input accepted into the queue. */
  lastQueued: number;
  wantsRematch: boolean;
  /** The player's tetris board; null outside a match. */
  tetris: TetrisRunner | null;
  /** Input sequence of the last board sent to the player. */
  syncedSeq: number;
  /** Ticks since the last input from the player. */
  idle: number;
}

/** A board is resent to its player at least this often, in inputs. */
const TETRIS_SYNC_INPUTS = 2 * TICK_RATE;

interface HistoryEntry { tick: number; x: number; y: number; z: number; alive: boolean }

/**
 * The authoritative rules of one 1v1 match, independent of the network layer.
 * Clients only send inputs; the match simulates them, resolves hitscan shots
 * with lag compensation, and sends every player its own snapshot.
 */
export class Match {
  readonly players = new Map<string, MatchPlayer>();
  private readonly history = new Map<number, HistoryEntry[]>();
  tick = 0;
  phase: Phase = "waiting";
  phaseEnd = 0;
  winner = -1;
  reason: EndReason = EndReason.None;
  /** Every piece dropped into the arena this match, landed or still falling. */
  readonly drops: Drop[] = [];
  private readonly field = new DropField();
  /** Drops still in the air, with the height each was last placed at. */
  private readonly falling = new Map<Drop, number>();
  private nextDropTick = Infinity;
  private nextDropId = 0;

  constructor(
    private readonly physics: ArenaPhysics, private readonly roomId: string,
    private readonly random: () => number = Math.random,
    /** Pieces lying around when a match starts. */
    private readonly scatterCount = SCATTER_PIECES,
  ) {
    for (let id = 0; id < 2; id++) {
      this.history.set(id, Array.from({ length: HISTORY_TICKS }, () => ({ tick: -1, x: 0, y: 0, z: 0, alive: false })));
    }
  }

  private broadcast(type: number, bytes: Uint8Array, except?: MatchPlayer) {
    for (const p of this.players.values()) if (p !== except) p.peer.send(type, bytes);
  }

  join(key: string, peer: MatchPeer, name: unknown, handling?: unknown): MatchPlayer {
    const taken = new Set([...this.players.values()].map(p => p.id));
    const id = taken.has(0) ? 1 : 0;
    const spawn = SPAWNS[id]!;
    const player: MatchPlayer = {
      id, peer, name: cleanName(name), handling: cleanHandling(handling),
      state: spawnState(spawn), hitbox: this.physics.createHitbox(),
      yaw: quantYaw(spawn.yaw), pitch: 0, alive: true, hp: MAX_HP, score: 0, respawnTick: 0,
      protectedUntil: 0, queue: [], tokens: 2, ack: 0, lastQueued: 0, wantsRematch: false,
      tetris: null, syncedSeq: 0, idle: 0,
    };
    this.players.set(key, player);
    this.greet(player);
    if (this.players.size === 2) this.startCountdown();
    return player;
  }

  /** (Re)sends a player everything it needs to pick up the match. */
  greet(player: MatchPlayer) {
    player.peer.send(Msg.Welcome, encodeWelcome({ id: player.id, tick: this.tick, roomId: this.roomId }));
    this.broadcastRoster();
    player.peer.send(Msg.Phase, encodePhase({ phase: this.phase, endTick: this.phaseEnd, winner: this.winner, reason: this.reason }));
    this.syncTetris(player);
    player.peer.send(Msg.Drops, encodeDrops({ reset: true, drops: this.drops }));
  }

  private syncTetris(p: MatchPlayer) {
    if (!p.tetris) return;
    p.syncedSeq = p.tetris.seq;
    p.peer.send(Msg.Tetris, encodeTetris(p.tetris.sync()));
  }

  reconnect(key: string, peer: MatchPeer) {
    const player = this.players.get(key);
    if (!player) return;
    player.peer = peer;
    player.queue.length = 0;
    this.greet(player);
  }

  leave(key: string) {
    const player = this.players.get(key);
    if (!player) return;
    this.players.delete(key);
    this.physics.removeHitbox(player.hitbox);
    for (const entry of this.history.get(player.id)!) entry.tick = -1;
    this.broadcastRoster();
    const remaining = [...this.players.values()][0];
    // Walking out of a live match forfeits it.
    const winner = remaining && (this.phase === "playing" || this.phase === "countdown") ? remaining.id : -1;
    if (remaining) remaining.tetris = null;
    this.setPhase("waiting", 0, winner, winner >= 0 ? EndReason.Forfeit : EndReason.None);
  }

  queueInput(key: string, cmd: InputCmd) {
    const player = this.players.get(key);
    if (!player || cmd.seq <= player.lastQueued) return;
    player.lastQueued = cmd.seq;
    player.queue.push(cmd);
    if (player.queue.length > MAX_QUEUED_INPUTS) player.queue.shift();
  }

  requestRematch(key: string) {
    const player = this.players.get(key);
    if (!player || this.phase !== "ended") return;
    player.wantsRematch = true;
    if (this.players.size === 2 && [...this.players.values()].every(p => p.wantsRematch)) this.startCountdown();
  }

  private broadcastRoster() {
    this.broadcast(Msg.Roster, encodeRoster([...this.players.values()].map(p => ({ id: p.id, name: p.name }))));
  }

  private setPhase(phase: Phase, end: number, winner = -1, reason: EndReason = EndReason.None) {
    this.phase = phase;
    this.phaseEnd = end;
    this.winner = winner;
    this.reason = reason;
    this.broadcast(Msg.Phase, encodePhase({ phase, endTick: end, winner, reason }));
  }

  private startCountdown() {
    this.clearDrops();
    this.scatter();
    for (const p of this.players.values()) {
      this.respawn(p, SPAWNS[p.id]!);
      p.score = 0;
      p.wantsRematch = false;
      p.tetris = null;
    }
    this.setPhase("countdown", this.tick + COUNTDOWN_TICKS);
  }

  private respawn(p: MatchPlayer, spawn: SpawnPoint) {
    // Everyone respawns with the default J-Gun, standing on whatever has piled up there.
    Object.assign(p.state, spawnState({ ...spawn, y: spawn.y + this.physics.standTop(spawn.x, spawn.z) }));
    p.yaw = quantYaw(spawn.yaw);
    p.pitch = 0;
    p.alive = true;
    p.hp = MAX_HP;
    p.protectedUntil = this.tick + SPAWN_PROTECTION_TICKS;
  }

  /** The spawn point farthest from every other living player. */
  private farthestSpawn(p: MatchPlayer): SpawnPoint {
    const others = [...this.players.values()].filter(o => o !== p && o.alive);
    let best = SPAWNS[0]!, bestScore = -Infinity;
    for (const s of SPAWNS) {
      const score = others.length === 0 ? Math.random() : Math.min(...others.map(o => Math.hypot(o.state.x - s.x, o.state.z - s.z)));
      if (score > bestScore) { bestScore = score; best = s; }
    }
    return best;
  }

  /** One authoritative tick. */
  step() {
    this.tick++;
    for (const p of this.players.values()) {
      // Each client earns one input per tick, with a small bank to absorb
      // network jitter; a client can't move faster by sending more.
      p.tokens = Math.min(p.tokens + 1, MAX_INPUT_TOKENS);
      let simulated = false;
      while (p.queue.length > 0 && p.tokens >= 1) {
        p.tokens--;
        this.simulate(p, p.queue.shift()!);
        simulated = true;
      }
      if (simulated) p.idle = 0;
      // A silent player (hidden tab, stalled connection) still lives in the
      // match: their board keeps falling and gravity keeps pulling. The
      // inputs they send late for these ticks are dropped as stale.
      else if (++p.idle > STARVE_TICKS) this.simulate(p, this.idleInput(p));
    }

    if (this.phase === "countdown" && this.tick >= this.phaseEnd) this.startPlaying();
    this.stepDrops();
    for (const p of this.players.values()) {
      if (!p.alive && this.tick >= p.respawnTick && this.phase !== "ended") this.respawn(p, this.farthestSpawn(p));
      if (p.alive && p.state.y < KILL_Y) this.kill(p, p, 0, false);
    }

    for (const p of this.players.values()) {
      const entry = this.history.get(p.id)![this.tick % HISTORY_TICKS]!;
      entry.tick = this.tick;
      entry.x = p.state.x; entry.y = p.state.y; entry.z = p.state.z;
      entry.alive = p.alive;
    }

    if (this.tick % SNAPSHOT_EVERY === 0) this.sendSnapshots();
  }

  private clearDrops() {
    this.drops.length = 0;
    this.field.reset();
    this.physics.clearDrops();
    this.falling.clear();
    this.nextDropTick = Infinity;
    this.broadcast(Msg.Drops, encodeDrops({ reset: true, drops: [] }));
  }

  /** Lays pieces around the arena for a new match, already landed. */
  private scatter() {
    const pieces = scatterDrops(this.field, this.random, this.nextDropId, this.tick, SPAWNS, this.scatterCount);
    this.nextDropId += pieces.length;
    for (const d of pieces) {
      this.drops.push(d);
      this.physics.setDrop(d.id, dropCubes(d, d.landY), TERRAIN_CUBE);
    }
    this.broadcast(Msg.Drops, encodeDrops({ reset: false, drops: pieces }));
  }

  /** Moves falling drops down a row when due, and drops new ones while the match is on. */
  private stepDrops() {
    for (const [d, shown] of this.falling) {
      const y = dropY(d, this.tick);
      if (y !== shown) {
        this.falling.set(d, y);
        const cubes = dropCubes(d, y);
        for (const p of this.players.values()) {
          if (p.alive && cubes.some(c => crushes(c, p.state))) this.kill(p, p, CRUSHED, false);
        }
        this.physics.setDrop(d.id, cubes, TERRAIN_CUBE);
      }
      if (y === d.landY) this.falling.delete(d);
    }
    if (this.phase === "playing" && this.tick >= this.nextDropTick) {
      this.nextDropTick = this.tick + DROP_EVERY_TICKS;
      const next = pickDrop(this.field, this.random, this.nextDropId++, this.tick);
      if (next) {
        // Its landing cells count from now, so drops after it land on top.
        this.field.place(next);
        this.drops.push(next);
        const y = dropY(next, this.tick);
        this.falling.set(next, y);
        this.physics.setDrop(next.id, dropCubes(next, y), TERRAIN_CUBE);
        this.broadcast(Msg.Drops, encodeDrops({ reset: false, drops: [next] }));
      }
    }
  }

  private idleInput(p: MatchPlayer): InputCmd {
    p.lastQueued++;
    return { seq: p.lastQueued, buttons: 0, yaw: p.yaw, pitch: p.pitch, tetris: 0, viewTick: 0 };
  }

  private startPlaying() {
    this.setPhase("playing", 0);
    this.nextDropTick = this.tick + DROP_FIRST_TICKS;
    // Both boards deal the same pieces.
    const seed = (Math.random() * 0x100000000) >>> 0;
    for (const p of this.players.values()) {
      p.tetris = TetrisRunner.create(seed, p.lastQueued, p.handling);
      this.syncTetris(p);
    }
  }

  private simulate(p: MatchPlayer, cmd: InputCmd) {
    p.ack = cmd.seq;
    p.yaw = cmd.yaw;
    p.pitch = cmd.pitch;
    if (p.tetris && this.phase === "playing") this.stepTetris(p, p.tetris, cmd);
    if (!p.alive) return;
    const fired = stepPlayer(this.physics, p.state, cmd, this.phase === "playing");
    if (fired) this.fire(p, cmd);
  }

  /** The board keeps running while its player is dead: it never pauses. */
  private stepTetris(p: MatchPlayer, tetris: TetrisRunner, cmd: InputCmd) {
    const r = tetris.step(cmd.seq, cmd.tetris);
    if (r.upgrade >= 0 && p.alive) {
      equip(p.state, r.upgrade);
      this.broadcast(Msg.Upgrade, encodeUpgrade({ player: p.id, weapon: r.upgrade, piece: r.piece }));
    }
    if (r.locked || tetris.topOut || tetris.seq - p.syncedSeq >= TETRIS_SYNC_INPUTS) this.syncTetris(p);
    if (tetris.topOut) {
      const other = [...this.players.values()].find(o => o !== p);
      this.setPhase("ended", 0, other?.id ?? -1, EndReason.TopOut);
    }
  }

  /** Where a player was at a fractional past tick, as the shooter saw them. */
  rewound(id: number, viewTick: number): { x: number; y: number; z: number } | null {
    const ring = this.history.get(id)!;
    const a = Math.floor(viewTick), f = viewTick - a;
    if (!Number.isFinite(a) || a < 0) return null;
    const ea = ring[a % HISTORY_TICKS]!, eb = ring[(a + 1) % HISTORY_TICKS]!;
    if (ea.tick !== a || !ea.alive) return null;
    if (f === 0 || eb.tick !== a + 1 || !eb.alive) return { x: ea.x, y: ea.y, z: ea.z };
    return { x: ea.x + (eb.x - ea.x) * f, y: ea.y + (eb.y - ea.y) * f, z: ea.z + (eb.z - ea.z) * f };
  }

  private fire(shooter: MatchPlayer, cmd: InputCmd) {
    const weapon = WEAPONS[shooter.state.weapon]!;
    shooter.protectedUntil = 0; // shooting ends spawn protection
    // Lag compensation: judge the shot against where the shooter saw the target,
    // but never further back than MAX_REWIND_TICKS.
    const latest = this.tick - 1;
    const viewTick = Math.max(latest - MAX_REWIND_TICKS, Math.min(latest, cmd.viewTick / VIEW_TICK_SCALE));
    const targets: (ShotTarget & { player: MatchPlayer })[] = [];
    for (const p of this.players.values()) {
      if (p === shooter || !p.alive) continue;
      const at = this.rewound(p.id, viewTick) ?? this.rewound(p.id, latest);
      if (at) targets.push({ id: p.id, hitbox: p.hitbox, ...at, player: p });
    }

    const origin = eyeOf(shooter.state);
    const ends: [number, number, number][] = [];
    const damage = new Map<MatchPlayer, { amount: number; head: boolean }>();
    for (const dir of shotDirections(cmd, shooter.state.weapon, shooter.id, shooter.state.trigger)) {
      const r = tracePellet(this.physics, origin, dir, weapon.range, targets);
      ends.push([r.ex, r.ey, r.ez]);
      if (r.hitId < 0) continue;
      const target = targets.find(t => t.id === r.hitId)!.player;
      const d = damage.get(target) ?? { amount: 0, head: false };
      d.amount += r.head ? weapon.headDamage : weapon.damage;
      d.head ||= r.head;
      damage.set(target, d);
    }

    this.broadcast(Msg.Shot, encodeShot({ shooter: shooter.id, weapon: shooter.state.weapon, origin, ends }), shooter);
    for (const [target, d] of damage) {
      if (this.tick < target.protectedUntil || !target.alive) continue;
      target.hp -= d.amount;
      const killed = target.hp <= 0;
      shooter.peer.send(Msg.Hit, encodeHit({ target: target.id, damage: d.amount, head: d.head, killed }));
      if (killed) this.kill(target, shooter, shooter.state.weapon, d.head);
    }
  }

  private kill(victim: MatchPlayer, killer: MatchPlayer, weapon: number, head: boolean) {
    victim.alive = false;
    // Dying loses the gun (respawns get the J-Gun) and the lines toward the next one.
    if (victim.tetris && victim.tetris.progress > 0) {
      victim.tetris.progress = 0;
      this.syncTetris(victim);
    }
    victim.hp = 0;
    victim.respawnTick = this.tick + RESPAWN_TICKS;
    this.broadcast(Msg.Kill, encodeKill({ killer: killer.id, victim: victim.id, weapon, head }));
    if (this.phase !== "playing") return;
    // A player who falls out (killer === victim) hands the point to their opponent.
    const scorer = killer !== victim ? killer : [...this.players.values()].find(p => p !== victim);
    if (!scorer) return;
    scorer.score++;
    if (scorer.score >= FRAG_LIMIT) this.setPhase("ended", 0, scorer.id, EndReason.Frags);
  }

  private sendSnapshots() {
    const players: PlayerSnapshot[] = [...this.players.values()].map(p => ({
      ...p.state, id: p.id, yaw: p.yaw, pitch: p.pitch, alive: p.alive, hp: p.hp, score: p.score,
      protectedTicks: Math.max(0, p.protectedUntil - this.tick),
    }));
    for (const p of this.players.values()) {
      p.peer.send(Msg.Snapshot, encodeSnapshot({ tick: this.tick, ack: p.ack, phase: this.phase, phaseEnd: this.phaseEnd, players }));
    }
  }
}

/** Whether a drop cube (minimum corner c) overlaps a player standing at s. */
function crushes(c: readonly [number, number, number], s: PlayerState): boolean {
  const e = 1e-6;
  return s.x + PLAYER_HALF_WIDTH > c[0] + e && s.x - PLAYER_HALF_WIDTH < c[0] + TERRAIN_CUBE - e
    && s.y + PLAYER_HALF_HEIGHT > c[1] + e && s.y - PLAYER_HALF_HEIGHT < c[1] + TERRAIN_CUBE - e
    && s.z + PLAYER_HALF_WIDTH > c[2] + e && s.z - PLAYER_HALF_WIDTH < c[2] + TERRAIN_CUBE - e;
}
