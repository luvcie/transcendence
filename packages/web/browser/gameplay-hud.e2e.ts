import { expect, test, type Page } from "@playwright/test";
import { PNG } from "pngjs";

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
  // Zen waits for the soundtrack to decode before showing the board.
  if (mode === "Zen") {
    await page.addInitScript(() => localStorage.setItem("42tris.music.v1", JSON.stringify({ enabled: false, volume: 0.5 })));
  }
  await page.goto("/");
  await page.getByRole("button", { name: new RegExp(`^${mode}\\b`) }).click();
  await page.getByRole("group", { name: `${mode} options`, exact: true })
    .getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("#game-view")).toBeVisible();
}

test("the desktop music case keeps the HUD and volume bars clear while YouTube plays in the background", async ({ page }) => {
  await page.addInitScript(() => {
    class Player {
      frame = document.createElement("iframe");
      constructor(slot: HTMLElement, options: { width: number; height: number; events: { onReady(): void } }) {
        this.frame.width = String(options.width);
        this.frame.height = String(options.height);
        slot.replaceWith(this.frame);
        queueMicrotask(() => options.events.onReady());
      }
      getIframe() { return this.frame; }
      playVideo() { this.frame.dataset.playing = "true"; }
      pauseVideo() { this.frame.dataset.playing = "false"; }
      setVolume() {}
      destroy() { this.frame.remove(); }
    }
    Object.assign(window, { YT: { Player } });
  });
  await page.route("https://i.ytimg.com/**", route => route.fulfill({
    contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"/>',
  }));
  await startSolo(page, "Sprint 40L");
  const panel = page.locator("#now-playing");
  const host = page.locator("#youtube-player");
  const frame = host.locator("iframe");
  await expect(panel).toContainText("DJ Technetium");
  await expect(panel.locator("img")).toHaveAttribute("src", "https://i.ytimg.com/vi/aa-uF8b_9ZU/hqdefault.jpg");
  await expect(frame).toHaveAttribute("data-playing", "true");
  await expect(frame).toHaveAttribute("tabindex", "-1");
  await expect(host).toHaveAttribute("aria-hidden", "true");
  const hostStyle = await host.evaluate(el => {
    const s = getComputedStyle(el);
    return {
      inert: (el as HTMLElement).inert,
      opacity: s.opacity,
      pointerEvents: s.pointerEvents,
      overflow: s.overflow,
      width: s.width,
      height: s.height,
    };
  });
  expect(hostStyle).toEqual({
    inert: true,
    opacity: "0",
    pointerEvents: "none",
    overflow: "hidden",
    width: "1px",
    height: "1px",
  });
  const viewports = [
    { width: 1024, height: 640 }, { width: 1280, height: 640 },
    { width: 1280, height: 720 }, { width: 1920, height: 1080 },
  ];
  await panel.locator("strong").evaluate(title => { title.textContent = "Long album title ".repeat(10); });
  for (const position of ["bottom-left", "top-right", "top-left"]) {
    if (position !== "bottom-left") {
      await page.locator("#nav-settings-button").click();
      await page.locator("#tab-audio").click();
      await page.getByRole("combobox", { name: "CD case position" }).selectOption(position);
      await page.keyboard.press("Escape");
      await expect(panel).toBeVisible();
    }
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await page.mouse.wheel(0, -100);
      await expect(page.locator("#volume-overlay")).toBeVisible();
      const [album, cover, board, volume, game] = await page.evaluate(() =>
        ["#now-playing", "#now-playing img", ".playfield", "#volume-overlay", "#game-view"]
          .map(selector => document.querySelector(selector)!.getBoundingClientRect().toJSON() as Box));
      expect(cover.width).toBeGreaterThan(0);
      expect(cover.width).toBe(cover.height);
      if (position === "top-right") expect(album.right).toBeCloseTo(game.right);
      else expect(album.left).toBeCloseTo(game.left);
      if (position === "bottom-left") expect(album.bottom).toBeCloseTo(game.bottom - 20);
      else expect(album.top).toBeGreaterThanOrEqual((await page.locator(".app-header").boundingBox())!.height + game.top);
      for (const box of [board, volume]) expectNoOverlap(album, box);
      const label = page.locator("#gameplay-loadout");
      if (position === "top-right") await expect(label).toBeHidden();
      else await expect(label).toBeVisible();
    }
  }
  await page.setViewportSize({ width: 800, height: 600 });
  await expect(panel).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(panel).toBeVisible();
  await page.locator("#nav-settings-button").click();
  await expect(panel).toBeHidden();
  await page.locator("#tab-audio").click();
  const show = page.getByText("Show now playing", { exact: true });
  await show.click();
  await page.keyboard.press("Escape");
  await expect(frame).toHaveAttribute("data-playing", "true");
  await expect(panel).toBeHidden();
  await page.locator("#nav-settings-button").click();
  await page.locator("#tab-audio").click();
  await show.click();
  await page.getByRole("button", { name: /^Sprint \(/ }).click();
  await page.getByRole("button", { name: "Only play Dani Fey - Zen in Sprint" }).click();
  await expect(page.getByRole("checkbox", { name: "Dani Fey - Zen" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(panel).toBeVisible();
  await expect(panel.locator("strong")).toHaveText("Dani Fey - Zen");
  await expect(panel.locator("img")).toBeHidden();
  await expect(frame).toHaveCount(0);
  await page.locator("#home-button").click();
  await expect(page.locator("#home-view")).toBeVisible();
  await expect(panel).toBeHidden();
});

async function measureSoloHud(page: Page, populateWorstCase = true) {
  return page.evaluate(worstCase => {
    // Populate multi-line clear/finesse/charged B2B synchronously before the next rAF repaint.
    if (worstCase) {
      document.querySelector("#clear-label")!.textContent = "T-spin mini Double\nAll clear";
      document.querySelector("#clear-power")!.textContent = "5";
      const finesse = document.querySelector("#finesse-count");
      if (finesse) finesse.textContent = "98.4% (12 faults)";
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

test("finesse is hidden by default, keeps recording, and can be shown across reloads", async ({ page }) => {
  await startSolo(page, "Sprint 40L");
  const finesse = page.locator("#finesse-count");
  await expect(finesse).toBeHidden();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect(finesse).toHaveText(/\d+\.\d% \([1-9]\d* faults?\)/);

  await page.locator("#nav-settings-button").click();
  const setting = page.getByRole("checkbox", { name: "Show finesse" });
  await expect(setting).not.toBeChecked();
  await setting.focus();
  await page.keyboard.press("Space");
  await expect(setting).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(finesse).toBeVisible();
  await expect(finesse).toHaveText(/\d+\.\d% \([1-9]\d* faults?\)/);

  await startSolo(page, "Zen");
  await expect(finesse).toBeVisible();
  await page.locator("#nav-settings-button").click();
  await expect(setting).toBeChecked();
  await setting.uncheck();
  await page.keyboard.press("Escape");
  await expect(finesse).toBeHidden();
});

test("desktop solo places HUD beside the board, removes obsolete controls, and keeps alignment across widths", async ({ page }) => {
  await page.addInitScript(() => { if (window === window.top) localStorage.setItem("42tris.showFinesse", "true"); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await startSolo(page, "Sprint 40L");

  await expect(page.locator("#hold-button")).toHaveCount(0);
  await expect(page.locator(".game-footer details")).toHaveCount(0);
  await expect(page.locator("#zen-status")).toHaveText("Make your first move to start the clock.");

  // Drive real gameplay input so Hold preview, Sprint start, and wrapped Finesse text update.
  await page.keyboard.press("Shift");
  await expect(page.locator("#hold-preview")).toHaveAttribute("aria-label", /^Held piece [ZLOSIJT]$/);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect(page.locator("#zen-status")).toBeHidden();
  await expect(page.locator("#finesse-count")).toHaveText(/\d+\.\d% \(\d+ faults?\)/);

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
  await expect(page.locator("#zen-status")).toHaveText("Ctrl+Z to undo");
  await page.keyboard.press("Space");
  await expect(page.locator("#zen-status")).toHaveText("Ctrl+Z to undo");
});

test("desktop short viewport falls back cleanly and larger root text stays clear of previews", async ({ page }) => {
  await page.addInitScript(() => { if (window === window.top) localStorage.setItem("42tris.showFinesse", "true"); });
  await page.setViewportSize({ width: 1280, height: 560 });
  await startSolo(page, "Sprint 40L");

  const shortHud = await measureSoloHud(page);
  expect(shortHud.readoutsDisplay).toBe("block");
  expect(shortHud.statsGap).toEqual(["8px", shortHud.playfieldGap]);
  const statsColumns = shortHud.statsCols.split(" ").map(parseFloat);
  const boardColumns = shortHud.playfieldCols.split(" ").map(parseFloat);
  expect(statsColumns).toHaveLength(boardColumns.length);
  statsColumns.forEach((column, i) => expect(Math.abs(column - boardColumns[i])).toBeLessThan(0.1));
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
    await page.addInitScript(() => { if (window === window.top) localStorage.setItem("42tris.showFinesse", "true"); });
    await startSolo(page, "Sprint 40L");
    await expect(page.locator("#game-touch-controls")).toBeVisible();
    await expect(page.locator("#zen-status")).toBeHidden();
    await expect(page.locator("#gameplay-loadout")).toBeHidden();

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

test("Marathon+ launches directly, positions HUD without overlap, and stays hidden in Sprint", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  await expect(page.locator("#game-view")).toBeVisible();
  await expect(page.locator("#marathon-hud")).toBeVisible();
  await expect(page.locator("[data-local-meter]")).toBeVisible();
  await expect(page.locator("#zen-status")).toHaveText("Make your first move to begin.");
  for (const height of [520, 594, 800]) {
    await page.setViewportSize({ width: 1280, height });
    const layout = await measureClutchLayout(page);
    expect(layout.scrollOverflow).toBe(false);
    const hint = await page.locator("#zen-status").boundingBox();
    expect(hint!.y).toBeGreaterThanOrEqual(layout.frame.bottom);
  }

  await page.keyboard.press("Space");
  await expect(page.locator("#zen-status")).toBeHidden();
  await expect(page.locator("#marathon-hud")).toBeVisible();

  const hud = await measureSoloHud(page, false);
  const marathonBox = await page.evaluate(() => {
    const r = document.querySelector("#marathon-hud")!.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  });
  expect(marathonBox.right).toBeLessThanOrEqual(hud.board.left);
  expect(marathonBox.top).toBeGreaterThanOrEqual(hud.b2b.bottom);
  expect(marathonBox.bottom).toBeLessThanOrEqual(hud.sprintClock.top);
  await expect(page.locator("#marathon-hud")).not.toContainText(/grade/i);
  await expect(page.locator("#result-grade")).toBeHidden();
  expectNoOverlap(marathonBox, hud.board);
  expectNoOverlap(marathonBox, hud.b2b);
  expectNoOverlap(marathonBox, hud.lines);
  expectNoOverlap(marathonBox, hud.combo);
  expectNoOverlap(marathonBox, hud.finesse);

  await page.locator("#home-button").click();
  await page.getByRole("button", { name: "Abandon" }).click();
  await startSolo(page, "Sprint 40L");
  await expect(page.locator("#marathon-hud")).toBeHidden();
  await expect(page.locator("[data-local-meter]")).toBeHidden();
});

test("Marathon+ keeps Frost, ice and line counts clear of touch controls", async ({ browser }) => {
  const page = await browser.newPage({ hasTouch: true, isMobile: true });
  try {
    await page.goto("/");
    await page.getByRole("button", { name: /^Marathon\+/ }).click();
    await expect(page.locator("#marathon-hud")).toBeVisible();
    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }, { width: 504, height: 526 }]) {
      await page.setViewportSize(viewport);
      const bounds = await page.evaluate(() => {
        for (const id of ["marathon-frost-wrap", "marathon-ice-wrap"]) document.getElementById(id)!.hidden = false;
        document.getElementById("marathon-frost")!.textContent = "10s";
        document.getElementById("marathon-ice")!.textContent = "2 (5/6)";
        document.getElementById("clear-label")!.textContent = "T-spin double";
        return ["#marathon-hud", "#clear-result", "#sprint-clock", ".lines-stat", "#game-touch-controls"]
          .map(selector => document.querySelector(selector)!.getBoundingClientRect().toJSON());
      });
      for (let i = 1; i < bounds.length; i++) expectNoOverlap(bounds[i - 1], bounds[i]);
      expect((await measureClutchLayout(page)).scrollOverflow).toBe(false);
    }
  } finally { await page.close(); }
});

test("Marathon+ results emphasize points and stage over time on desktop and phones", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  for (let i = 0; i < 30 && await page.locator("#sprint-result").isHidden(); i++) await page.keyboard.press("Space");
  await expect(page.locator("#marathon-result-stats")).toBeVisible();
  await expect(page.locator("#result-grade")).toHaveText("Grade D");
  await expect(page.locator("#result-grade")).toBeVisible();
  await expect(page.locator("#sprint-result-title")).toBeFocused();
  await expect(page.getByRole("heading", { name: "Points 0 Stage 1" })).toBeVisible();
  await page.evaluate(() => {
    document.querySelector("#result-time")!.textContent = "Time 13:38.368";
    document.querySelector("#result-points")!.textContent = "1234";
    document.querySelector("#result-stage")!.textContent = "13";
  });
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const layout = await page.evaluate(() => {
      const time = document.querySelector("#result-time")!.getBoundingClientRect();
      const points = document.querySelector("#result-points")!.getBoundingClientRect();
      const stage = document.querySelector("#result-stage")!.getBoundingClientRect();
      const panel = document.querySelector("#sprint-result")!;
      return {
        beside: points.right <= stage.left && points.top === stage.top,
        grouped: stage.left - points.right < 200,
        prominent: Math.min(points.height, stage.height) > time.height && points.bottom <= time.top,
        overflow: panel.scrollWidth > panel.clientWidth,
      };
    });
    expect(layout).toEqual({ beside: true, grouped: true, prominent: true, overflow: false });
  }
});

async function measureClutchLayout(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string): Box => {
      const r = document.querySelector(selector)!.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const board = box("#board");
    const meterEl = document.querySelector<HTMLElement>("[data-local-meter]")!;
    // Sprint hides the shared meter. Measure it synchronously without changing gameplay.
    const hidden = meterEl.hidden;
    meterEl.hidden = false;
    const meter = box("[data-local-meter]");
    meterEl.hidden = hidden;
    const touchEl = document.querySelector<HTMLElement>("#game-touch-controls")!;
    return {
      header: box(".app-header"),
      board,
      frame: box(".board-frame"),
      holdPanel: box(".playfield > .preview-panel:first-child"),
      nextPanel: box(".playfield > .preview-panel:last-child"),
      meter,
      touch: getComputedStyle(touchEl).display === "none" ? null : box("#game-touch-controls"),
      ceilingY: board.top + board.height * 4 / 24,
      scrollOverflow: document.documentElement.scrollHeight > window.innerHeight,
    };
  });
}

function countColoredPixels(image: PNG, region: { x0: number; y0: number; x1: number; y1: number }) {
  const x0 = Math.max(0, Math.floor(region.x0));
  const y0 = Math.max(0, Math.floor(region.y0));
  const x1 = Math.min(image.width, Math.ceil(region.x1));
  const y1 = Math.min(image.height, Math.ceil(region.y1));
  let colored = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * image.width + x) * 4;
      const r = image.data[i], g = image.data[i + 1], b = image.data[i + 2];
      if (Math.max(r, g, b) > 50 && Math.max(r, g, b) - Math.min(r, g, b) > 20) colored++;
    }
  }
  return colored;
}

