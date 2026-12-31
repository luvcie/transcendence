import { expect, test } from "@playwright/test";

test("Blitz starts from the menu, shows its countdown timer and ends on a score", async ({ page }) => {
  // a whole two-minute game plus its replay runs on the fake clock
  test.setTimeout(90_000);
  await page.clock.install();
  await page.goto("/");
  await page.getByRole("button", { name: /^Blitz\b/ }).click();
  await expect(page.locator("#game-view")).toBeVisible();
  await expect(page.locator("#clock-label")).toHaveText("Time");
  await expect(page.locator("#elapsed-time")).toHaveText("2:00.000");
  await expect(page.locator("#marathon-level-label")).toHaveText("Score");
  await expect(page.locator("#marathon-stage-label")).toHaveText("Level");
  await expect(page.locator("#marathon-stage")).toHaveText("1");
  await expect(page.locator("#marathon-hud")).toBeVisible();

  await page.keyboard.press("Space");
  await expect(page.locator("#marathon-level")).not.toHaveText("0");
  await page.clock.runFor(1000);
  await expect(page.locator("#elapsed-time")).not.toHaveText("2:00.000");

  await page.clock.fastForward(121_000);
  await page.clock.runFor(100);
  const result = page.locator("#sprint-result");
  await expect(result).toBeVisible();
  await expect(page.locator("#result-mode-label")).toHaveText("Blitz");
  await expect(page.locator("#result-points-label")).toHaveText("Score");
  // random pieces may top out before the limit, core tests cover the exact end
  await expect(page.locator("#result-time")).toHaveText(/^Time \d:\d\d\.\d{3}$/);
  await expect(page.locator("#blitz-result-stats")).toBeVisible();

  const watch = page.locator("#watch-replay-button");
  await expect(async () => {
    await page.clock.runFor(100);
    await expect(watch).toBeEnabled({ timeout: 100 });
  }).toPass();
  await expect(watch).toHaveText("Watch replay");
  const score = await page.locator("#result-points").textContent();
  await watch.click();
  await expect(page.locator("#replay-bar")).toBeVisible();
  await expect(page.locator("#status")).toHaveText(/^Blitz, /);
  await expect(page.locator("#marathon-level-label")).toHaveText("Score");
  await expect(page.locator("#clock-label")).toHaveText("Time");
  await page.locator("#replay-speed").selectOption("4");
  await page.clock.runFor(35_000);
  await expect(page.locator("#marathon-level")).toHaveText(score!);
});

test("Blitz keeps long scores readable and restores the Marathon+ HUD on mode change", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Blitz\b/ }).click();
  await expect(page.locator("#marathon-gravity-wrap")).toBeHidden();
  for (let i = 0; i < 30 && await page.locator("#sprint-result").isHidden(); i++) await page.keyboard.press("Space");
  await expect(page.locator("#sprint-outcome")).toHaveText("Topped out");
  await expect(page.locator("#watch-replay-button")).toBeEnabled();
  await page.evaluate(() => {
    document.querySelector("#result-points")!.textContent = "1,234,567";
    document.querySelector("#result-stage")!.textContent = "14";
  });
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    const fits = await page.evaluate(() => {
      const score = document.querySelector("#result-points")!.getBoundingClientRect();
      const level = document.querySelector("#result-stage")!.getBoundingClientRect();
      const time = document.querySelector("#result-time")!.getBoundingClientRect();
      const panel = document.querySelector("#sprint-result")!;
      return score.right <= level.left && score.top === level.top && score.height === level.height
        && score.height > time.height && panel.scrollWidth <= panel.clientWidth;
    });
    expect(fits, `result at ${width}px`).toBe(true);
  }
  await page.locator("#result-home-button").click();
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  await expect(page.locator("#marathon-level-label")).toBeHidden();
  await expect(page.locator("#marathon-stage-label")).toBeHidden();
  await expect(page.locator("#marathon-distance")).toHaveText("0 m");
  await expect(page.locator("#marathon-gravity-wrap")).toBeVisible();
  await expect(page.locator("#elapsed-time")).toHaveText("0:00.000");
});
