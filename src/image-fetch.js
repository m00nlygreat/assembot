import { loadImage as decodeImage } from "@napi-rs/canvas";

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

export class ImageCache {
  constructor({ maxEntries = 128, ttlMs = 30 * 60 * 1000 } = {}) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.entries = new Map();
  }

  get(key) {
    const entry = this.entries.get(key);
    if (!entry || entry.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return null;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key, value) {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      this.entries.delete(this.entries.keys().next().value);
    }
  }
}

export class Semaphore {
  constructor(limit = 4) {
    this.limit = limit;
    this.active = 0;
    this.waiters = [];
  }

  async run(task) {
    if (this.active >= this.limit) {
      await new Promise((resolve) => this.waiters.push(resolve));
    }
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      this.waiters.shift()?.();
    }
  }
}

export function createImageLoader({
  maxEntries = 128,
  ttlMs = 30 * 60 * 1000,
  concurrency = 4,
} = {}) {
  const cache = new ImageCache({ maxEntries, ttlMs });
  const semaphore = new Semaphore(concurrency);
  const pending = new Map();

  return async function loadImage(url, options = {}) {
    if (!isHttpUrl(url)) return null;
    const cached = cache.get(url);
    if (cached) return cached;
    if (pending.has(url)) return pending.get(url);

    const promise = semaphore
      .run(() => downloadImage(url, options))
      .then((image) => {
        if (image) cache.set(url, image);
        return image;
      })
      .finally(() => pending.delete(url));
    pending.set(url, promise);
    return promise;
  };
}

export async function downloadImage(url, {
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = DEFAULT_MAX_BYTES,
} = {}) {
  if (!isHttpUrl(url)) return null;

  const response = await fetch(url, {
    headers: {
      Accept: "image/png,image/jpeg,image/webp,image/gif;q=0.8",
      "User-Agent": "Assembot/0.1",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => null);
  if (!response?.ok) return null;

  const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(contentType)) return null;
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) return null;

  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(Buffer.from(value));
    }
  } catch {
    return null;
  }
  if (size === 0) return null;
  const buffer = Buffer.concat(chunks);
  try {
    await decodeImage(buffer);
  } catch {
    return null;
  }
  return { buffer, contentType };
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
