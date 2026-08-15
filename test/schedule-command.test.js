import assert from "node:assert/strict";
import { PermissionFlagsBits } from "discord.js";
import test from "node:test";
import { commands } from "../src/commands.js";
import {
  formatScheduleConfirmation,
  validateScheduleCommand,
} from "../src/schedule-command.js";

const scheduleCommand = commands.find((command) => command.name === "일정");

function member(userId, permissions = []) {
  return {
    user: { id: userId },
    permissions: { has: (permission) => permissions.includes(permission) },
  };
}

function activePost() {
  return {
    id: 1,
    authorId: "author",
    threadId: "thread",
    status: "active",
    expiryEnabled: false,
    expiresAt: 0,
  };
}

test("일정 명령은 선택적 문장 옵션으로 등록한다", () => {
  assert.ok(scheduleCommand);
  assert.equal(scheduleCommand.description, "모집 스레드의 자연어 일정을 확정합니다.");
  assert.deepEqual(
    scheduleCommand.options.map((option) => ({ name: option.name, type: option.type, required: option.required })),
    [{ name: "문장", type: 3, required: false }],
  );
});

test("일정 명령은 문장이 없으면 거절한다", () => {
  assert.equal(
    validateScheduleCommand({
      text: "",
      channelId: "thread",
      post: activePost(),
      member: member("author"),
    }),
    "일정 문장을 입력해 주세요.",
  );
});

test("일정 명령은 저장된 모집의 전용 스레드에서만 허용한다", () => {
  assert.equal(
    validateScheduleCommand({
      text: "토요일 오후 8시",
      channelId: "other-thread",
      post: activePost(),
      member: member("author"),
    }),
    "저장된 모집의 전용 스레드에서만 사용할 수 있습니다.",
  );
});

test("일정 명령은 작성자 또는 서버 관리자만 허용한다", () => {
  const post = activePost();
  assert.equal(
    validateScheduleCommand({
      text: "토요일 오후 8시",
      channelId: "thread",
      post,
      member: member("guest"),
    }),
    "모집 작성자 또는 서버 관리자만 사용할 수 있습니다.",
  );
  assert.equal(validateScheduleCommand({
    text: "토요일 오후 8시",
    channelId: "thread",
    post,
    member: member("author"),
  }), null);
  assert.equal(validateScheduleCommand({
    text: "토요일 오후 8시",
    channelId: "thread",
    post,
    member: member("admin", [PermissionFlagsBits.ManageGuild]),
  }), null);
});

test("확정 일정 응답은 시작·종료 상대 timestamp를 보여준다", () => {
  assert.equal(
    formatScheduleConfirmation(1_000, 4_600),
    "일정을 확정했습니다.\n**일시** <t:1:R> ~ <t:4:R>",
  );
  assert.equal(
    formatScheduleConfirmation(1_000, null),
    "일정을 확정했습니다.\n**일시** <t:1:R>",
  );
});
