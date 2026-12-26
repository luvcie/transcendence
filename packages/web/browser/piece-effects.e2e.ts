import { expect, test, type Page } from "@playwright/test";
import { mockMusic } from "./mock-music";

test.beforeEach(async ({ page }) => {
  await mockMusic(page);
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
});

// Sample the same frame even when CI is slower than the 125ms placement flash.
async function drop(page: Page) {
  await page.keyboard.press("Space");
  await page.clock.runFor(64);
  return page.evaluate(() => {
    const board = document.querySelector<HTMLCanvasElement>("#board")!;
    const overlay = document.querySelector<HTMLCanvasElement>("#board + canvas");
    const pixels = overlay?.getContext("2d")!.getImageData(0, 0, overlay.width, overlay.height).data;
    const painted = pixels?.some((value, i) => i % 4 === 3 && value > 0) ?? false;
    return { painted, moved: getComputedStyle(board).translate !== "none", offset: board.parentElement!.style.translate };
  });
}

async function startZen(page: Page) {
  await page.getByRole("button", { name: /^Zen\b/ }).click();
  await page.getByRole("group", { name: "Zen options", exact: true }).getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("#game-view")).toBeVisible();
  await page.clock.runFor(300); // Zen has a 250ms ready delay.
}

async function choose(page: Page, label: string) {
  await page.locator("#nav-settings-button").click();
  await page.getByRole("combobox", { name: "Piece effects" }).selectOption({ label });
  await page.keyboard.press("Escape");
}

for (const deviceScaleFactor of [1, 2]) {
  test.describe(`piece effects at ${deviceScaleFactor}x`, () => {
    test.use({ deviceScaleFactor });

    test("the overlay stays on the board during a hard drop", async ({ page }) => {
      await page.goto("/");
      await startZen(page);
      expect((await drop(page)).painted).toBe(true);
      const board = await page.locator("#board").boundingBox();
      expect(board).not.toBeNull();
      expect(await page.locator("#board + canvas").boundingBox()).toEqual(board);
    });
  });
}

test("piece effects follow the chosen style and Off draws nothing", async ({ page }) => {
  await page.goto("/");
  await startZen(page);
  await expect(page.locator("#piece-effects")).toHaveValue("techmino");
  // techmino bounces the field down on every hard drop
  const techmino = await drop(page);
  expect(techmino.painted).toBe(true);
  expect(techmino.moved).toBe(true);
  expect(techmino.offset).toMatch(/^0px [1-9]/);

  // jstris+ only shakes on line clears, a plain hard drop does not move the board
  await choose(page, "Jstris+");
  expect((await drop(page)).offset).toBe("");

  await choose(page, "Off");
  const off = await drop(page);
  expect(off.painted).toBe(false);
  expect(off.offset).toBe("");

  await page.reload();
  await expect(page.locator("#piece-effects")).toHaveValue("off");
});

for (const strength of [0, 100]) {
  test(`Jstris+ clear shake at ${strength}% is independent of hard drop shake`, async ({ page }) => {
    await page.goto("/");
    await page.locator("#nav-settings-button").click();
    await page.getByLabel("Piece effects").selectOption("jstris");
    await page.getByLabel("Zen board width").selectOption("4");
    await page.locator("#board-shake").press("Space");
    await page.getByLabel("Board shake strength").press("Home");
    await page.getByLabel("Jstris+ line clear shake").press(strength ? "End" : "Home");
    await page.reload();
    await expect(page.locator("#board-shake")).not.toBeChecked();
    await expect(page.locator("#board-shake-strength")).toHaveValue("0");
    await expect(page.locator("#jstris-clear-shake-strength")).toHaveValue(String(strength));
    // Seed 16 opens with a horizontal I, which clears a four-wide Zen board.
    await page.evaluate(() => {
      const random = crypto.getRandomValues.bind(crypto);
      crypto.getRandomValues = array => {
        if (array instanceof Uint32Array && array.length === 1) {
          crypto.getRandomValues = random;
          array[0] = 16;
          return array;
        }
        return random(array);
      };
    });
    await startZen(page);
    const clear = await drop(page);
    await expect(page.locator("#line-count")).toHaveText("1");
    expect(clear.painted).toBe(true);
    expect(clear.moved).toBe(false);
    expect(!!clear.offset).toBe(strength > 0);
  });
}

test("reduced motion suppresses both shake and piece effects without changing the saved style", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await startZen(page);
  const still = await drop(page);
  expect(still.moved).toBe(false);
  expect(still.offset).toBe("");
  expect(still.painted).toBe(false);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction(() => !matchMedia("(prefers-reduced-motion: reduce)").matches);
  await expect(page.locator("#piece-effects")).toHaveValue("techmino");
  expect((await drop(page)).painted).toBe(true);
});

test.describe("phone display settings", () => {
  test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });

  test("shake controls fit a narrow screen and discard invalid saved strengths", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("42tris.boardShakeStrength", "-20");
      localStorage.setItem("42tris.jstrisClearShake", " ");
    });
    await page.goto("/");
    await page.locator("#nav-settings-button").tap();
    await page.locator("#display-search").fill("shake");
    const strength = page.getByLabel("Board shake strength");
    const clear = page.getByLabel("Jstris+ line clear shake");
    await expect(strength).toHaveValue("50");
    await expect(clear).toHaveValue("100");
    for (const slider of [strength, clear]) {
      await slider.scrollIntoViewIfNeeded();
      await expect(slider).toBeInViewport({ ratio: 1 });
    }
  });
});
