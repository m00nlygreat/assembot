import { formatDiscordRelativeTimestamp } from "./schedule-command.js";

export function buildPartyPostContent(post) {
  const topic = normalizeInline(post.topic);
  const schedule = Number.isFinite(post.confirmedStartAt)
    ? formatDiscordRelativeTimestamp(post.confirmedStartAt)
    : normalizeInline(post.eventTime);

  if (!post.mentionRoleId) {
    const content = [];
    const legacyMessage = String(post.postMessage ?? "").trim();
    if (legacyMessage) content.push(legacyMessage);
    if (schedule) content.push(schedule);
    return content.join(" ");
  }

  const details = [topic, schedule].filter(Boolean).join(", ");
  const mention = post.mentionRoleId === post.guildId
    ? "@everyone"
    : `<@&${post.mentionRoleId}>`;

  return [details, mention].filter(Boolean).join(" ");
}

function normalizeInline(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}
