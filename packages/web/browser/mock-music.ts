import type { Page } from "@playwright/test";

export async function mockMusic(page: Page) {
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
}
