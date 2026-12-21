import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  Button, CRUSHED, DROP_TYPES, dropCubes, dropLandTick, dropY, PIECE_COLORS, TERRAIN_CUBE,
  DT, dequantYaw, RESPAWN_TICKS, EYE_OFFSET, Gun, MAX_HP, MOVE_SPEED, TICK_RATE, VIEW_TICK_SCALE, WEAPONS,
  eyeOf, quantPitch, quantYaw, shotDirections, spawnState, SPAWNS, TetrisRunner, tracePellet,
  type ArenaPhysics, type Drop, type DropsMsg, type EndReason, type Hitbox, type HitMsg, type InputCmd, type KillMsg, type Phase, type PhaseMsg,
  type PlayerSnapshot, type RosterEntry, type ShotMsg, type ShotTarget, type Snapshot, type TetrisSync, type UpgradeMsg,
  type WelcomeMsg,
} from "@42tris/tetraim";
import { Interpolator, Predictor, ServerClock, type RemoteView } from "@42tris/tetraim/client";
import type { ArenaAudio } from "./audio";
import type { ArenaHud } from "./hud";
import type { ArenaInput } from "./input";
import type { ArenaConnection, ArenaEvents } from "./net";
import { PLAYER_COLOR, VIEW_MODEL_POSITION, type TetraimRenderer } from "./render";
import type { TetrisPanel } from "./tetris-panel";

/** Tracer width and lifetime per gun: the I-Gun leaves a thick, lingering beam. */
const TRACER: Record<number, { width: number; life: number }> = {
  [Gun.J]: { width: 0.016, life: 0.07 }, [Gun.T]: { width: 0.012, life: 0.07 }, [Gun.JJ]: { width: 0.012, life: 0.05 },
  [Gun.S]: { width: 0.02, life: 0.08 }, [Gun.Square]: { width: 0.03, life: 0.12 }, [Gun.I]: { width: 0.035, life: 0.3 },
  [Gun.QuadI]: { width: 0.035, life: 0.3 },
};

const MAX_TICKS_PER_FRAME = 5;
/** Metres walked per footstep. */
const STRIDE = 2.4;

export interface GameCallbacks {
  /** Phase or overlay-relevant state changed. */
  onPhase(phase: Phase, winner: number, myId: number, reason: EndReason): void;
  onLeft(code: number): void;
}

/**
 * Runs one Tetraim match in the browser.
 *
 * - The local player is predicted: each fixed 60 Hz tick samples input,
 *   simulates it with the shared code at once, and sends it to the server.
 *   Snapshots reconcile the prediction (see Predictor).
 * - The opponent is interpolated between past snapshots, a little behind the
 *   newest one, so it moves smoothly whatever the network jitter.
 * - Each input carries the tick at which the opponent was being drawn, and
 *   the server rewinds the opponent there to judge the shot (lag compensation).
 */
export class ArenaGame implements ArenaEvents {
  private readonly predictor: Predictor;
  private readonly interp = new Interpolator();
  private readonly clock = new ServerClock();
  private readonly hitbox: Hitbox;
  private connection: ArenaConnection | undefined;

  private myId = -1;
  private names = new Map<number, string>();
  private matchPhase: Phase = "waiting";
  private phaseEnd = 0;
  private winner = -1;
  private me: PlayerSnapshot | undefined;
  private them: PlayerSnapshot | undefined;
  private alive = true;
  /** Server tick at which we come back after being killed. */
  private respawnTick = 0;
  private seq = 0;
  private accumulator = 0;
  private lastFrame = 0;
  private renderTick = 0;
  private opponent: RemoteView | null = null;
  private readonly lastStep = { x: 0, z: 0 };
  private myStride = 0;
  private theirStep: { x: number; z: number } | null = null;
  private theirStride = 0;
  private lastCountdown = -1;
  /** The predicted tetris board: the server's last sync plus our unacknowledged inputs. */
  private tetrisBoard: TetrisRunner | null = null;

