import { expect, test, type Page } from "@playwright/test";

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

function expectNoOverlap(a: Box, b: Box, tolerance = 0.5) {
  const overlapping = a.left < b.right - tolerance
    && a.right > b.left + tolerance
    && a.top < b.bottom - tolerance
    && a.bottom > b.top + tolerance;
  expect(overlapping).toBe(false);
}

async function startSolo(page: Page, mode: "Sprint 40L" | "Zen") {
  await page.goto("/");
  await page.getByRole("button", { name: new RegExp(`^${mode}\\b`) }).click();
  await page.getByRole("group", { name: `${mode} options`, exact: true })
    .getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("#game-view")).toBeVisible();
}

async function measureSoloHud(page: Page, populateWorstCase = true) {
  return page.evaluate(worstCase => {
    // Populate multi-line clear/finesse/charged B2B synchronously before the next rAF repaint.
    if (worstCase) {
      const clear = document.querySelector("#clear-result");
      if (clear) clear.textContent = "T-spin mini Double · All clear · Attack 5";
      const finesse = document.querySelector("#finesse-count");
      if (finesse) finesse.textContent = "98.4% · 12 faults";
      const b2bValue = document.querySelector("#b2b-value");
      const b2bCount = document.querySelector("#b2b-count");
      if (b2bValue && b2bCount) {
        b2bValue.setAttribute("data-charged", "");
        b2bValue.setAttribute("style", "--surge-color: #00ffcc; --b2b-digits: 2; --surge-growth: 1; --surge-spin-duration: 3s");
        b2bCount.textContent = "12";
      }
    }
    const box = (selector: string): Box => {
      const r = document.querySelector(selector)!.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const playfieldStyle = getComputedStyle(document.querySelector(".playfield")!);
    const readoutsStyle = getComputedStyle(document.querySelector(".game-readouts")!);
    const statsStyle = getComputedStyle(document.querySelector("#game-stats")!);
    return {
      holdPanel: box(".playfield > .preview-panel:first-child"),
      holdCanvas: box("#hold-preview"),
      board: box("#board"),
      nextPanel: box(".playfield > .preview-panel:last-child"),
      nextCanvas: box("#next-preview"),
      b2b: box(".b2b-stat"),
      sprintClock: box("#sprint-clock"),
      lines: box(".lines-stat"),
      combo: box(".combo-stat"),
      finesse: box(".finesse-stat"),
      clearResult: box("#clear-result"),
      playfieldGap: playfieldStyle.columnGap,
      playfieldCols: playfieldStyle.gridTemplateColumns,
      readoutsDisplay: readoutsStyle.display,
      readoutsGap: [readoutsStyle.rowGap, readoutsStyle.columnGap],
      statsGap: [statsStyle.rowGap, statsStyle.columnGap],
      statsCols: statsStyle.gridTemplateColumns,
    };
  }, populateWorstCase);
}

test("desktop solo places HUD beside the board, removes obsolete controls, and keeps alignment across widths", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startSolo(page, "Sprint 40L");

  await expect(page.locator("#hold-button")).toHaveCount(0);
  await expect(page.locator(".game-footer details")).toHaveCount(0);
  await expect(page.locator("#zen-status")).toHaveText("Sprint 40L · Make your first move to start the clock.");

  // Drive real gameplay input so Hold preview, Sprint start, and wrapped Finesse text update.
  await page.keyboard.press("Shift");
  await expect(page.locator("#hold-preview")).toHaveAttribute("aria-label", /^Held piece [ZLOSIJT]$/);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect(page.locator("#zen-status")).toBeHidden();
  await expect(page.locator("#finesse-count")).toHaveText(/\d+\.\d% · \d+ faults?/);

  for (const viewport of [{ width: 1280, height: 800 }, { width: 960, height: 900 }]) {
    await page.setViewportSize(viewport);
    const hud = await measureSoloHud(page);

    expect(hud.readoutsDisplay).toBe("grid");
    expect(hud.readoutsGap).toEqual(["8px", hud.playfieldGap]);
    expect(hud.statsGap).toEqual(["normal", "normal"]);
    expect(Math.abs(hud.lines.left - hud.holdPanel.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(hud.finesse.right - hud.nextPanel.right)).toBeLessThanOrEqual(1);

    // Left column: B2B, clear result, Sprint clock and Lines stay left of the board and below Hold.
    expect(hud.b2b.top).toBeGreaterThanOrEqual(hud.holdCanvas.bottom);
    expect(hud.b2b.right).toBeLessThanOrEqual(hud.board.left + 0.5);
    expect(hud.clearResult.right).toBeLessThanOrEqual(hud.board.left + 0.5);
    expect(hud.clearResult.bottom).toBeLessThanOrEqual(hud.board.bottom + 0.5);
    expect(hud.sprintClock.right).toBeLessThanOrEqual(hud.board.left + 0.5);
    expect(hud.lines.right).toBeLessThanOrEqual(hud.board.left + 0.5);
    expectNoOverlap(hud.b2b, hud.clearResult);
    expectNoOverlap(hud.clearResult, hud.sprintClock);
    expectNoOverlap(hud.sprintClock, hud.lines);

    // Right column: Combo and Finesse stay right of the board and below Next.
    expect(hud.combo.top).toBeGreaterThanOrEqual(hud.nextCanvas.bottom);
    expect(hud.combo.left).toBeGreaterThanOrEqual(hud.board.right - 0.5);
    expect(hud.finesse.left).toBeGreaterThanOrEqual(hud.board.right - 0.5);
    expectNoOverlap(hud.combo, hud.finesse);
  }

  // Zen shows the simplified undo hint without a dynamic undo count.
  await startSolo(page, "Zen");
  await expect(page.locator("#zen-status")).toHaveText("Zen · Ctrl+Z to undo");
  await page.keyboard.press("Space");
  await expect(page.locator("#zen-status")).toHaveText("Zen · Ctrl+Z to undo");
});

test("desktop short viewport falls back cleanly and larger root text stays clear of previews", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await startSolo(page, "Sprint 40L");

  const shortHud = await measureSoloHud(page);
  expect(shortHud.readoutsDisplay).toBe("block");
  expect(shortHud.statsGap).toEqual(["8px", shortHud.playfieldGap]);
  expect(shortHud.statsCols).toBe(shortHud.playfieldCols);
  expect(shortHud.clearResult.top).toBeGreaterThanOrEqual(shortHud.board.bottom - 0.5);
  expect(shortHud.b2b.top).toBeGreaterThanOrEqual(shortHud.holdCanvas.bottom);
  expect(shortHud.combo.top).toBeGreaterThanOrEqual(shortHud.nextCanvas.bottom);
  expectNoOverlap(shortHud.combo, shortHud.finesse);

  // 200% default browser font size must not push Hold/Next headers into B2B or Combo.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addStyleTag({ content: "html { font-size: 32px; }" });
  const zoomedHud = await measureSoloHud(page);
  expect(zoomedHud.b2b.top).toBeGreaterThanOrEqual(zoomedHud.holdCanvas.bottom);
  expect(zoomedHud.combo.top).toBeGreaterThanOrEqual(zoomedHud.nextCanvas.bottom);
  expectNoOverlap(zoomedHud.b2b, zoomedHud.clearResult);
  expectNoOverlap(zoomedHud.clearResult, zoomedHud.sprintClock);
  expectNoOverlap(zoomedHud.combo, zoomedHud.finesse);
});

