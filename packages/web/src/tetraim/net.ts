import { Client, type Room } from "@colyseus/sdk";
import type { Handling } from "@42tris/core";
import {
  decodeHit, decodeKill, decodePhase, decodeRoster, decodeShot, decodeSnapshot, decodeTetris, decodeDrops, decodeUpgrade, decodeWelcome,
  encodeInput, Msg, type HitMsg, type InputCmd, type KillMsg, type PhaseMsg, type RosterEntry, type ShotMsg, type Snapshot,
  type TetrisSync, type DropsMsg, type UpgradeMsg, type WelcomeMsg,
} from "@42tris/tetraim";

/**
 * Where the Colyseus server lives: mounted under /colyseus on the site's own
 * server (Vite proxies it in development). VITE_TETRAIM_URL overrides it at
 * build time for a separately hosted game server.
 */
export function tetraimEndpoint(location: Location): string {
  const configured = import.meta.env.VITE_TETRAIM_URL as string | undefined;
  return configured || `${location.origin}/colyseus`;
}

export interface ArenaEvents {
  welcome(m: WelcomeMsg): void;
  snapshot(s: Snapshot, receivedAt: number): void;
  shot(m: ShotMsg): void;
  hit(m: HitMsg): void;
  kill(m: KillMsg): void;
  roster(r: RosterEntry[]): void;
  phase(m: PhaseMsg): void;
  tetris(m: TetrisSync): void;
  upgrade(m: UpgradeMsg): void;
  drops(m: DropsMsg): void;
  left(code: number): void;
}

export type JoinMode = { kind: "quick" } | { kind: "create" } | { kind: "join"; code: string };

/** One Colyseus room connection; every message is MessagePack bytes. */
export class ArenaConnection {
  private latency = 0;
  private pingTimer: ReturnType<typeof setInterval> | undefined;

  private constructor(private readonly room: Room) {}

  static async open(endpoint: string, mode: JoinMode, name: string, events: ArenaEvents, handling?: Handling): Promise<ArenaConnection> {
    const client = new Client(endpoint);
    const options = { name, handling };
    const room = mode.kind === "quick" ? await client.joinOrCreate("tetraim", options)
      : mode.kind === "create" ? await client.create("tetraim", { ...options, private: true })
      : await client.joinById(mode.code.trim().toUpperCase(), options);
    const connection = new ArenaConnection(room);
    room.onMessage(Msg.Welcome, (b: Uint8Array) => events.welcome(decodeWelcome(b)));
    room.onMessage(Msg.Snapshot, (b: Uint8Array) => events.snapshot(decodeSnapshot(b), performance.now()));
    room.onMessage(Msg.Shot, (b: Uint8Array) => events.shot(decodeShot(b)));
    room.onMessage(Msg.Hit, (b: Uint8Array) => events.hit(decodeHit(b)));
    room.onMessage(Msg.Kill, (b: Uint8Array) => events.kill(decodeKill(b)));
    room.onMessage(Msg.Roster, (b: Uint8Array) => events.roster(decodeRoster(b)));
    room.onMessage(Msg.Phase, (b: Uint8Array) => events.phase(decodePhase(b)));
    room.onMessage(Msg.Tetris, (b: Uint8Array) => events.tetris(decodeTetris(b)));
    room.onMessage(Msg.Upgrade, (b: Uint8Array) => events.upgrade(decodeUpgrade(b)));
    room.onMessage(Msg.Drops, (b: Uint8Array) => {
      const m = decodeDrops(b);
      if (m) events.drops(m);
    });
    room.onLeave(code => {
      clearInterval(connection.pingTimer);
      events.left(code);
    });
    connection.pingTimer = setInterval(() => room.ping(ms => { connection.latency = ms; }), 2000);
    room.ping(ms => { connection.latency = ms; });
    return connection;
  }

  get code(): string { return this.room.roomId; }
  get ping(): number { return this.latency; }

  sendInput(cmd: InputCmd) {
    this.room.sendBytes(Msg.Input, encodeInput(cmd));
  }

  rematch() {
    this.room.sendBytes(Msg.Rematch, new Uint8Array(0));
  }

  async leave() {
    clearInterval(this.pingTimer);
    try { await this.room.leave(true); } catch { /* already gone */ }
  }
}
