import { describe, expect, test } from "bun:test";
import {
  BLITZ_TIME_MS,
  DEFAULT_HANDLING,
  Input,
  ROWS,
  SPAWN_Y,
  canPlace,
  clearRows,
  place,
  type Game,
  type InputId,
} from "@42tris/core";
import {
  BLITZ_MODE_ID,
  SPRINT_MODE_ID,
  MatchPlayback,
  SprintDriver,
  SprintRecorder,
  decodeReplayJson,
  encodeReplay,
  isBlitzReplay,
  isSprintReplay,
  sealReplay,
  verifyReplayExecution,
  verifyReplayIntegrity,
  verifySprintReplayExecution,
  type BlitzReplay,
} from "./index";

const handling = { ...DEFAULT_HANDLING, arr: 0, sdarr: 0 };

// same weights as the Sprint recorder fixture bot
function bestPlacement(game: Game): { rot: number; x: number } | undefined {
  let best: { rot: number; x: number; score: number } | undefined;
  for (let rot = 0; rot < 4; rot++) {
    for (let x = -3; x < game.width; x++) {
      if (!canPlace(game.board, game.piece, rot, x, SPAWN_Y)) continue;
      let y = SPAWN_Y;
      while (canPlace(game.board, game.piece, rot, x, y + 1)) y++;
      const board = game.board.slice();
      place(board, game.piece, rot, x, y);
      const { rows } = clearRows(board);
      let holes = 0;
      const heights: number[] = [];
      for (let column = 0; column < game.width; column++) {
        let height = 0;
        for (let row = 0; row < ROWS; row++) {
          if (board[row * game.width + column] === 0) { if (height) holes++; } else height ||= ROWS - row;
        }
        heights.push(height);
      }
      const bumpiness = heights.slice(1).reduce((sum, height, i) => sum + Math.abs(height - heights[i]), 0);
      const score = rows.length * 10000 - holes * 500 - heights.reduce((a, b) => a + b) * 5
        - bumpiness * 10 - Math.max(...heights) * 20;
      if (!best || score > best.score) best = { rot, x, score };
    }
  }
  return best;
}

async function playBlitz(recorder: SprintRecorder, start: number) {
  let now = start;
  let pieces = 0;
  const send = (input: InputId) => { now += 60; recorder.apply(input, now); };
  while (recorder.result === null && pieces < 2000) {
    now += 400;
    recorder.tick(now);
    const target = bestPlacement(recorder.game);
    if (!target) break;
    for (let guard = 0; recorder.game.rot !== target.rot && guard < 4; guard++) send(Input.RotateCw);
    for (let guard = 0; recorder.game.x !== target.x && guard < 20; guard++) {
      const right = target.x > recorder.game.x;
      send(right ? Input.RightDown : Input.LeftDown);
      send(right ? Input.RightUp : Input.LeftUp);
    }
    // every third piece soft drops first, so drop points of both kinds are replayed
    if (pieces++ % 3 === 0) { send(Input.SoftDropDown); send(Input.SoftDropUp); }
    send(Input.HardDrop);
  }
  const replay = await recorder.finish();
  if (!replay || !recorder.json) throw new Error(`Recording failed: ${recorder.error?.message ?? recorder.status}`);
  return { replay, json: recorder.json };
}

