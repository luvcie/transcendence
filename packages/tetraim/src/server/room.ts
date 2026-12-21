import { randomInt } from "node:crypto";
import { Room, type Client } from "@colyseus/core";
import { TICK_MS } from "../constants";
import { ArenaPhysics, loadRapier } from "../physics";
import { decodeInput, Msg } from "../protocol";
import { Match, type MatchPeer } from "./match";

export interface JoinOptions { name?: string; private?: boolean; handling?: unknown }

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_CATCH_UP_TICKS = 5;

const peerOf = (client: Client): MatchPeer => ({ send: (type, bytes) => client.sendBytes(type, bytes) });

/**
 * Colyseus adapter for a Match: room lifecycle, matchmaking, byte messages
 * and the fixed 60 Hz clock. Rooms carry no Colyseus schema state; all game
 * data travels as MessagePack-encoded byte messages.
 */
export class TetraimRoom extends Room {
  override maxClients = 2;
  override maxMessagesPerSecond = 240;

  private physics!: ArenaPhysics;
  private match!: Match;
  private accumulator = 0;
  private lastError = 0;

  static generateCode(): string {
    let code = "";
    for (let i = 0; i < 6; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    return code;
  }

  override async onCreate(options: JoinOptions = {}) {
    this.roomId = TetraimRoom.generateCode();
    if (options.private) await this.setPrivate(true);
    this.physics = new ArenaPhysics(await loadRapier());
    this.match = new Match(this.physics, this.roomId);

    this.onMessageBytes(Msg.Input, (client, bytes: Uint8Array) => {
      const cmd = decodeInput(bytes);
      if (cmd) this.match.queueInput(client.sessionId, cmd);
    });
    this.onMessageBytes(Msg.Rematch, client => this.match.requestRematch(client.sessionId));
    this.setSimulationInterval(delta => this.update(delta), TICK_MS);
  }

  override onJoin(client: Client, options: JoinOptions = {}) {
    this.match.join(client.sessionId, peerOf(client), options.name, options.handling);
  }

  override onDrop(client: Client) {
    // Hold the seat briefly: the SDK reconnects on its own after a network blip.
    this.allowReconnection(client, 8);
  }

  override onReconnect(client: Client) {
    this.match.reconnect(client.sessionId, peerOf(client));
  }

  override onLeave(client: Client) {
    this.match.leave(client.sessionId);
  }

  override onDispose() {
    this.physics?.free();
  }

  private update(deltaMs: number) {
    // Fixed ticks from a measured clock; after a stall, catch up a few ticks and drop the rest.
    this.accumulator = Math.min(this.accumulator + deltaMs, TICK_MS * MAX_CATCH_UP_TICKS);
    while (this.accumulator >= TICK_MS) {
      this.accumulator -= TICK_MS;
      try {
        this.match.step();
      } catch (error) {
        // A bug in one tick must not freeze the match for both players: log it (once a second at most) and carry on.
        const now = Date.now();
        if (now - this.lastError > 1000) { this.lastError = now; console.error(`tetraim room ${this.roomId}: tick failed`, error); }
      }
    }
  }
}