  // Feel.
  private recoil = 0;
  private bob = 0;
  private switchAnim = 0;
  private shownWeapon = -1;
  private opponentFlash = 0;
  private statsTimer = 0;
  /** Every drop this match, and the ids of those already landed (and in the rubble mesh). */
  private dropList: Drop[] = [];
  private readonly landed = new Set<number>();
  private fallingRow = new Map<number, number>();

  constructor(
    private readonly renderer: TetraimRenderer,
    private readonly physics: ArenaPhysics,
    private readonly input: ArenaInput,
    private readonly hud: ArenaHud,
    private readonly tetrisPanel: TetrisPanel,
    private readonly audio: ArenaAudio,
    private readonly callbacks: GameCallbacks,
  ) {
    this.predictor = new Predictor(physics, spawnState(SPAWNS[0]!));
    this.hitbox = physics.createHitbox();
  }

  attach(connection: ArenaConnection) {
    this.connection = connection;
    this.hud.setRoomCode(connection.code);
  }

  start() {
    this.lastFrame = performance.now();
    this.renderer.engine.runRenderLoop(() => this.frame());
  }

  stop() {
    this.renderer.engine.stopRenderLoop();
  }

  // ── network events ───────────────────────────────────────────────────────
  welcome(m: WelcomeMsg) {
    this.myId = m.id;
    this.interp.clear();
  }

  roster(r: RosterEntry[]) {
    this.names = new Map(r.map(e => [e.id, e.name]));
    if (![...this.names.keys()].some(id => id !== this.myId)) this.them = undefined;
  }

  phase(m: PhaseMsg) {
    const previous = this.matchPhase;
    this.matchPhase = m.phase;
    this.phaseEnd = m.endTick;
    this.winner = m.winner;
    if (m.phase === "playing" && previous === "countdown") this.audio.go();
    // A new match starts with a fresh board, which the server sends when play begins.
    if (m.phase === "countdown" || m.phase === "waiting") this.tetrisBoard = null;
    this.callbacks.onPhase(m.phase, m.winner, this.myId, m.reason);
  }

  tetris(m: TetrisSync) {
    // The server may have simulated idle inputs for us (hidden tab): skip ahead.
    if (m.seq > this.seq) this.seq = m.seq;
    const board = TetrisRunner.fromSync(m);
    if (this.matchPhase === "playing") {
      for (const cmd of this.predictor.pendingInputs) if (cmd.seq > m.seq) board.step(cmd.seq, cmd.tetris);
    }
    this.tetrisBoard = board;
  }

  drops(m: DropsMsg) {
    if (m.reset) {
      this.dropList = [];
      this.landed.clear();
      this.fallingRow.clear();
      this.physics.clearDrops();
      this.renderer.setRubble([]);
      this.renderer.setFalling("", []);
    }
    this.dropList.push(...m.drops);
  }

  /**
   * Places every drop at its row for the current server tick: falling ones
   * step down a whole cube at a time, landed ones join the rubble. The client
   * physics gets the same cubes, so prediction walks on them too.
   */
  private updateDrops(now: number) {
    if (!this.clock.ready) return;
    const tick = this.clock.tick(now);
    let landedNow = false;
    const falling: { d: Drop; y: number }[] = [];
    for (const d of this.dropList) {
      if (this.landed.has(d.id)) continue;
      if (tick >= dropLandTick(d)) {
        this.landed.add(d.id);
        this.fallingRow.delete(d.id);
        this.physics.setDrop(d.id, dropCubes(d, d.landY), TERRAIN_CUBE);
        landedNow = true;
        continue;
      }
      const y = dropY(d, tick);
      if (this.fallingRow.get(d.id) !== y) {
        this.fallingRow.set(d.id, y);
        this.physics.setDrop(d.id, dropCubes(d, y), TERRAIN_CUBE);
      }
      falling.push({ d, y });
    }
    if (landedNow) {
      this.renderer.setRubble(this.dropList.filter(d => this.landed.has(d.id)).map(d => ({
        cubes: dropCubes(d, d.landY), color: PIECE_COLORS[DROP_TYPES[d.type]!], size: TERRAIN_CUBE,
      })));
    }
    this.renderer.setFalling(falling.map(f => `${f.d.id}:${f.y}`).join(" "), falling.map(f => ({
      cubes: dropCubes(f.d, f.y),
      land: dropCubes(f.d, f.d.landY),
      color: PIECE_COLORS[DROP_TYPES[f.d.type]!],
      size: TERRAIN_CUBE,
    })));
  }

