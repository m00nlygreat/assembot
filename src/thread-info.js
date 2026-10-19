import { formatDiscordRelativeTimestamp } from "./schedule-command.js";

const MAX_MESSAGE_LENGTH = 2_000;

export function buildThreadInfo(post, participants, standbys = []) {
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
  const standbyTokens = standbys.map((participant) => `<@${participant.userId}>`);
  let description = post.description ? sanitizeMarkdown(post.description) : "";
  let content = renderThreadInfo(fixed, description, participantTokens, standbyTokens, participantTokens.length, standbyTokens.length);
  if (content.length <= MAX_MESSAGE_LENGTH) return content;

  const descriptionHeader = description ? "\n\n**설명**\n" : "";
  const rosterHeadersLength = 16 + (standbyTokens.length ? 16 : 0);
  const reservedForParticipants = Math.min(800, Math.max(160, MAX_MESSAGE_LENGTH - fixed.length - rosterHeadersLength - 80));
  const descriptionBudget = Math.max(0, MAX_MESSAGE_LENGTH - fixed.length - reservedForParticipants - descriptionHeader.length - rosterHeadersLength - 4);
  if (description.length > descriptionBudget) {
    description = descriptionBudget > 0
      ? `${truncateGraphemes(description, Math.max(0, descriptionBudget - 1))}…`
      : "";
  }

  let visibleParticipantCount = participantTokens.length;
  let visibleStandbyCount = standbyTokens.length;
  content = renderThreadInfo(
    fixed,
    description,
    participantTokens,
    standbyTokens,
    visibleParticipantCount,
    visibleStandbyCount,
  );
  while (content.length > MAX_MESSAGE_LENGTH && (visibleStandbyCount || visibleParticipantCount)) {
    if (visibleStandbyCount) visibleStandbyCount -= 1;
    else visibleParticipantCount -= 1;
    content = renderThreadInfo(
      fixed,
      description,
      participantTokens,
      standbyTokens,
      visibleParticipantCount,
      visibleStandbyCount,
    );
  }
  return content.slice(0, MAX_MESSAGE_LENGTH);
}

function renderThreadInfo(fixed, description, participantTokens, standbyTokens, visibleParticipantCount, visibleStandbyCount) {
  const sections = [];
  if (description) sections.push(`**설명**\n${description}`);
  sections.push(formatParticipantSection("참가자", participantTokens, visibleParticipantCount));
  if (standbyTokens.length) {
    sections.push(formatParticipantSection("깍두기", standbyTokens, visibleStandbyCount));
  }
  return `${fixed}\n\n${sections.join("\n\n")}`;
}

function formatParticipantSection(label, tokens, visibleCount) {
  const visible = tokens.slice(0, visibleCount);
  const omitted = tokens.length - visible.length;
  const content = visible.length ? visible.join(" ") : (omitted ? "" : "없음");
  return `**${label}**\n${content}${omitted ? `${content ? " " : ""}외 ${omitted}명` : ""}`;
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
