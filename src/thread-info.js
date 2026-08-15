import { formatDiscordRelativeTimestamp } from "./schedule-command.js";

const MAX_MESSAGE_LENGTH = 2_000;

export function buildThreadInfo(post, participants) {
  const status = getStatus(post);
  const scheduleLines = [`**일시** ${formatSchedule(post)}`];
  const fixedLines = [
    `## ${sanitizeMarkdown(post.topic)}`,
    ...scheduleLines,
    `**참가 인원** ${participants.length} / ${post.capacity}`,
    `**상태** ${status}`,
  ];
  if (post.expiryEnabled) {
    fixedLines.push(`**모집종료** <t:${Math.floor(post.expiresAt / 1000)}:F> (<t:${Math.floor(post.expiresAt / 1000)}:R>)`);
  }
  if (post.gameUrl) fixedLines.push(`**게임 정보** ${post.gameUrl}`);

  const fixed = fixedLines.join("\n");
  const participantTokens = participants.map((participant) => `<@${participant.userId}>`);
  let description = post.description ? sanitizeMarkdown(post.description) : "";
  const sections = [];
  if (description) sections.push(`**설명**\n${description}`);
  sections.push(`**참가자**\n${participantTokens.join(" ") || "없음"}`);
  let content = `${fixed}\n\n${sections.join("\n\n")}`;
  if (content.length <= MAX_MESSAGE_LENGTH) return content;

  const participantHeader = "**참가자**\n";
  const descriptionHeader = description ? "\n\n**설명**\n" : "";
  const reservedForParticipants = Math.min(700, Math.max(160, MAX_MESSAGE_LENGTH - fixed.length - 80));
  const descriptionBudget = Math.max(0, MAX_MESSAGE_LENGTH - fixed.length - reservedForParticipants - descriptionHeader.length - 4);
  if (description.length > descriptionBudget) {
    description = truncateGraphemes(description, Math.max(0, descriptionBudget - 1)) + "…";
  }

  const prefix = `${fixed}${description ? `${descriptionHeader}${description}` : ""}\n\n${participantHeader}`;
  const kept = [];
  for (let index = 0; index < participantTokens.length; index += 1) {
    const omitted = participantTokens.length - index - 1;
    const suffix = omitted > 0 ? ` 외 ${omitted}명` : "";
    const candidate = `${prefix}${[...kept, participantTokens[index]].join(" ")}${suffix}`;
    if (candidate.length > MAX_MESSAGE_LENGTH) break;
    kept.push(participantTokens[index]);
  }
  const omitted = participantTokens.length - kept.length;
  const participantText = kept.length ? kept.join(" ") : "없음";
  content = `${prefix}${participantText}${omitted > 0 ? ` 외 ${omitted}명` : ""}`;
  return content.slice(0, MAX_MESSAGE_LENGTH);
}

function hasConfirmedStart(post) {
  return Number.isFinite(post.confirmedStartAt);
}

function formatSchedule(post) {
  if (!hasConfirmedStart(post)) return sanitizeInline(post.eventTime);

  const start = formatDiscordRelativeTimestamp(post.confirmedStartAt);
  if (!Number.isFinite(post.confirmedEndAt) || post.confirmedEndAt <= post.confirmedStartAt) {
    return start;
  }
  return `${start}부터 ${formatDuration(post.confirmedEndAt - post.confirmedStartAt)}`;
}

function formatDuration(durationMs) {
  const totalMinutes = Math.max(1, Math.round(durationMs / (60 * 1_000)));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!hours) return `${minutes}분`;
  if (!minutes) return `${hours}시간`;
  return `${hours}시간 ${minutes}분`;
}

function getStatus(post) {
  if (post.status !== "active" || (post.expiryEnabled && post.expiresAt <= Date.now())) return "모집 종료";
  return "모집 중";
}

function sanitizeMarkdown(value) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
}

function sanitizeInline(value) {
  return sanitizeMarkdown(value).replace(/\s+/g, " ");
}

function truncateGraphemes(value, count) {
  if (typeof Intl.Segmenter === "function") {
    return [...new Intl.Segmenter("ko", { granularity: "grapheme" }).segment(value)]
      .slice(0, count)
      .map((part) => part.segment)
      .join("");
  }
  return Array.from(value).slice(0, count).join("");
}