  upgrade(m: UpgradeMsg) {
    const def = WEAPONS[m.weapon]!;
    if (m.player === this.myId) {
      this.hud.announce(`${def.name}!`, def.color);
      this.audio.upgrade();
    } else {
      this.hud.feedLine(`${this.names.get(m.player) ?? "?"} got the ${def.name}`, false);
    }
  }

  snapshot(s: Snapshot, receivedAt: number) {
    this.clock.observe(s.tick, receivedAt);
    this.interp.push(s);
    this.matchPhase = s.phase;
    this.phaseEnd = s.phaseEnd;
    const me = s.players.find(p => p.id === this.myId);
    const before = this.them;
    this.them = s.players.find(p => p.id !== this.myId);
    if (before && this.them && before.id === this.them.id) this.opponentJumps(before, this.them);
    if (!me) return;
    // The server simulated idle inputs while we were silent (hidden tab):
    // continue numbering after them, or our inputs would all be stale.
    if (s.ack > this.seq) this.seq = s.ack;
    if (this.me && me.hp < this.me.hp && me.alive) {
      this.hud.hurt(this.me.hp - me.hp);
      this.audio.hurt();
    }
    const first = !this.me;
    const respawned = !this.alive && me.alive;
    this.me = me;
    if (respawned) this.recoil = 0;
    // The snapshot that first shows us dead was sent within a tick or two of the kill.
    if (this.alive && !me.alive) this.respawnTick = s.tick + RESPAWN_TICKS;
    this.alive = me.alive;
    const teleported = this.predictor.reconcile(me, s.ack, me.alive);
    // Spawns face the arena: adopt the server's view direction whenever we're placed.
    if (first || respawned || teleported) {
      this.input.yaw = dequantYaw(me.yaw);
      this.input.pitch = 0;
    }
  }

  shot(m: ShotMsg) {
    const def = WEAPONS[m.weapon]!;
    const tracer = TRACER[m.weapon]!;
    const visible = this.renderer.opponent.root.isEnabled();
    const from = visible ? this.renderer.opponent.muzzleWorld().clone() : new Vector3(...m.origin);
    for (const [x, y, z] of m.ends) {
      const end = new Vector3(x, y, z);
      this.renderer.fx.tracer(from, end, def.color, tracer.width * 1.2, tracer.life + 0.02);
      this.renderer.fx.burst(end, "#9aa3b5", 3, 3, 0.03);
    }
    this.renderer.fx.flash(from, def.color, 0.08);
    const cam = this.renderer.camera.position;
    this.audio.shot(m.weapon, Math.hypot(m.origin[0] - cam.x, m.origin[1] - cam.y, m.origin[2] - cam.z));
  }

  hit(m: HitMsg) {
    this.hud.hit(m.head, m.killed);
    this.audio.hit(m.head);
    this.opponentFlash = 1;
  }

  kill(m: KillMsg) {
    const name = (id: number) => this.names.get(id) ?? "?";
    const mine = m.killer === this.myId || m.victim === this.myId;
    // Falling out or being crushed by a drop gives the point to the other player.
    const own = m.killer === m.victim;
    const scorer = own ? [...this.names.keys()].find(id => id !== m.victim) ?? -1 : m.killer;
    const how = m.weapon === CRUSHED ? "got crushed" : "fell out";
    const weapon = WEAPONS[m.weapon]?.name ?? "";
    this.hud.feedLine(own ? `${name(m.victim)} ${how} · +1 ${name(scorer)}` : `${name(m.killer)} [${weapon}${m.head ? " ✦" : ""}] ${name(m.victim)}`, mine || scorer === this.myId);
    if (m.victim === this.myId) {
      this.audio.death();
      const p = this.predictor.state;
      this.renderer.fx.burst(new Vector3(p.x, p.y, p.z), PLAYER_COLOR, 24, 6, 0.09);
    } else if (this.opponent) {
      if (scorer === this.myId) this.audio.kill();
      const o = this.opponent;
      for (let i = 0; i < 4; i++) this.renderer.fx.burst(new Vector3(o.x, o.y - 0.75 + i * 0.5, o.z), PLAYER_COLOR, 8, 6, 0.12);
    }
  }

