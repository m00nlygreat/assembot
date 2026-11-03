import assert from "node:assert/strict";
import test from "node:test";
import { buildPartyPostContent } from "../src/party-message.js";

test("메인 모집글은 주제, 확정 시작 상대 시간, 역할 멘션 순서로 표시한다", () => {
  const startAt = Date.parse("2026-08-22T20:00:00+09:00");
  assert.equal(
    buildPartyPostContent({
      mentionRoleId: "role-id",
      topic: "게임명",
      eventTime: "원래 입력한 일시",
      confirmedStartAt: startAt,
    }),
    `게임명, <t:${Math.floor(startAt / 1_000)}:R> <@&role-id>`,
  );
});

test("메인 모집글은 확정 시작 시간이 없으면 입력한 일시와 역할 멘션을 표시한다", () => {
  assert.equal(
    buildPartyPostContent({
      mentionRoleId: "role-id",
      topic: "게임명",
      eventTime: "이번 주 토요일 오후 8시",
      confirmedStartAt: null,
    }),
    "게임명, 이번 주 토요일 오후 8시 <@&role-id>",
  );
});

test("멘션이 없는 기존 모집글도 기존 본문 뒤에 일시를 붙인다", () => {
  assert.equal(
    buildPartyPostContent({
      mentionRoleId: null,
      postMessage: "기존 모집 안내",
      eventTime: "오늘 밤",
      confirmedStartAt: null,
    }),
    "기존 모집 안내 오늘 밤",
  );
});
