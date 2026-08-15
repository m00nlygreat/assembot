import assert from "node:assert/strict";
import test from "node:test";
import { getParticipantLabel } from "../src/participant-label.js";

test("참가자 스레드 표시명은 멘션 대신 서버 표시명을 사용한다", () => {
  assert.equal(
    getParticipantLabel({
      member: { displayName: "서버 닉네임" },
      user: { globalName: "글로벌 이름", username: "username" },
    }),
    "서버 닉네임",
  );
});

test("서버 표시명이 없으면 글로벌 이름과 사용자명 순서로 대체한다", () => {
  assert.equal(
    getParticipantLabel({ user: { globalName: "글로벌 이름", username: "username" } }),
    "글로벌 이름",
  );
  assert.equal(
    getParticipantLabel({ user: { username: "username" } }),
    "username",
  );
});

test("표시명의 줄바꿈은 스레드 이벤트 메시지에서 제거한다", () => {
  assert.equal(
    getParticipantLabel({ member: { displayName: "첫 줄\n둘째 줄" } }),
    "첫 줄 둘째 줄",
  );
});
