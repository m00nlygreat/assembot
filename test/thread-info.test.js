import assert from "node:assert/strict";
import test from "node:test";
import { buildThreadInfo } from "../src/thread-info.js";
import { buildPartyButtons } from "../src/ui.js";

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

test("종료 모집에서는 상태 변경 버튼을 제거하고 읽기 전용 링크만 유지한다", () => {
  const active = buildPartyButtons({ id: 1, status: "active", expiryEnabled: false, gameUrl: null });
  assert.equal(active[0].components.length, 4);
  const closedWithLink = buildPartyButtons({
    id: 1,
    status: "expired",
    expiryEnabled: true,
    expiresAt: 0,
    gameUrl: "https://example.com/game",
  });
  assert.equal(closedWithLink[0].components.length, 1);
  assert.equal(closedWithLink[0].components[0].data.label, "게임 정보");
  const closedWithoutLink = buildPartyButtons({
    id: 1,
    status: "canceled",
    expiryEnabled: false,
    gameUrl: null,
  });
  assert.deepEqual(closedWithoutLink, []);
});
