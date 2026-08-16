export const GAME_START_NOTICE_WINDOW_MS = 30 * 60 * 1000;
export const GAME_START_NOTICE_MAX_USERS_PER_MESSAGE = 80;

export function getGameStartNoticeMinutes(startAt, now = Date.now()) {
  if (!Number.isFinite(startAt) || !Number.isFinite(now) || startAt <= now) {
    throw new Error("Game start must be in the future");
  }

  return Math.max(1, Math.ceil((startAt - now) / 60_000));
}

export function buildGameStartNoticeMessages(startAt, userIds, now = Date.now()) {
  const minutes = getGameStartNoticeMinutes(startAt, now);
  const uniqueUserIds = [...new Set(
    userIds
      .map((userId) => String(userId).trim())
      .filter((userId) => /^\d+$/.test(userId)),
  )];
  if (uniqueUserIds.length <= 1) return [];

  const messages = [];
  for (let index = 0; index < uniqueUserIds.length; index += GAME_START_NOTICE_MAX_USERS_PER_MESSAGE) {
    const chunk = uniqueUserIds.slice(index, index + GAME_START_NOTICE_MAX_USERS_PER_MESSAGE);
    const mentions = chunk.map((userId) => `<@${userId}>`).join(" ");
    messages.push({
      content: `${minutes}분 후 게임이 시작됩니다.\n${mentions}`,
      allowedMentions: {
        parse: [],
        users: chunk,
      },
    });
  }

  return messages;
}
