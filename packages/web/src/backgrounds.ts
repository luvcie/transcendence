import { fetchExternalFile } from "./external-file";

export const EXAMPLE = "https://i.imgur.com/28aUuKs.jpeg";
const MAX_BYTES = 20 * 1024 * 1024;

export interface Background {
  id: string;
  label: string;
  image: Blob;
  preview: string;
}

export interface BackgroundChange { add?: Background; remove?: string }

export async function importBackground(source: File | string, signal: AbortSignal): Promise<Background> {
  let file: Blob, label: string;
  if (typeof source === "string") {
    const url = URL.canParse(source) ? new URL(source) : null;
    if (!url || url.protocol !== "https:" || url.username || url.password) throw new Error("Enter an HTTPS image link.");
    label = source === EXAMPLE ? "City lights" : url.pathname.split("/").pop() || url.hostname;
    try {
      file = new Blob([await fetchExternalFile(url.href, MAX_BYTES, signal)]);
    } catch {
      throw new Error("Could not download the image. Check the link or upload the file instead.");
    }
  } else {
    file = source;
    label = source.name;
  }
  if (file.size > MAX_BYTES) throw new Error("Choose an image up to 20 MB.");

  // Decode once and keep only a static frame, even for an animated upload.
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("Choose a valid image file."); });
  try {
    signal.throwIfAborted();
    const canvas = document.createElement("canvas");
    function resize(size: number) {
      const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    }
    resize(2560);
    const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", .9));
    if (!image) throw new Error("Could not prepare this image.");
    resize(320);
    const preview = canvas.toDataURL("image/webp");
    const id = source === EXAMPLE ? "example" : crypto.getRandomValues(new Uint32Array(4)).join("-");
    return { id, label, image, preview };
  } finally { bitmap.close(); }
}

export function openBackgrounds() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("42tris.backgrounds", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("images", { keyPath: "id" });
      request.result.createObjectStore("settings");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function readBackgrounds(db: IDBDatabase) {
  return new Promise<{ images: Background[]; active: string }>((resolve, reject) => {
    const tx = db.transaction(["images", "settings"]);
    const images = tx.objectStore("images").getAll();
    const active = tx.objectStore("settings").get("active");
    tx.oncomplete = () => resolve({
      images: images.result.filter(item => typeof item?.id === "string" && typeof item.label === "string"
        && item.image instanceof Blob && typeof item.preview === "string" && item.preview.startsWith("data:image/")),
      active: active.result,
    });
    tx.onabort = () => reject(tx.error);
  });
}

export function saveBackground(db: IDBDatabase, active: string, change?: BackgroundChange) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["images", "settings"], "readwrite");
    if (change?.add) tx.objectStore("images").put(change.add);
    if (change?.remove) tx.objectStore("images").delete(change.remove);
    tx.objectStore("settings").put(active, "active");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
