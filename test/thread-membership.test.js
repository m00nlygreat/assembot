import assert from "node:assert/strict";
import test from "node:test";
import { setThreadMembership } from "../src/thread-membership.js";

test("참가자 추가는 임시 멘션 메시지를 삭제해 시스템 메시지를 만들지 않는다", async () => {
  const calls = [];
  const thread = {
    archived: false,
    async send(payload) {
      calls.push(["send", payload]);
      return {
        async delete() {
          calls.push(["delete"]);
        },
      };
    },
    members: {
      async remove() {},
    },
  };

  await setThreadMembership(thread, "user-1", true);

  assert.deepEqual(calls, [
    [
      "send",
      {
        content: "<@user-1>",
        allowedMentions: { users: ["user-1"] },
      },
    ],
    ["delete"],
  ]);
});

test("보관된 스레드에 참가자를 추가하기 전에 스레드를 다시 연다", async () => {
  const calls = [];
  const thread = {
    archived: true,
    async setArchived(value) {
      calls.push(["setArchived", value]);
      this.archived = value;
    },
    send: async (payload) => {
      calls.push(["send", payload]);
      return {
        async delete() {
          calls.push(["delete"]);
        },
      };
    },
    members: {
      async remove() {},
    },
  };

  await setThreadMembership(thread, "user-1", true);

  assert.deepEqual(calls, [
    ["setArchived", false],
    [
      "send",
      {
        content: "<@user-1>",
        allowedMentions: { users: ["user-1"] },
      },
    ],
    ["delete"],
  ]);
});

test("참가 취소는 스레드 멤버를 유지해 제거 시스템 메시지를 만들지 않는다", async () => {
  const calls = [];
  const thread = {
    archived: true,
    async setArchived(value) {
      calls.push(["setArchived", value]);
    },
    members: {
      async remove(userId) {
        calls.push(["remove", userId]);
        throw new Error("should_not_remove_thread_member");
      },
    },
  };

  await setThreadMembership(thread, "user-2", false);

  assert.deepEqual(calls, []);
});
