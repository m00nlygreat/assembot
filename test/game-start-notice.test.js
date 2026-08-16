import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGameStartNoticeMessages,
  GAME_START_NOTICE_MAX_USERS_PER_MESSAGE,
  getGameStartNoticeMinutes,
} from "../src/game-start-notice.js";

test("game start notice rounds remaining minutes up", () => {
  const now = Date.UTC(2026, 7, 16, 0, 0, 0);
  assert.equal(getGameStartNoticeMinutes(now + 20 * 60_000 + 1, now), 21);
});

test("game start notice mentions only the current participants", () => {
  const now = Date.UTC(2026, 7, 16, 0, 0, 0);
  const messages = buildGameStartNoticeMessages(
    now + 20 * 60_000,
    ["101", "202", "101"],
    now,
  );

  assert.equal(messages.length, 1);
  assert.match(messages[0].content, /^20분 후 게임이 시작됩니다\./);
  assert.deepEqual(messages[0].allowedMentions, {
    parse: [],
    users: ["101", "202"],
  });
  assert.match(messages[0].content, /<@101> <@202>/);
});

test("game start notice is omitted when there is only one unique participant", () => {
  const now = Date.UTC(2026, 7, 16, 0, 0, 0);

  assert.deepEqual(
    buildGameStartNoticeMessages(now + 5 * 60_000, ["101", "101"], now),
    [],
  );
});

test("game start notice chunks large participant lists", () => {
  const now = Date.UTC(2026, 7, 16, 0, 0, 0);
  const userIds = Array.from({ length: GAME_START_NOTICE_MAX_USERS_PER_MESSAGE + 1 }, (_, index) => String(1000 + index));
  const messages = buildGameStartNoticeMessages(now + 5 * 60_000, userIds, now);

  assert.equal(messages.length, 2);
  assert.equal(messages[0].allowedMentions.users.length, GAME_START_NOTICE_MAX_USERS_PER_MESSAGE);
  assert.equal(messages[1].allowedMentions.users.length, 1);
  for (const message of messages) {
    assert.ok(message.content.length < 2_000);
  }
});
