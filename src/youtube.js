export function getYouTubeThumbnail(urlText) {
  try {
    const url = new URL(urlText);
    const videoId = getVideoId(url);
    return videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null;
  } catch {
    return null;
  }
}

function getVideoId(url) {
  const hostname = url.hostname.replace(/^www\./, "").toLowerCase();

  if (hostname === "youtu.be") return sanitizeVideoId(url.pathname.slice(1));
  if (!hostname.endsWith("youtube.com")) return null;

  if (url.pathname === "/watch") return sanitizeVideoId(url.searchParams.get("v"));
  const [section, videoId] = url.pathname.split("/").filter(Boolean);
  return ["embed", "shorts", "live"].includes(section) ? sanitizeVideoId(videoId) : null;
}

function sanitizeVideoId(value) {
  return /^[A-Za-z0-9_-]{11}$/.test(value || "") ? value : null;
}
