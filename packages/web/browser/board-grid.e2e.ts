import { expect, test } from "@playwright/test";
import { PNG } from "pngjs";

for (const scale of [1, 1.25, 1.5, 2]) {
  for (const fastSkins of [false, true]) {
    test(`small board grid remains visible at ${scale}x${fastSkins ? " with fast skins" : ""}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: 504, height: 526 }, deviceScaleFactor: scale, hasTouch: true, isMobile: true,
      });
      try {
        const page = await context.newPage();
        if (fastSkins) await page.addInitScript(() => localStorage.setItem("42tris.fastSkins", "true"));
        await page.goto("/");
        await page.getByRole("button", { name: /^Sprint 40L/ }).click();
        await page.getByRole("group", { name: "Sprint 40L options" }).getByRole("button", { name: "Play", exact: true }).click();
        const board = page.locator("#board");
        await expect(board).toBeVisible();
        await page.waitForTimeout(500);
        const box = (await board.boundingBox())!;
        const image = PNG.sync.read(await page.screenshot({ scale: "css", animations: "disabled" }));
        const bright = (x: number, y: number) => {
          const i = (Math.round(y) * image.width + Math.round(x)) * 4;
          return image.data[i] > 28 && Math.abs(image.data[i] - image.data[i + 1]) < 4;
        };
        const cell = box.width / 10;
        let visible = 0, segments = 0;
        // Sample grid segments above the ghost and below the spawn area.
        for (let row = 1; row <= 8; row++) {
          for (let col = 1; col < 10; col++) {
            const x = box.x + col * cell, y = box.y + (4 + row + 0.5) * cell;
            if ([-1, 0, 1].some(dx => bright(x + dx, y))) visible++;
            segments++;
          }
        }
        expect(visible / segments).toBeGreaterThan(0.9);
        visible = 0;
        segments = 0;
        for (let row = 1; row <= 8; row++) {
          for (let col = 0; col < 10; col++) {
            const x = box.x + (col + 0.5) * cell, y = box.y + (4 + row) * cell;
            if ([-1, 0, 1].some(dy => bright(x, y + dy))) visible++;
            segments++;
          }
        }
        expect(visible / segments).toBeGreaterThan(0.9);

        // The falling piece stays in the middle. The empty left columns must never flash.
        const capture = async () => {
          const frame = PNG.sync.read(await board.screenshot());
          const grid = new PNG({ width: Math.floor(frame.width / 5), height: frame.height });
          PNG.bitblt(frame, grid, 0, 0, grid.width, grid.height, 0, 0);
          return { frame: frame.data, grid: grid.data };
        };
        const before = await capture();
        await page.keyboard.press("ArrowDown", { delay: 100 });
        const after = await capture();
        expect(after.frame.equals(before.frame)).toBe(false);
        expect(after.grid.equals(before.grid)).toBe(true);
      } finally {
        await context.close();
      }
    });
  }
}
