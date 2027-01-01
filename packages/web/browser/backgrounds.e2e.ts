import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";

const image = readFileSync(new URL("../public/icon-192.png", import.meta.url));
const example = "https://i.imgur.com/28aUuKs.jpeg";

async function openBackgrounds(page: Page) {
  await page.locator("#background-link").waitFor({ state: "attached" });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Backgrounds" }).click();
  return page.getByRole("tabpanel", { name: "Backgrounds" });
}

test("backgrounds persist locally, cover gameplay only and reset without deleting uploads", async ({ page }) => {
  // Zen waits for audio decoding before displaying the board.
  await page.addInitScript(() => localStorage.setItem("42tris.music.v1", JSON.stringify({ enabled: false, volume: 0.5 })));
  const requests: string[] = [];
  await page.route(/^https:\/\/(i\.imgur\.com|example\.org)\//, route => {
    requests.push(route.request().url());
    return route.fulfill({ contentType: "image/png", body: image, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.goto("/");
  expect(requests).not.toContain(example);
  const panel = await openBackgrounds(page);
  const backdrop = page.locator("#gameplay-background");
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  await expect(button("Dark (default)")).toHaveAttribute("aria-pressed", "true");
  await button("City lights").click();
  await expect(button("City lights")).toHaveAttribute("aria-pressed", "true");
  expect(requests).toContain(example);

  const picker = page.waitForEvent("filechooser");
  await button("Upload image").click();
  await (await picker).setFiles({ name: "sky.png", mimeType: "image/png", buffer: image });
  await expect(button("sky.png")).toHaveAttribute("aria-pressed", "true");
  const link = panel.getByLabel("Image URL");
  await link.fill("https://example.org/stars.png");
  await link.press("Enter");
  await expect(button("stars.png")).toHaveAttribute("aria-pressed", "true");
  await page.route("https://example.org/blocked.png", route => route.abort());
  await link.fill("https://example.org/blocked.png");
  await button("Add").click();
  await expect(panel.getByRole("status")).toContainText("Could not download");
  await expect(button("stars.png")).toHaveAttribute("aria-pressed", "true");
  await link.fill("javascript:alert(1)");
  await button("Add").click();
  await expect(panel.getByRole("status")).toContainText("HTTPS");
  await panel.locator("input[type=file]").setInputFiles({ name: "invalid.png", mimeType: "image/png", buffer: Buffer.from("broken") });
  await expect(panel.getByRole("status")).toContainText("valid image");
  await expect(button("stars.png")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(backdrop).toHaveAttribute("src", /^blob:/);
  await expect(backdrop).toBeHidden();
  await page.getByRole("button", { name: /^Zen\b/ }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(backdrop).toBeVisible();
  await expect(backdrop).toHaveCSS("object-fit", "cover");
  await expect(backdrop).toHaveJSProperty("naturalWidth", 192);
  await expect(page.locator(".board-frame").first()).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.locator("#board")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  expect(requests.filter(url => url === "https://example.org/stars.png")).toHaveLength(1);

  await openBackgrounds(page);
  await button("Remove sky.png").click();
  await expect(link).toBeFocused();
  await expect(button("stars.png")).toHaveAttribute("aria-pressed", "true");
  await button("Reset to dark").click();
  await expect(backdrop).not.toHaveAttribute("src");
  await button("stars.png").press("Space");
  await expect(backdrop).toHaveAttribute("src", /^blob:/);
  await button("Remove stars.png").click();
  await expect(button("Dark (default)")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await openBackgrounds(page);
  await expect(button("Dark (default)")).toBeEnabled();
  await expect(button("Dark (default)")).toHaveAttribute("aria-pressed", "true");
  await expect(button("stars.png")).toHaveCount(0);
  await expect(button("sky.png")).toHaveCount(0);
});

test("unavailable storage keeps background changes usable for this session", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
  await page.route(example, route => route.abort());
  await page.goto("/");
  const panel = await openBackgrounds(page);
  await expect(panel.getByRole("status")).toContainText("unavailable");
  await panel.locator("input[type=file]").setInputFiles({ name: "sun.png", mimeType: "image/png", buffer: image });
  await expect(panel.getByRole("button", { name: "sun.png", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("status")).toContainText("session only");
  await panel.getByRole("button", { name: "Reset to dark" }).click();
  await expect(page.locator("#gameplay-background")).not.toHaveAttribute("src");
});


test("custom background is visible through the clutch sky while the board stays dark", async ({ page }) => {
  const red = new PNG({ width: 8, height: 8 });
  for (let i = 0; i < red.data.length; i += 4) { red.data[i] = 255; red.data[i + 3] = 255; }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const panel = await openBackgrounds(page);
  await panel.locator("input[type=file]").setInputFiles({ name: "red.png", mimeType: "image/png", buffer: PNG.sync.write(red) });
  await expect(panel.getByRole("button", { name: "red.png", exact: true })).toHaveAttribute("aria-pressed", "true");
  await panel.getByRole("button", { name: "Same as gameplay" }).click();
  await panel.getByRole("slider", { name: "Gaussian blur" }).press("ArrowRight");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  await expect(page.locator("#marathon-scene")).toBeHidden();
  await expect(page.locator("#gameplay-background")).toHaveCSS("filter", "blur(0.25px)");
  const board = await page.locator("#board").boundingBox();
  expect(board).not.toBeNull();
  const shot = PNG.sync.read(await page.screenshot({ scale: "css", animations: "disabled" }));
  const sampleRed = (x: number, y: number) => shot.data[(Math.floor(y) * shot.width + Math.floor(x)) * 4];
  const sky = sampleRed(board!.x + 8, board!.y + 5);
  const field = sampleRed(board!.x + 8, board!.y + board!.height * 5 / 24);
  expect(sky).toBeGreaterThan(70);
  expect(field).toBeLessThan(sky / 2);
  await page.reload();
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  await expect(page.locator("#gameplay-background")).toBeVisible();
  await expect(page.locator("#marathon-scene")).toBeHidden();
  await openBackgrounds(page);
  await panel.getByRole("button", { name: "Journey", exact: true }).click();
  await expect(page.locator("#marathon-scene")).toBeVisible();
  await expect(page.locator("#gameplay-background")).toBeHidden();
});
