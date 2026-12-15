import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  DT, dequantYaw, EYE_OFFSET, MAX_HP, MOVE_SPEED, TICK_RATE, VIEW_TICK_SCALE, WEAPONS,
  eyeOf, quantPitch, quantYaw, shotDirections, spawnState, SPAWNS, tracePellet,
  type ArenaPhysics, type Hitbox, type HitMsg, type InputCmd, type KillMsg, type Phase, type PhaseMsg,
  type PlayerSnapshot, type RosterEntry, type ShotMsg, type ShotTarget, type Snapshot, type WelcomeMsg,
} from "@42tris/tetraim";
import { Interpolator, Predictor, ServerClock, type RemoteView } from "@42tris/tetraim/client";
import type { ArenaAudio } from "./audio";
import type { ArenaHud } from "./hud";
import type { ArenaInput } from "./input";
import type { ArenaConnection, ArenaEvents } from "./net";
import { PLAYER_COLOR, type TetraimRenderer } from "./render";

const MAX_TICKS_PER_FRAME = 5;

export interface GameCallbacks {
  /** Phase or overlay-relevant state changed. */
  onPhase(phase: Phase, winner: number, myId: number): void;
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
  private seq = 0;
  private accumulator = 0;
  private lastFrame = 0;
  private renderTick = 0;
  private opponent: RemoteView | null = null;
  private lastCountdown = -1;

  // Feel.
  private recoil = 0;
  private bob = 0;
  private switchAnim = 0;
  private shownWeapon = -1;
  private opponentFlash = 0;
  private statsTimer = 0;

  constructor(
    private readonly renderer: TetraimRenderer,
    private readonly physics: ArenaPhysics,
    private readonly input: ArenaInput,
    private readonly hud: ArenaHud,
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
    this.callbacks.onPhase(m.phase, m.winner, this.myId);
  }

  snapshot(s: Snapshot, receivedAt: number) {
    this.clock.observe(s.tick, receivedAt);
    this.interp.push(s);
    this.matchPhase = s.phase;
    this.phaseEnd = s.phaseEnd;
    const me = s.players.find(p => p.id === this.myId);
    this.them = s.players.find(p => p.id !== this.myId);
    if (!me) return;
    if (this.me && me.hp < this.me.hp && me.alive) {
      this.hud.hurt(this.me.hp - me.hp);
      this.audio.hurt();
    }
    const first = !this.me;
    const respawned = !this.alive && me.alive;
    this.me = me;
    if (respawned) this.recoil = 0;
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
    const visible = this.renderer.opponent.root.isEnabled();
    const from = visible ? this.renderer.opponent.muzzleWorld().clone() : new Vector3(...m.origin);
    for (const [x, y, z] of m.ends) {
      const end = new Vector3(x, y, z);
      this.renderer.fx.tracer(from, end, def.color, def.pellets > 1 ? 0.012 : m.weapon === 2 ? 0.035 : 0.018, m.weapon === 2 ? 0.25 : 0.08);
      this.renderer.fx.burst(end, "#9aa3b5", m.weapon === 1 ? 1 : 3, 3, 0.03);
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
    const weapon = WEAPONS[m.weapon]!.name;
    const mine = m.killer === this.myId || m.victim === this.myId;
    this.hud.feedLine(m.killer === m.victim ? `${name(m.victim)} fell out` : `${name(m.killer)} [${weapon}${m.head ? " ✦" : ""}] ${name(m.victim)}`, mine);
    if (m.victim === this.myId) {
      this.audio.death();
      const p = this.predictor.state;
      this.renderer.fx.burst(new Vector3(p.x, p.y, p.z), PLAYER_COLOR, 24, 6, 0.09);
    } else if (this.opponent) {
      if (m.killer === this.myId) this.audio.kill();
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
    const cmd: InputCmd = {
      seq: ++this.seq,
      buttons: this.input.locked ? this.input.buttons() : 0,
      yaw: quantYaw(this.input.yaw),
      pitch: quantPitch(this.input.pitch),
      weapon: this.input.weapon,
      viewTick: Math.max(0, Math.round(this.renderTick * VIEW_TICK_SCALE)),
    };
    const fired = this.predictor.apply(cmd, this.matchPhase === "playing", this.alive);
    this.connection.sendInput(cmd);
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
    for (const dir of shotDirections(cmd, s.weapon, this.myId)) {
      const r = tracePellet(this.physics, origin, dir, def.range, targets);
      const end = new Vector3(r.ex, r.ey, r.ez);
      this.renderer.fx.tracer(muzzle, end, def.color, def.pellets > 1 ? 0.01 : s.weapon === 2 ? 0.03 : 0.014, s.weapon === 2 ? 0.25 : 0.07);
      if (r.hitId >= 0) this.renderer.fx.burst(end, PLAYER_COLOR, s.weapon === 1 ? 1 : 3, 3, 0.04);
      else if (r.ex * r.ex + r.ez * r.ez < 30 * 30) this.renderer.fx.burst(end, def.color, s.weapon === 1 ? 1 : 3, 3, 0.03);
    }
    this.renderer.fx.flash(muzzle, def.color, 0.05);
    this.audio.shot(s.weapon);
    this.recoil = Math.min(1, this.recoil + (s.weapon === 2 ? 1 : s.weapon === 1 ? 0.8 : 0.35));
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

    this.updateCamera(dt);
    this.updateOpponent(dt);
    this.renderer.fx.update(dt);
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
    vm.root.position.set(
      0.2 + Math.cos(this.bob) * 0.008 * speed,
      -0.19 + Math.abs(Math.sin(this.bob)) * 0.01 * speed - this.switchAnim * 0.15,
      0.42 - this.recoil * 0.06,
    );
    vm.root.rotation.x = -this.recoil * 0.12;
  }

  private updateOpponent(dt: number) {
    const model = this.renderer.opponent;
    const them = this.them;
    const view = them ? this.interp.sample(them.id, this.renderTick) : null;
    this.opponent = view && view.alive ? { ...view } : null;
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
    hud.setWeapon(s.weapon, s.cooldown / Math.max(1, WEAPONS[s.weapon]!.cooldownTicks));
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
    else if (!this.alive) hud.setCenter("Respawning…");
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