  left(code: number) {
    this.stop();
    this.callbacks.onLeft(code);
  }

  rematch() {
    this.connection?.rematch();
  }

  // ── simulation ───────────────────────────────────────────────────────────
  private fixedTick() {
    if (!this.connection || this.myId < 0 || !this.clock.ready) return;
    const state = this.predictor.state;
    this.input.automatic = WEAPONS[state.weapon]!.automatic;
    const tetrisKeys = this.input.tetrisKeys();
    const playing = this.matchPhase === "playing";
    const cmd: InputCmd = {
      seq: ++this.seq,
      // Never paused: keys count with the mouse free too; only aiming and shooting need it captured.
      buttons: this.input.locked ? this.input.buttons() : this.input.buttons() & ~Button.Fire,
      yaw: quantYaw(this.input.yaw),
      pitch: quantPitch(this.input.pitch),
      tetris: playing ? tetrisKeys : 0,
      viewTick: Math.max(0, Math.round(this.renderTick * VIEW_TICK_SCALE)),
    };
    const wasReloading = state.reload > 0;
    const wasGrounded = state.grounded, wall = state.lastWall;
    const fired = this.predictor.apply(cmd, playing, this.alive);
    // Only fresh inputs get here, never a replay after a correction, so each jump sounds once.
    const now = this.predictor.state;
    if (this.alive && now.lastWall !== 0 && now.lastWall !== wall) this.audio.wallJump(0.5);
    else if (this.alive && wasGrounded && now.vy > 0) this.audio.jump(0.5);
    this.connection.sendInput(cmd);
    if (playing) this.tetrisBoard?.step(cmd.seq, cmd.tetris);
    if (!wasReloading && this.predictor.state.reload > 0 && this.alive) this.audio.reload();
    if (fired) {
      this.input.fired();
      this.localShot(cmd);
    }
  }

  /**
   * Shows the local player's shot at once: the same pellets the server will
   * trace, against the opponent where we're drawing them. Damage only counts
   * when the server confirms it.
   */
  private localShot(cmd: InputCmd) {
    const s = this.predictor.state;
    const def = WEAPONS[s.weapon]!;
    const targets: ShotTarget[] = [];
    const o = this.opponent;
    if (o?.alive) targets.push({ id: 1 - this.myId, hitbox: this.hitbox, x: o.x, y: o.y, z: o.z });
    const origin = eyeOf(s);
    const muzzle = this.renderer.viewModel.muzzleWorld().clone();
    const tracer = TRACER[s.weapon]!;
    for (const dir of shotDirections(cmd, s.weapon, this.myId, s.trigger)) {
      const r = tracePellet(this.physics, origin, dir, def.range, targets);
      const end = new Vector3(r.ex, r.ey, r.ez);
      this.renderer.fx.tracer(muzzle, end, def.color, tracer.width, tracer.life);
      if (r.hitId >= 0) this.renderer.fx.burst(end, PLAYER_COLOR, 3, 3, 0.04);
      else if (r.ex * r.ex + r.ez * r.ez < 30 * 30) this.renderer.fx.burst(end, def.color, 3, 3, 0.03);
    }
    this.renderer.fx.flash(muzzle, def.color, 0.05);
    this.audio.shot(s.weapon);
    // Heavier guns kick harder.
    this.recoil = Math.min(1, this.recoil + Math.min(1, 0.25 + def.headDamage / 12));
  }

  // ── rendering ────────────────────────────────────────────────────────────
  private frame() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (this.clock.ready) this.renderTick = this.clock.tick(now) - this.clock.interpolationDelay();

    this.accumulator += dt;
    let ticks = 0;
    while (this.accumulator >= DT && ticks < MAX_TICKS_PER_FRAME) {
      this.accumulator -= DT;
      this.fixedTick();
      ticks++;
    }
    if (ticks === MAX_TICKS_PER_FRAME) this.accumulator = 0;

