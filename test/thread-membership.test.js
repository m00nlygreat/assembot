import assert from "node:assert/strict";
import test from "node:test";
import { setThreadMembership } from "../src/thread-membership.js";

test("보관된 스레드에 참가자를 추가하기 전에 스레드를 다시 연다", async () => {
  const calls = [];
  const thread = {
    archived: true,
    async setArchived(value) {
      calls.push(["setArchived", value]);
      this.archived = value;
    },
    members: {
      async add(userId) {
        calls.push(["add", userId]);
        return userId;
      },
    },
  };

  await setThreadMembership(thread, "user-1", true);

  assert.deepEqual(calls, [
    ["setArchived", false],
    ["add", "user-1"],
  ]);
});

test("참가 취소는 해당 사용자를 스레드에서 제거한다", async () => {
  const calls = [];
  const thread = {
    archived: false,
    members: {
      async remove(userId) {
        calls.push(["remove", userId]);
        return userId;
      },
    },
  };

  await setThreadMembership(thread, "user-2", false);

  assert.deepEqual(calls, [["remove", "user-2"]]);
});

test("이미 스레드에 없는 참가자의 취소는 성공으로 처리한다", async () => {
  const thread = {
    archived: false,
    members: {
      async remove() {
        throw Object.assign(new Error("unknown_member"), { code: 10_007 });
      },
    },
  };

  await assert.doesNotReject(() => setThreadMembership(thread, "user-3", false));
});
