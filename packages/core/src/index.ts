export * from "./pieces";
export * from "./board";
export * from "./board-edges";
export * from "./rng";
export * from "./bag";
export * from "./game";
export * from "./finesse";
export * from "./movegen";
export { kicksFor } from "./kicks";
export { GAME_STATE_VERSION, type GameState } from "./game-state";
export * from "./handling";
export * from "./rules";
export * from "./lock-profile";
export * from "./marathon-plus";
export * from "./blitz";
export * from "./singleplayer";

export function version(): string {
  return "0.1.0";
}
