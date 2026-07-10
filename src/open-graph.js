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

  const html = await response.text().catch(() => null);
  if (!html || Buffer.byteLength(html) > MAX_HTML_BYTES) return null;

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

function readAttribute(tag, name) {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = tag.match(pattern);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? null;
}