test("phone portrait keeps board-side HUD and touch controls without overlap", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    const page = await context.newPage();
    await startSolo(page, "Sprint 40L");
    await expect(page.locator("#game-touch-controls")).toBeVisible();
    await expect(page.locator("#zen-status")).toBeHidden();

    const hud = await measureSoloHud(page);
    expect(hud.b2b.top).toBeGreaterThanOrEqual(hud.holdCanvas.bottom);
    expect(hud.b2b.right).toBeLessThanOrEqual(hud.board.left + 0.5);
    expect(hud.clearResult.right).toBeLessThanOrEqual(hud.board.left + 0.5);
    expect(hud.combo.top).toBeGreaterThanOrEqual(hud.nextCanvas.bottom);
    expect(hud.combo.left).toBeGreaterThanOrEqual(hud.board.right - 0.5);
    expectNoOverlap(hud.b2b, hud.clearResult);
    expectNoOverlap(hud.clearResult, hud.sprintClock);
    expectNoOverlap(hud.sprintClock, hud.lines);
    expectNoOverlap(hud.combo, hud.finesse);
  } finally {
    await context.close();
  }
});

test("legal footer does not make mobile gameplay scroll", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.locator(".site-footer")).toBeVisible();
    await page.locator("main").evaluate(main => main.classList.add("match-active"));
    await expect(page.locator(".site-footer")).toBeHidden();
    await page.locator("main").evaluate(main => main.classList.remove("match-active"));
    await startSolo(page, "Sprint 40L");
    await expect(page.locator(".site-footer")).toBeHidden();
    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
      await page.setViewportSize(viewport);
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
    }
    await page.locator("#home-button").click();
    await expect(page.locator(".site-footer")).toBeVisible();
    await page.goto("/tetorisueditor");
    await expect(page.locator(".site-footer")).toBeVisible();
    await page.locator("#emoji-play").click();
    await expect(page.locator(".site-footer")).toBeHidden();
  } finally {
    await context.close();
  }
});

test("Tetorisu Editor play mode retains its original below-board HUD layout", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/tetorisueditor");
  await page.locator("#emoji-play").click();
  await expect(page.locator("#editor-play-hud")).toBeVisible();

  const editor = await page.evaluate(() => {
    const board = document.querySelector("#emoji-board")!.getBoundingClientRect();
    const hud = document.querySelector("#editor-play-hud")!.getBoundingClientRect();
    const stats = getComputedStyle(document.querySelector("#editor-game-stats")!);
    return {
      boardBottom: board.bottom,
      hudTop: hud.top,
      statsDisplay: stats.display,
      statsGap: [stats.rowGap, stats.columnGap],
      hasClock: !!document.querySelector("#editor-sprint-clock"),
      hasZenStatus: !!document.querySelector("#editor-zen-status"),
    };
  });

  expect(editor.hudTop).toBeGreaterThanOrEqual(editor.boardBottom);
  expect(editor.statsDisplay).toBe("flex");
  expect(editor.statsGap).toEqual(["4px", "16px"]);
  expect(editor.hasClock).toBe(false);
  expect(editor.hasZenStatus).toBe(false);
});