test("desktop clutch-area aligns Hold, Next, and garbage meter with visible ceiling while keeping above-ceiling pieces visible", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startSolo(page, "Sprint 40L");
  await expect(page.locator("#board")).toBeVisible();

  for (const viewport of [{ width: 1280, height: 800 }, { width: 960, height: 900 }, { width: 720, height: 800 }, { width: 1280, height: 560 }]) {
    await page.setViewportSize(viewport);
    const layout = await measureClutchLayout(page);
    expect(Math.abs(layout.frame.top - layout.ceilingY)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.frame.bottom - layout.board.bottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.holdPanel.top - layout.ceilingY)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.nextPanel.top - layout.ceilingY)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.meter.top - layout.ceilingY)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.meter.bottom - layout.board.bottom)).toBeLessThanOrEqual(1);
    // The spawn area shares the header's space while remaining inside the viewport.
    expect(layout.board.top).toBeLessThan(layout.header.bottom);
    expect(layout.board.top).toBeGreaterThanOrEqual(0);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await page.keyboard.press("Escape");
  }

  // Verify active spawning piece is visibly rendered above the visible board ceiling and left sky column stays clean.
  await page.setViewportSize({ width: 1280, height: 800 });
  const sprintLayout = await measureClutchLayout(page);
  expect(sprintLayout.board.width).toBeGreaterThan(250);
  const sprintShot = PNG.sync.read(await page.screenshot({ scale: "css", animations: "disabled" }));
  const cell = sprintLayout.board.width / 10;
  expect(countColoredPixels(sprintShot, {
    x0: sprintLayout.board.left + 3 * cell,
    y0: sprintLayout.header.top,
    x1: sprintLayout.board.right - 3 * cell,
    y1: sprintLayout.header.bottom,
  })).toBeGreaterThan(50);
  const activeAboveCeiling = countColoredPixels(sprintShot, {
    x0: sprintLayout.board.left + 2 * cell,
    y0: sprintLayout.board.top,
    x1: sprintLayout.board.right - 2 * cell,
    y1: sprintLayout.ceilingY - 1,
  });
  expect(activeAboveCeiling).toBeGreaterThan(200);
  // Empty top-left sky corner above the ceiling must not draw grid lines or border chrome.
  const skyCorner = countColoredPixels(sprintShot, {
    x0: sprintLayout.board.left,
    y0: sprintLayout.board.top,
    x1: sprintLayout.board.left + 2 * cell,
    y1: sprintLayout.ceilingY - 2,
  });
  expect(skyCorner).toBe(0);

  // Stack locked blocks on the far left columns until they protrude above the ceiling in Zen,
  // stopping as soon as blocks cross row 20 (before a full lock-out reset).
  await startSolo(page, "Zen");
  const zenLayout = await measureClutchLayout(page);
  const zenCell = zenLayout.board.width / 10;
  let lockedAboveCeiling = 0;
  for (let i = 0; i < 15 && lockedAboveCeiling <= 200; i++) {
    for (let m = 0; m < 5; m++) await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Space");
    const zenShot = PNG.sync.read(await page.screenshot({ scale: "css", animations: "disabled" }));
    lockedAboveCeiling = countColoredPixels(zenShot, {
      x0: zenLayout.board.left,
      y0: zenLayout.board.top,
      x1: zenLayout.board.left + 2 * zenCell,
      y1: zenLayout.ceilingY - 1,
    });
  }
  expect(lockedAboveCeiling).toBeGreaterThan(200);
});