    this.updateDrops(now);
    this.updateCamera(dt);
    this.updateOpponent(dt);
    this.renderer.fx.update(dt);
    this.renderer.spinVortex(dt);
    this.updateHud(now, dt);
    this.renderer.scene.render();
    this.renderer.adaptResolution(dt);
  }

  private updateCamera(dt: number) {
    const p = this.predictor;
    const alpha = this.accumulator / DT;
    p.decayCorrection(dt);
    const s = p.state, prev = p.previous, c = p.correction;
    const cam = this.renderer.camera;
    cam.position.set(
      prev.x + (s.x - prev.x) * alpha + c.x,
      prev.y + (s.y - prev.y) * alpha + c.y + EYE_OFFSET,
      prev.z + (s.z - prev.z) * alpha + c.z,
    );
    cam.rotation.set(-this.input.pitch, this.input.yaw, 0);

    // View model: bob with speed, kick on fire, dip when switching weapons.
    const vm = this.renderer.viewModel;
    vm.root.setEnabled(this.alive);
    if (s.weapon !== this.shownWeapon) {
      if (this.shownWeapon >= 0) this.switchAnim = 1;
      this.shownWeapon = s.weapon;
      vm.setWeapon(s.weapon);
    }
    const speed = Math.min(1, Math.hypot(s.vx, s.vz) / MOVE_SPEED) * (s.grounded ? 1 : 0.2);
    this.bob += dt * 9 * speed;
    this.recoil = Math.max(0, this.recoil - dt * 6);
    this.switchAnim = Math.max(0, this.switchAnim - dt * 4);
    // Reloading tips the gun down and back up.
    const reloadTicks = WEAPONS[s.weapon]!.reloadTicks;
    const reload = s.reload > 0 ? Math.sin(Math.PI * (1 - s.reload / reloadTicks)) : 0;
    vm.root.position.set(
      VIEW_MODEL_POSITION.x + Math.cos(this.bob) * 0.008 * speed,
      VIEW_MODEL_POSITION.y + Math.abs(Math.sin(this.bob)) * 0.01 * speed - this.switchAnim * 0.15 - reload * 0.05,
      VIEW_MODEL_POSITION.z - this.recoil * 0.05,
    );
    vm.root.rotation.x = -this.recoil * 0.12 + reload * 0.6;
  }

  /** The enemy jumped or kicked off a wall between two snapshots: play it where and when they're drawn doing it. */
  private opponentJumps(before: PlayerSnapshot, after: PlayerSnapshot) {
    if (!after.alive || !before.alive) return;
    const wall = after.lastWall !== 0 && after.lastWall !== before.lastWall;
    const jump = !wall && before.grounded && !after.grounded && after.vy > 0;
    if (!wall && !jump) return;
    const { gain, pan } = this.spatial(after.x, after.y, after.z);
    // The opponent is drawn interpolationDelay ticks in the past: wait until the jump shows.
    const delay = this.clock.ready ? (this.clock.interpolationDelay() * 1000) / TICK_RATE : 0;
    setTimeout(() => (wall ? this.audio.wallJump(gain, pan) : this.audio.jump(gain, pan)), delay);
  }

  /** Loudness (1 right beside you, fading with distance) and stereo side of a sound at a point. */
  private spatial(x: number, y: number, z: number): { gain: number; pan: number } {
    const s = this.predictor.state;
    const dx = x - s.x, dz = z - s.z;
    const distance = Math.hypot(dx, dz, y - s.y);
    const yaw = this.input.yaw;
    // Right of the view direction (sin yaw, cos yaw) is (cos yaw, -sin yaw).
    const flat = Math.hypot(dx, dz);
    const pan = flat > 0.01 ? (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / flat : 0;
    return { gain: 1 / (1 + (distance * distance) / 36), pan: pan * 0.8 };
  }

  /**
   * Footsteps: one every STRIDE metres walked on the ground. Yours are quiet
   * and centred; the enemy's get louder as they get closer, and come from
   * their side.
   */
  private footsteps(dt: number) {
    const s = this.predictor.state;
    const mine = this.alive && s.grounded ? Math.hypot(s.x - this.lastStep.x, s.z - this.lastStep.z) : 0;
    this.lastStep.x = s.x; this.lastStep.z = s.z;
    // Teleports (respawns, corrections) aren't steps.
    if (mine < 1) this.myStride += mine;
    if (this.myStride >= STRIDE) { this.myStride -= STRIDE; this.audio.step(0.12); }

    const o = this.opponent;
    if (!o) { this.theirStep = null; return; }
    const moved = this.theirStep && o.grounded ? Math.hypot(o.x - this.theirStep.x, o.z - this.theirStep.z) : 0;
    this.theirStep = { x: o.x, z: o.z };
    // Running speed or less; more is a teleport.
    if (moved < 30 * dt + 0.1) this.theirStride += moved;
    if (this.theirStride >= STRIDE) {
      this.theirStride -= STRIDE;
      const { gain, pan } = this.spatial(o.x, o.y, o.z);
      this.audio.step(0.45 * gain, pan);
    }
  }

  private updateOpponent(dt: number) {
    const model = this.renderer.opponent;
    const them = this.them;
    const view = them ? this.interp.sample(them.id, this.renderTick) : null;
    this.opponent = view && view.alive ? { ...view } : null;
    this.footsteps(dt);
    const visible = !!this.opponent && (them!.protectedTicks === 0 || Math.floor(performance.now() / 90) % 2 === 0);
    model.root.setEnabled(visible);
    if (!view) return;
    model.root.position.set(view.x, view.y, view.z);
    model.root.rotation.y = view.yaw;
    model.weaponPivot.rotation.x = -view.pitch;
    model.setWeapon(view.weapon);
    this.opponentFlash = Math.max(0, this.opponentFlash - dt * 8);
    model.material.setFloat("flash", this.opponentFlash * 0.7);
  }

  private updateHud(now: number, dt: number) {
    const hud = this.hud;
    const s = this.predictor.state;
    hud.setHp(this.me?.hp ?? MAX_HP);
    const def = WEAPONS[s.weapon]!;
    hud.setWeapon(s.weapon, s.ammo, s.reload > 0 ? 1 - s.reload / def.reloadTicks : -1);
    this.tetrisPanel.update(this.tetrisBoard, this.input.locked && this.input.playingTetris);
    const myName = this.names.get(this.myId) ?? "You";
    const theirId = [...this.names.keys()].find(id => id !== this.myId);
    hud.setScores(myName, this.me?.score ?? 0, theirId === undefined ? "waiting…" : this.names.get(theirId)!, this.them?.score ?? 0);

    const serverNow = this.clock.ready ? this.clock.tick(now) : 0;
    if (this.matchPhase === "waiting") hud.setCenter(this.winner >= 0 ? "Opponent left — waiting for a new challenger" : "Waiting for an opponent…");
    else if (this.matchPhase === "countdown") {
      const secs = Math.max(1, Math.ceil((this.phaseEnd - serverNow) / TICK_RATE));
      if (secs !== this.lastCountdown) { this.lastCountdown = secs; this.audio.tick(); }
      hud.setCenter(String(secs));
    } else if (this.matchPhase === "ended") hud.setCenter(this.winner === this.myId ? "Victory" : "Defeat");
    else if (!this.alive) {
      const secs = Math.max(1, Math.ceil((this.respawnTick - serverNow) / TICK_RATE));
      hud.setCenter(`Respawning in ${secs}`);
    }
    else hud.setCenter("");
    if (this.matchPhase !== "countdown") this.lastCountdown = -1;

    this.statsTimer -= dt;
    if (this.statsTimer <= 0) {
      this.statsTimer = 0.5;
      const fps = Math.round(this.renderer.engine.getFps());
      const ping = this.connection ? Math.round(this.connection.ping) : 0;
      const scale = Math.round(this.renderer.renderScale * 100);
      hud.setStats(`${fps} fps · ${ping} ms${scale < 100 ? ` · ${scale}% res` : ""}`);
    }
  }

  dispose() {
    this.stop();
    this.physics.removeHitbox(this.hitbox);
  }
}
