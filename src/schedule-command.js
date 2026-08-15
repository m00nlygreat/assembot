import { canManagePost } from "./party-access.js";

export const SCHEDULE_TEXT_OPTION_NAME = "문장";

export function validateScheduleCommand({
  text,
  channelId,
  post,
  member,
  now = Date.now(),
}) {
  if (!String(text ?? "").trim()) return "일정 문장을 입력해 주세요.";
  if (!post || post.threadId !== channelId) {
    return "저장된 모집의 전용 스레드에서만 사용할 수 있습니다.";
  }
  if (post.status !== "active" || (post.expiryEnabled && post.expiresAt <= now)) {
    return "이미 종료된 모집입니다.";
  }
  if (!canManagePost(member, post)) {
    return "모집 작성자 또는 서버 관리자만 사용할 수 있습니다.";
  }
  return null;
}

export function formatScheduleConfirmation(startAt, endAt) {
  const schedule = `**일시** ${formatDiscordRelativeTimestamp(startAt)}${formatConfirmedEnd(endAt)}`;
  return [
    "일정을 확정했습니다.",
    schedule,
  ].join("\n");
}

export function formatDiscordRelativeTimestamp(timestamp) {
  if (!Number.isFinite(timestamp)) throw new Error("Invalid timestamp");
  return `<t:${Math.floor(timestamp / 1000)}:R>`;
}

function formatConfirmedEnd(endAt) {
  return Number.isFinite(endAt)
    ? ` ~ ${formatDiscordRelativeTimestamp(endAt)}`
    : "";
}
