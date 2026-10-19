import assert from "node:assert/strict";
import test from "node:test";
import { CoalescingTaskQueue, getPresentationSyncNeeds } from "../src/presentation-sync.js";

function gate() {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { promise, release };
}

function currentPost(overrides = {}) {
  return {
    status: "active",
    expiryEnabled: false,
    expiresAt: 0,
    contentRevision: 2,
    imageRevision: 2,
    imageRendererVersion: 26,
    threadInfoRevision: 2,
    threadId: "thread",
    threadInfoMessageId: "info",
    threadInfoPinned: true,
    syncLastError: null,
    ...overrides,
  };
}

test("느린 갱신 중 연속 요청은 최신 상태의 갱신 한 번으로 합친다", async () => {
  const blocked = gate();
  const runs = [];
  let revision = 1;
  let starts = 0;
  const queue = new CoalescingTaskQueue(async (postId, context) => {
    const snapshot = revision;
    runs.push({ postId, snapshot, context });
    if (runs.length === 1) await blocked.promise;
    return snapshot;
  });

  const first = queue.enqueue(274);
  revision = 2;
  const second = queue.enqueue(274, "close", () => { starts += 1; });
  revision = 3;
  const third = queue.enqueue(274, null, () => { starts += 1; });
  revision = 4;
  const fourth = queue.enqueue(274, "latest", () => { starts += 1; });
  assert.equal(queue.has(274), true);
  assert.equal(runs.length, 1);

  blocked.release();
  assert.deepEqual(await Promise.all([first, second, third, fourth]), [1, 4, 4, 4]);
  assert.deepEqual(runs, [
    { postId: 274, snapshot: 1, context: null },
    { postId: 274, snapshot: 4, context: "latest" },
  ]);
  assert.equal(starts, 3);
  assert.equal(queue.has(274), false);
});

test("진행 중 갱신이 실패해도 대기 중 최신 갱신은 실행한다", async () => {
  const blocked = gate();
  let calls = 0;
  const queue = new CoalescingTaskQueue(async () => {
    calls += 1;
    if (calls === 1) {
      await blocked.promise;
      throw new Error("upload failed");
    }
    return "latest applied";
  });
  const failed = assert.rejects(queue.enqueue(274), /upload failed/);
  const pending = queue.enqueue(274);
  blocked.release();
  await failed;
  assert.equal(await pending, "latest applied");
  assert.equal(calls, 2);
  assert.equal(queue.has(274), false);
});

test("한 모집의 느린 갱신이 다른 모집을 막지 않는다", async () => {
  const blocked = gate();
  const queue = new CoalescingTaskQueue(async (postId) => {
    if (postId === 274) await blocked.promise;
    return postId;
  });
  const first = queue.enqueue(274);
  assert.equal(await queue.enqueue(275), 275);
  assert.equal(queue.has(274), true);
  blocked.release();
  assert.equal(await first, 274);
});

test("최신 마감 카드는 중복 요청이나 렌더러 버전 변경으로 다시 업로드하지 않는다", () => {
  const post = currentPost({ status: "closed", imageRendererVersion: 25 });
  assert.deepEqual(getPresentationSyncNeeds(post, 26), { image: false, thread: false });
  assert.deepEqual(getPresentationSyncNeeds({ ...post, contentRevision: 3 }, 26), { image: true, thread: true });
});

test("렌더러 변경은 활성 카드만 갱신하고 최신 고정 댓글은 유지한다", () => {
  const post = currentPost({ imageRendererVersion: 25 });
  assert.deepEqual(getPresentationSyncNeeds(post, 26), { image: true, thread: false });
  assert.deepEqual(getPresentationSyncNeeds(currentPost({ threadInfoRevision: 1 }), 26), { image: false, thread: true });
});

test("삭제된 모집의 카드는 삭제 실패 복구가 필요할 때만 갱신한다", () => {
  const post = currentPost({ status: "deleted", contentRevision: 3 });
  assert.equal(getPresentationSyncNeeds(post, 26).image, false);
  assert.equal(getPresentationSyncNeeds({ ...post, syncLastError: "message_delete:50013" }, 26).image, true);
});

test("아직 상태 보정 전이어도 유지기한이 지난 활성 카드는 종료 표시한다", () => {
  const post = currentPost({ expiryEnabled: true, expiresAt: 1_000 });
  assert.equal(getPresentationSyncNeeds(post, 26, 999).image, false);
  assert.equal(getPresentationSyncNeeds(post, 26, 1_000).image, true);
});
