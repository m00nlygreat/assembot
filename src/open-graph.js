const FETCH_TIMEOUT_MS = 5_000;
const MAX_HTML_BYTES = 500_000;

export async function fetchOpenGraphImage(pageUrl) {
  const response = await fetch(pageUrl, {
    headers: { "User-Agent": "Assembot/0.1" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  }).catch(() => null);
  if (!response?.ok || !response.headers.get("content-type")?.includes("text/html")) return null;

  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_HTML_BYTES) return null;

  const htmlBuffer = await readLimitedBody(response, MAX_HTML_BYTES);
  if (!htmlBuffer) return null;
  const html = htmlBuffer.toString("utf8");

  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const property = readAttribute(tag, "property")?.toLowerCase();
    if (property !== "og:image" && property !== "og:image:secure_url") continue;

    const imageUrl = readAttribute(tag, "content");
    if (!imageUrl) continue;

    try {
      const resolvedUrl = new URL(imageUrl, pageUrl);
      if (["http:", "https:"].includes(resolvedUrl.protocol)) return resolvedUrl.href;
    } catch {
      // Ignore malformed Open Graph image URLs.
    }
  }

  return null;
}

async function readLimitedBody(response, maxBytes) {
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
  return size > 0 ? Buffer.concat(chunks) : null;
}

function readAttribute(tag, name) {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = tag.match(pattern);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? null;
}
