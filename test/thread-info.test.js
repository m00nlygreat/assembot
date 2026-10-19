import assert from "node:assert/strict";
import test from "node:test";
import { ButtonStyle } from "discord.js";
import { buildThreadInfo } from "../src/thread-info.js";
import { buildPartyButtons, buildThreadInfoButtons } from "../src/ui.js";

test("고정 모집 정보는 2,000자 안에서 멘션 토큰 단위로 축약한다", () => {
  const post = {
    topic: "아주 긴 모집 주제",
    eventTime: "7월 18일 오후 10시",
    description: "설명".repeat(900),
    capacity: 999,
    status: "active",
    expiryEnabled: true,
    expiresAt: Date.now() + 86_400_000,
    gameUrl: "https://example.com/game",
  };
  const participants = Array.from({ length: 180 }, (_, index) => ({ userId: String(10_000 + index) }));
  const content = buildThreadInfo(post, participants);
  assert.ok(content.length <= 2_000);
  assert.match(content, /\*\*참가 인원\*\* 180 \/ 999/);
  assert.match(content, /외 \d+명/);
  assert.doesNotMatch(content, /<@\d*$/);
});

test("저장되지 않은 요소를 고정 댓글에 추측해 넣지 않는다", () => {
  const content = buildThreadInfo({
    topic: "주제",
    eventTime: "일시",
    description: null,
    capacity: 2,
    status: "active",
    expiryEnabled: false,
    expiresAt: 0,
    gameUrl: null,
  }, []);
  assert.doesNotMatch(content, /유지기한 없음|초행 환영|음성 참여/);
  assert.doesNotMatch(content, /\*\*종료\*\*/);
});

test("고정 댓글은 본 참가 인원과 깍두기 명단을 분리한다", () => {
  const content = buildThreadInfo({
    topic: "주제",
    eventTime: "일시",
    description: null,
    capacity: 4,
    status: "active",
    expiryEnabled: false,
    expiresAt: 0,
    gameUrl: null,
  }, [{ userId: "regular-user" }], [{ userId: "standby-user" }]);

  assert.match(content, /\*\*참가 인원\*\* 1 \/ 4/);
  assert.match(content, /\*\*참가자\*\*\n<@regular-user>/);
  assert.match(content, /\*\*깍두기\*\*\n<@standby-user>/);
});

test("확정 일정이 있으면 자유 텍스트를 숨기고 시작 상대 시간과 소요시간을 표시한다", () => {
  const startAt = Date.parse("2026-08-22T20:00:00+09:00");
  const endAt = startAt + 60 * 60 * 1000;
  const content = buildThreadInfo({
    topic: "주제",
    eventTime: "원래 입력한 자유 텍스트",
    confirmedStartAt: startAt,
    confirmedEndAt: endAt,
    description: null,
    capacity: 2,
    status: "active",
    expiryEnabled: true,
    expiresAt: Date.parse("2026-08-17T04:09:00+09:00"),
    gameUrl: null,
  }, []);

  assert.doesNotMatch(content, /원래 입력한 자유 텍스트/);
  assert.match(content, /\*\*일시\*\* <t:\d+:R>부터 1시간/);
  assert.doesNotMatch(content, /~ <t:/);
  assert.match(content, /\*\*모집종료\*\* <t:\d+:F> \(<t:\d+:R>\)/);
  assert.doesNotMatch(content, /\*\*확정 시작\*\*|\*\*확정 종료\*\*/);
});

test("확정 종료가 분 단위로 있으면 소요시간을 시간과 분으로 표시한다", () => {
  const startAt = Date.parse("2026-08-22T20:00:00+09:00");
  const endAt = startAt + 90 * 60 * 1_000;
  const content = buildThreadInfo({
    topic: "주제",
    eventTime: "원래 자유 일정",
    confirmedStartAt: startAt,
    confirmedEndAt: endAt,
    description: null,
    capacity: 2,
    status: "active",
    expiryEnabled: false,
    expiresAt: 0,
    gameUrl: null,
  }, []);

  assert.match(content, /\*\*일시\*\* <t:\d+:R>부터 1시간 30분/);
});

test("확정 종료가 없으면 고정글에 시작 일시만 표시한다", () => {
  const startAt = Date.parse("2026-08-22T20:00:00+09:00");
  const content = buildThreadInfo({
    topic: "주제",
    eventTime: "원래 자유 일정",
    confirmedStartAt: startAt,
    confirmedEndAt: null,
    description: null,
    capacity: 2,
    status: "active",
    expiryEnabled: false,
    expiresAt: 0,
    gameUrl: null,
  }, []);

  assert.match(content, /\*\*일시\*\* <t:\d+:R>/);
  assert.doesNotMatch(content, /~ <t:/);
  assert.doesNotMatch(content, /원래 자유 일정/);
});

test("메인 글에는 참가·게임 정보 버튼을 두고 고정 댓글에는 관리 버튼을 둔다", () => {
  const activePost = { id: 1, status: "active", expiryEnabled: false, gameUrl: "https://example.com/game" };
  const mainButtons = buildPartyButtons(activePost);
  const threadButtons = buildThreadInfoButtons(activePost);
  assert.deepEqual(mainButtons[0].components.map((button) => button.data.label), [
    "참가/취소",
    "깍두기 참가/취소",
    "게임 정보",
  ]);
  assert.equal(mainButtons[0].components[1].data.style, ButtonStyle.Success);
  assert.deepEqual(threadButtons[0].components.map((button) => button.data.label), ["그대로 다시 모집", "수정", "마감"]);

  const closedPost = {
    id: 1,
    status: "closed",
    expiryEnabled: true,
    expiresAt: 0,
    gameUrl: "https://example.com/game",
  };
  assert.deepEqual(
    buildPartyButtons(closedPost)[0].components.map((button) => button.data.label),
    ["게임 정보"],
  );
  const closedThreadButtons = buildThreadInfoButtons(closedPost);
  assert.deepEqual(
    closedThreadButtons[0].components.map((button) => button.data.label),
    ["살리기", "그대로 다시 모집", "모집 삭제"],
  );
  assert.equal(closedThreadButtons[0].components[0].data.custom_id, "party:revive:1");
  assert.equal(closedThreadButtons[0].components[2].data.custom_id, "party:delete:1");

  const deletedPost = { ...closedPost, status: "deleted" };
  const deletedThreadButtons = buildThreadInfoButtons(deletedPost);
  assert.deepEqual(
    deletedThreadButtons[0].components.map((button) => button.data.label),
    ["그대로 다시 모집", "스레드 삭제"],
  );
  assert.equal(deletedThreadButtons[0].components[1].data.custom_id, "party:thread_delete:1");

  const withoutGameUrl = { id: 2, status: "active", expiryEnabled: false, gameUrl: null };
  const buttonsWithoutGameUrl = buildPartyButtons(withoutGameUrl);
  assert.deepEqual(buttonsWithoutGameUrl[0].components.map((button) => button.data.label), [
    "참가/취소",
    "깍두기 참가/취소",
  ]);
});