test("mobile portrait aligns Hold, Next, and meter with visible ceiling without clipping or touch overlap", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem("42tris.showFinesse", "true"));
    await startSolo(page, "Sprint 40L");

    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
      await page.setViewportSize(viewport);
      const layout = await measureClutchLayout(page);
      const hud = await measureSoloHud(page, false);

      expect(Math.abs(layout.frame.top - layout.ceilingY)).toBeLessThanOrEqual(1);
      expect(Math.abs(layout.frame.bottom - layout.board.bottom)).toBeLessThanOrEqual(1);
      expect(Math.abs(layout.holdPanel.top - layout.ceilingY)).toBeLessThanOrEqual(1);
      expect(Math.abs(layout.nextPanel.top - layout.ceilingY)).toBeLessThanOrEqual(1);
      expect(Math.abs(layout.meter.top - layout.ceilingY)).toBeLessThanOrEqual(1);
      expect(Math.abs(layout.meter.bottom - layout.board.bottom)).toBeLessThanOrEqual(1);
      expect(layout.board.top).toBeGreaterThanOrEqual(layout.header.bottom - 0.5);
      expect(layout.scrollOverflow).toBe(false);

      expect(hud.b2b.top).toBeGreaterThanOrEqual(hud.holdCanvas.bottom - 0.5);
      expect(hud.combo.top).toBeGreaterThanOrEqual(hud.nextCanvas.bottom - 0.5);
      expectNoOverlap(hud.combo, hud.finesse);
      expect(layout.touch).not.toBeNull();
      expectNoOverlap(hud.lines, layout.touch!);
      expectNoOverlap(hud.finesse, layout.touch!);
      expectNoOverlap(layout.board, layout.touch!);

      // Verify spawning piece above the ceiling renders visibly on mobile too.
      const shot = PNG.sync.read(await page.screenshot({ scale: "css", animations: "disabled" }));
      const cell = layout.board.width / 10;
      const aboveCeiling = countColoredPixels(shot, {
        x0: layout.board.left + 2 * cell,
        y0: layout.board.top,
        x1: layout.board.right - 2 * cell,
        y1: layout.ceilingY - 1,
      });
      expect(aboveCeiling).toBeGreaterThan(50);
    }
  } finally {
    await context.close();
  }
});