describe("Blitz replays", () => {
  test("a full two-minute run records, decodes, verifies and plays back to the same score and level", async () => {
    const recorder = new SprintRecorder(77, 5000, handling, { mode: "blitz" });
    expect(recorder.mode).toBe("blitz");
    const { replay, json } = await playBlitz(recorder, 5000);
    const live = recorder.result!;
    expect(live).toMatchObject({ outcome: "complete", elapsedMs: BLITZ_TIME_MS });
    expect(live.blitz!.score).toBeGreaterThan(0);
    expect(live.blitz!.level).toBeGreaterThan(1);
    expect(replay.mode).toEqual({ id: BLITZ_MODE_ID, version: 1, config: { timeMs: BLITZ_TIME_MS } });
    expect(replay.end).toMatchObject({ status: "complete", reason: "time" });
    expect(replay.summary).toMatchObject({ outcome: "complete", elapsedMs: BLITZ_TIME_MS, score: live.blitz!.score, level: live.blitz!.level });

    const decoded = await decodeReplayJson(json);
    expect(isBlitzReplay(decoded)).toBe(true);
    expect(decoded).toEqual(replay);
    const verification = await verifyReplayExecution(decoded);
    if (!("result" in verification)) throw new Error("Expected a timed replay");
    expect(verification.result).toEqual(live);

    const driver = new SprintDriver(replay.initial, "blitz");
    for (const record of replay.records) driver.apply(record);
    expect(driver.result).toEqual(live);
    expect(driver.blitz).toEqual({ score: live.blitz!.score, level: live.blitz!.level, remainingMs: 0 });
  }, 60_000);

  test("a top-out records as stopped and replays to the same score", async () => {
    const recorder = new SprintRecorder(5, 0, handling, { mode: "blitz" });
    for (let now = 10; recorder.result === null && now < 5000; now += 10) recorder.apply(Input.HardDrop, now);
    const replay = await recorder.finish() as BlitzReplay;
    expect(replay.end).toMatchObject({ status: "stopped", reason: "top-out" });
    expect(replay.summary).toMatchObject({ outcome: "failed", topOut: true, score: recorder.result!.blitz!.score });
    expect(replay.summary.score).toBeGreaterThan(0);
    await expect(MatchPlayback.create(replay)).rejects.toThrow("Only competitive Match replays");
    expect((await verifySprintReplayExecution(replay)).result).toEqual(recorder.result!);
  });

  test("pause does not stop the Blitz clock and is journaled as a tick", async () => {
    const recorder = new SprintRecorder(9, 0, handling, { mode: "blitz" });
    recorder.apply(Input.LeftDown, 0);
    recorder.setPaused(true, 1000);
    expect(recorder.paused).toBe(false);
    recorder.tick(5000);
    expect(recorder.elapsedMs).toBe(5000);
    recorder.tick(BLITZ_TIME_MS + 1);
    const replay = await recorder.finish();
    expect(replay!.summary.elapsedMs).toBeLessThanOrEqual(BLITZ_TIME_MS);
    expect(replay!.records.some(record => record.op.type === "pause")).toBe(false);
  });

  test("a forged score, end reason or time limit is rejected", async () => {
    const recorder = new SprintRecorder(5, 0, handling, { mode: "blitz" });
    for (let now = 10; recorder.result === null && now < 5000; now += 10) recorder.apply(Input.HardDrop, now);
    const replay = await recorder.finish() as BlitzReplay;
    const { integrity: _, ...unsigned } = replay;
    const forged = await sealReplay({ ...unsigned, summary: { ...unsigned.summary, score: unsigned.summary.score + 1 } });
    await expect(verifySprintReplayExecution(forged)).rejects.toThrow("Blitz score mismatch");
    const wrongReason = await sealReplay({ ...unsigned, end: { ...unsigned.end, reason: "time" } });
    await expect(verifySprintReplayExecution(wrongReason)).rejects.toThrow("Blitz end mismatch");
    const wrongTime = JSON.parse(encodeReplay(replay));
    wrongTime.mode.config.timeMs = 60_000;
    await expect(decodeReplayJson(JSON.stringify(wrongTime))).rejects.toThrow();
  });

  test("a Sprint replay recorded before Blitz existed still decodes, verifies and stays Sprint", async () => {
    const json = await Bun.file(new URL("./fixtures/sprint-v1.json", import.meta.url)).text();
    const replay = await decodeReplayJson(json);
    expect(replay.mode.id).toBe(SPRINT_MODE_ID);
    expect(isSprintReplay(replay)).toBe(true);
    expect(isBlitzReplay(replay)).toBe(false);
    await verifyReplayIntegrity(replay);
    const verification = await verifySprintReplayExecution(replay);
    expect(verification.result.outcome).toBe("failed");
    expect(verification.result.blitz).toBeUndefined();
    expect(encodeReplay(replay)).toBe(json.trim());
  });
});
