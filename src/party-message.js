import { formatDiscordRelativeTimestamp } from "./schedule-command.js";

export function buildPartyPostContent(post) {
  const content = [];
  if (post.mentionRoleId) content.push(`<@&${post.mentionRoleId}>`);

  const topic = normalizeInline(post.topic);
  if (post.mentionRoleId && topic) {
    content.push(topic);
  } else if (!post.mentionRoleId) {
    const legacyMessage = String(post.postMessage ?? "").trim();
    if (legacyMessage) content.push(legacyMessage);
  }

  const schedule = Number.isFinite(post.confirmedStartAt)
    ? formatDiscordRelativeTimestamp(post.confirmedStartAt)
    : normalizeInline(post.eventTime);
  if (schedule) content.push(schedule);

  return content.join(" ");
}

function normalizeInline(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}
