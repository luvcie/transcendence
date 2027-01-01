/// <reference lib="webworker" />
const scope = self as unknown as DedicatedWorkerGlobalScope;

// Blur a repeating tile once, including its neighbours across the horizontal seam.
async function blurTile(url: string, radius: number) {
  const image = await createImageBitmap(await (await fetch(url)).blob());
  try {
    const { width, height } = image;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d")!;
    const pad = Math.ceil(3 * radius);
    ctx.filter = `blur(${radius}px)`;
    ctx.fillStyle = ctx.createPattern(image, "repeat-x")!;
    ctx.fillRect(-pad, 0, width + 2 * pad, height);
    return await canvas.convertToBlob({ type: "image/png" });
  } finally { image.close(); }
}

scope.onmessage = async ({ data }: MessageEvent<{ urls: string[]; radius: number }>) => {
  try {
    const probe = new OffscreenCanvas(1, 1).getContext("2d");
    if (!probe || !("filter" in probe)) {
      scope.postMessage(null);
      return;
    }
    const tiles = await Promise.all(data.urls.map(url => blurTile(url, data.radius)));
    scope.postMessage(tiles);
  } catch {
    // The scene keeps its CSS blur on browsers without worker canvas filters.
    scope.postMessage(null);
  }
};
