import { spawn } from "node:child_process";
import { once } from "node:events";
import { expect, test, type Page } from "@playwright/test";
import { mockMusic } from "./mock-music";

const sizes = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 1160, height: 684 },
];

async function widths(page: Page) {
  const result = [];
  for (const viewport of sizes) {
    await page.setViewportSize(viewport);
    const board = (await page.locator(".playfield .board-frame").boundingBox())!;
    result.push(board.width);
    expect(board.y + board.height).toBeLessThanOrEqual(viewport.height);
  }
  return result;
}

test("Sprint, Marathon+ and Blitz share desktop zoom and remember typed changes", async ({ page }) => {
  await mockMusic(page);
  for (const mode of ["Sprint 40L", "Marathon+", "Blitz"]) {
    await page.goto("/");
    await page.getByRole("button", { name: mode }).first().click();
    if (mode === "Sprint 40L") {
      await page.getByRole("group", { name: "Sprint 40L options" }).getByRole("button", { name: "Play", exact: true }).click();
    }
    await expect(page.locator("#board")).toBeVisible();
    expect(await widths(page)).toEqual([260, 300, 420, 230]);
  }
  await page.setViewportSize(sizes[1]);
  await page.locator("#nav-settings-button").click();
  const percent = page.getByLabel("Board zoom in percent");
  const board = page.locator(".playfield .board-frame");
  await percent.fill("130");
  expect((await board.boundingBox())!.width).toBeGreaterThan(300);
  await percent.fill("60");
  await expect(page.getByRole("slider", { name: "Board zoom" })).toHaveValue("60");
  expect((await board.boundingBox())!.width).toBe(180);
  await page.reload();
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  await expect(board).toBeVisible();
  expect((await board.boundingBox())!.width).toBe(180);
  await page.locator("#nav-settings-button").click();
  await page.getByRole("slider", { name: "Board zoom" }).press("ArrowRight");
  await expect(percent).toHaveValue("61");
});

test("small boards leave room for the first move prompt and below-board label", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("42tris.boardZoom", "50");
    localStorage.setItem("42tris.loadoutPosition", "bottom");
    localStorage.setItem("42tris.showFinesse", "true");
  });
  await page.goto("/");
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  for (const viewport of [...sizes, { width: 720, height: 480 }]) {
    await page.setViewportSize(viewport);
    const [stats, hint, label] = await page.evaluate(() =>
      ["#game-stats", "#zen-status", "#gameplay-loadout"].map(s => document.querySelector(s)!.getBoundingClientRect().toJSON()));
    expect(hint.top).toBeGreaterThanOrEqual(stats.bottom);
    expect(label.top).toBeGreaterThanOrEqual(hint.bottom);
    expect(label.bottom).toBeLessThanOrEqual(viewport.height);
  }
});

// The normal browser suite only serves the frontend. Give these two guests a
// separate in-memory room on a free port, using the same production build.
test("a live duel fits two equal boards beside the music case", async ({ page, browser }) => {
  test.setTimeout(60_000);
  const guest = await browser.newPage();
  const server = spawn("bun", ["-e", `
    import { createApp } from "../server/src/app";
    const app = createApp({ production: true }).listen({ hostname: "127.0.0.1", port: 0 });
    await app.modules;
    console.log(app.server.url.href);
  `], { stdio: ["ignore", "pipe", "inherit"] });
  try {
    const [address] = await once(server.stdout, "data");
    const url = address.toString().trim();
    for (const player of [page, guest]) {
      await mockMusic(player);
      await player.goto(url);
      await player.locator("#online-button").click();
    }
    await page.locator("[data-create]").click();
    await expect(page.locator("[data-code]")).toHaveText(/^Room .{6}$/);
    await guest.getByLabel("Room code").fill((await page.locator("[data-code]").innerText()).slice(-6));
    await guest.locator("[data-join] button").click();
    await guest.locator("button[data-ready]").click();
    await page.locator("button[data-ready]").click();
    await page.bringToFront();
    await expect(page.locator("main[data-view=playing]")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#now-playing")).toBeVisible();
    await page.setViewportSize({ width: 1023, height: 720 });
    await expect(page.locator(".room-bar [data-leave]")).toBeVisible();
    await page.locator(".room-bar [data-details]").click();
    await expect(page.locator("[data-room-dialog]")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.setViewportSize({ width: 1024, height: 720 });
    await expect(page.locator(".room-bar .actions")).toBeHidden();
    // A connection notice above the room bar must leave the round info in the header.
    const [header, round] = await page.evaluate(() => {
      const status = document.querySelector<HTMLElement>("#online [data-status]")!;
      const hidden = status.hidden;
      status.hidden = false;
      const boxes = [".app-header", ".room-identity"].map(s => document.querySelector(s)!.getBoundingClientRect().toJSON());
      status.hidden = hidden;
      return boxes;
    });
    expect(round.height).toBeGreaterThan(0);
    expect(round.top).toBeGreaterThanOrEqual(header.top);
    expect(round.bottom).toBeLessThanOrEqual(header.bottom);

    await page.locator("[data-skin]").evaluate(el => el.textContent = "Very long skin name ".repeat(10));
    for (const viewport of sizes) {
      await page.setViewportSize(viewport);
      const [local, other, field, music, label, name] = await page.evaluate(() =>
        [".playfield .board-frame", ".opponent .board-frame", ".playfield", "#now-playing", "#gameplay-loadout", ".opponent-label"]
          .map(selector => document.querySelector(selector)!.getBoundingClientRect().toJSON()));
      expect(other.width).toBe(local.width);
      expect(other.y).toBe(local.y);
      expect(music.width).toBeGreaterThan(0);
      expect(music.right).toBeLessThan(field.left);
      expect(label.left).toBeGreaterThanOrEqual(other.right);
      expect(name.bottom).toBeLessThanOrEqual(viewport.height);
    }
    expect(await widths(page)).toEqual([260, 300, 420, 230]);
    await page.setViewportSize(sizes[1]);
    await page.locator("#nav-settings-button").click();
    await page.getByLabel("Board zoom in percent").fill("60");
    await page.keyboard.press("Escape");
    await expect(page.locator("#now-playing")).toBeVisible();
    for (const board of await page.locator(".board-frame").all()) expect((await board.boundingBox())!.width).toBe(180);

    // The transparent spawn area extends above the field. It must not swallow
    // clicks on the results bar when the round ends.
    await page.locator("#nav-settings-button").click();
    await page.getByLabel("Board zoom in percent").fill("100");
    await page.keyboard.press("Escape");
    const playing = page.locator("main[data-view=playing]");
    for (let i = 0; i < 30 && await playing.isVisible(); i++) {
      await page.keyboard.press("Space", { delay: 50 });
    }
    // The results can appear before the server finishes verifying the replay.
    await expect.poll(async () => {
      const response = page.waitForResponse("**/api/rooms/*/replay");
      await page.getByRole("button", { name: "Watch replay" }).click();
      return (await response).status();
    }, { timeout: 10_000 }).not.toBe(202);
    const replayBoards = page.locator(".match-replay-grid .board-frame");
    await expect(replayBoards).toHaveCount(2);
    const wide = (await replayBoards.first().boundingBox())!;
    expect((await replayBoards.last().boundingBox())!.width).toBe(wide.width);
    await page.setViewportSize({ width: 1440, height: 600 });
    await expect.poll(async () => (await replayBoards.first().boundingBox())!.width).toBeLessThan(wide.width);
  } finally {
    server.kill();
    await guest.close();
  }
});
