import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Store } from "../src/database.js";

function withStore(callback) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "assembot-test-"));
  const store = new Store(path.join(directory, "test.sqlite"));
  try {
    callback(store);
  } finally {
    store.db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function createPost(store) {
  return store.createPartyPost({
    guildId: "guild",
    channelId: "channel",
    authorId: "author",
    topic: "주제",
    capacity: 4,
    eventTime: "오늘",
    description: "설명",
    expiresAt: Date.now() + 60_000,
    expiryEnabled: true,
  });
}

test("임의 SQL 쿼리를 실행하고 조회 결과를 반환한다", () => withStore((store) => {
  const result = store.executeQuery("SELECT 42 AS answer, '테스트' AS label");

  assert.deepEqual(result.map((row) => ({ ...row })), [{ answer: 42, label: "테스트" }]);
}));

test("새 동기화 컬럼과 부분 고유 인덱스를 반복 마이그레이션한다", () => withStore((store) => {
  store.migrate();
  const settingColumns = store.db.prepare("PRAGMA table_info(guild_settings)").all().map((column) => column.name);
  assert.ok(settingColumns.includes("expiry_enabled"));
  const columns = store.db.prepare("PRAGMA table_info(party_posts)").all().map((column) => column.name);
  for (const name of [
    "confirmed_start_at",
    "confirmed_end_at",
    "thread_info_message_id",
    "thread_info_pinned",
    "content_revision",
    "image_revision",
    "image_renderer_version",
    "thread_info_revision",
    "sync_failure_count",
    "sync_retry_at",
    "sync_last_error",
  ]) assert.ok(columns.includes(name));
  const indexes = store.db.prepare("PRAGMA index_list(party_posts)").all().map((index) => index.name);
  assert.ok(indexes.includes("idx_party_posts_thread_info_message_id"));
}));

test("기존 canceled·expired 상태를 closed로 한 번만 마이그레이션한다", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "assembot-status-migration-test-"));
  const databasePath = path.join(directory, "legacy.sqlite");
  let store = new Store(databasePath);

  try {
    const canceledId = createPost(store);
    const expiredId = createPost(store);
    store.db.prepare("UPDATE party_posts SET status = 'canceled' WHERE id = ?").run(canceledId);
    store.db.prepare("UPDATE party_posts SET status = 'expired' WHERE id = ?").run(expiredId);
    store.close();

    store = new Store(databasePath);
    assert.equal(store.getPartyPost(canceledId).status, "closed");
    assert.equal(store.getPartyPost(expiredId).status, "closed");
    assert.equal(store.getPartyPost(canceledId).contentRevision, 2);
    assert.equal(store.getPartyPost(expiredId).contentRevision, 2);
    store.close();

    store = new Store(databasePath);
    assert.equal(store.getPartyPost(canceledId).contentRevision, 2);
    assert.equal(store.getPartyPost(expiredId).contentRevision, 2);
  } finally {
    store?.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("기존 모집의 event_time을 보존하면서 확정 일정 컬럼을 추가한다", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "assembot-schedule-legacy-test-"));
  const databasePath = path.join(directory, "legacy.sqlite");
  const legacy = new DatabaseSync(databasePath);
  legacy.exec(`
    CREATE TABLE party_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT UNIQUE,
      author_id TEXT NOT NULL,
      post_message TEXT NOT NULL DEFAULT '',
      topic TEXT NOT NULL,
      capacity INTEGER NOT NULL,
      event_time TEXT NOT NULL,
      description TEXT,
      game_url TEXT,
      game_thumbnail_url TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      expires_at INTEGER NOT NULL,
      expiry_enabled INTEGER NOT NULL DEFAULT 1,
      expiry_reminded_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO party_posts (
      guild_id, channel_id, author_id, topic, capacity, event_time,
      description, status, expires_at, expiry_enabled, created_at, updated_at
    ) VALUES ('guild', 'channel', 'author', '주제', 4, '기존 자유 일정',
      '설명', 'active', 0, 1, 1, 1);
  `);
  legacy.close();

  const store = new Store(databasePath);
  try {
    const post = store.getPartyPost(1);
    assert.equal(post.eventTime, "기존 자유 일정");
    assert.equal(post.confirmedStartAt, null);
    assert.equal(post.confirmedEndAt, null);
  } finally {
    store.db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("기존 서버의 유지기한 설정은 자동 삭제 설정값을 이어받아 마이그레이션한다", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "assembot-legacy-test-"));
  const databasePath = path.join(directory, "legacy.sqlite");
  const legacy = new DatabaseSync(databasePath);
  legacy.exec(`
    CREATE TABLE guild_settings (
      guild_id TEXT PRIMARY KEY,
      auto_delete_enabled INTEGER NOT NULL DEFAULT 1,
      dm_notifications_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO guild_settings (guild_id, auto_delete_enabled, dm_notifications_enabled, updated_at)
    VALUES ('guild', 0, 1, 0);
  `);
  legacy.close();

  const store = new Store(databasePath);
  try {
    assert.equal(store.getSettings("guild").expiryEnabled, false);
    assert.equal(store.getSettings("guild").autoDeleteEnabled, false);
  } finally {
    store.db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("유지기한과 자동 삭제 설정을 서로 독립적으로 저장한다", () => withStore((store) => {
  assert.deepEqual(store.getSettings("guild"), {
    guildId: "guild",
    expiryEnabled: true,
    autoDeleteEnabled: true,
    dmNotificationsEnabled: true,
  });

  store.setSetting("guild", "expiry", false);
  assert.equal(store.getSettings("guild").expiryEnabled, false);
  assert.equal(store.getSettings("guild").autoDeleteEnabled, true);

  store.setSetting("guild", "auto_delete", false);
  assert.equal(store.getSettings("guild").expiryEnabled, false);
  assert.equal(store.getSettings("guild").autoDeleteEnabled, false);

  store.setSetting("guild", "expiry", true);
  assert.equal(store.getSettings("guild").expiryEnabled, true);
  assert.equal(store.getSettings("guild").autoDeleteEnabled, false);
}));

test("주기 확인 대상은 유지기한 사용 서버의 활성 모집으로 제한한다", () => withStore((store) => {
  const enabledPostId = createPost(store);
  store.getSettings("disabled-guild");
  store.setSetting("disabled-guild", "expiry", false);
  const disabledPostId = store.createPartyPost({
    guildId: "disabled-guild",
    channelId: "channel",
    authorId: "author",
    topic: "무기한 모집",
    capacity: 4,
    eventTime: "오늘",
    description: "설명",
    expiresAt: 0,
    expiryEnabled: false,
  });

  assert.deepEqual(
    store.listActivePostsInExpiryEnabledGuilds().map((post) => post.id),
    [enabledPostId],
  );

  store.markPostStatus(enabledPostId, "deleted");
  assert.equal(store.listActivePostsInExpiryEnabledGuilds().length, 0);
  assert.equal(store.getPartyPost(disabledPostId).status, "active");
}));

test("유저 캘린더 조회는 작성·참가한 활성 및 마감 모집을 반환한다", () => withStore((store) => {
  const now = Date.parse("2026-08-16T12:00:00+09:00");
  const userId = "123456789012345678";
  const joinedActiveId = store.createPartyPost({
    guildId: "guild-a",
    channelId: "channel",
    authorId: "author",
    topic: "참가 중",
    capacity: 4,
    eventTime: "토요일",
    confirmedStartAt: Date.parse("2026-08-22T20:00:00+09:00"),
    expiresAt: now + 60_000,
    expiryEnabled: true,
  });
  store.addParticipant(joinedActiveId, userId);

  const userUnscheduledId = store.createPartyPost({
    guildId: "guild-a",
    channelId: "channel",
    authorId: "author",
    topic: "확정 없음",
    capacity: 4,
    eventTime: "미정",
    expiresAt: now + 60_000,
    expiryEnabled: true,
  });
  store.addParticipant(userUnscheduledId, userId);

  const joinedClosedId = store.createPartyPost({
    guildId: "guild-b",
    channelId: "channel",
    authorId: "author",
    topic: "마감됨",
    capacity: 4,
    eventTime: "오늘",
    confirmedStartAt: Date.parse("2026-08-23T20:00:00+09:00"),
    expiresAt: now + 60_000,
    expiryEnabled: true,
  });
  store.addParticipant(joinedClosedId, userId);
  store.markPostStatus(joinedClosedId, "closed");

  const authoredId = store.createPartyPost({
    guildId: "guild-c",
    channelId: "channel",
    authorId: userId,
    topic: "작성한 모집",
    capacity: 4,
    eventTime: "오늘",
    confirmedStartAt: Date.parse("2026-08-24T20:00:00+09:00"),
    expiresAt: now + 60_000,
    expiryEnabled: true,
  });
  store.createPartyPost({
    guildId: "guild-d",
    channelId: "channel",
    authorId: "other-user",
    topic: "참가하지 않은 모집",
    capacity: 4,
    eventTime: "오늘",
    confirmedStartAt: Date.parse("2026-08-25T20:00:00+09:00"),
    expiresAt: now + 60_000,
    expiryEnabled: true,
  });

  assert.deepEqual(
    store.listUserConfirmedPosts(userId, { now }).map((post) => post.id),
    [joinedActiveId, joinedClosedId, authoredId],
  );
  assert.deepEqual(
    store.listUserConfirmedPosts(userId, { now, includeUnscheduled: true }).map((post) => post.id),
    [joinedActiveId, joinedClosedId, authoredId, userUnscheduledId],
  );
}));

test("서버 캘린더 조회는 해당 서버의 활성 및 마감 확정 모집을 반환한다", () => withStore((store) => {
  const now = Date.parse("2026-08-16T12:00:00+09:00");
  const activeId = store.createPartyPost({
    guildId: "calendar-guild",
    channelId: "channel",
    authorId: "author",
    topic: "활성 일정",
    capacity: 4,
    eventTime: "오늘",
    confirmedStartAt: Date.parse("2026-08-22T20:00:00+09:00"),
    expiresAt: now + 60_000,
    expiryEnabled: true,
  });
  const closedId = store.createPartyPost({
    guildId: "calendar-guild",
    channelId: "channel",
    authorId: "author",
    topic: "마감 일정",
    capacity: 4,
    eventTime: "내일",
    confirmedStartAt: Date.parse("2026-08-23T20:00:00+09:00"),
    expiresAt: now + 60_000,
    expiryEnabled: true,
  });
  store.markPostStatus(closedId, "closed");
  store.createPartyPost({
    guildId: "other-guild",
    channelId: "channel",
    authorId: "author",
    topic: "다른 서버",
    capacity: 4,
    eventTime: "모름",
    confirmedStartAt: Date.parse("2026-08-24T20:00:00+09:00"),
    expiresAt: now + 60_000,
    expiryEnabled: true,
  });
  const unscheduledId = store.createPartyPost({
    guildId: "calendar-guild",
    channelId: "channel",
    authorId: "author",
    topic: "확정 없음",
    capacity: 4,
    eventTime: "미정",
    expiresAt: now + 60_000,
    expiryEnabled: true,
  });

  assert.deepEqual(
    store.listGuildConfirmedPosts("calendar-guild", { now }).map((post) => post.id),
    [activeId, closedId],
  );
  assert.deepEqual(
    store.listGuildConfirmedPosts("calendar-guild", { includeUnscheduled: true, now }).map((post) => post.id),
    [activeId, closedId, unscheduledId],
  );
}));

test("캘린더 조회는 모집 정원과 현재 참가자 수를 함께 반환한다", () => withStore((store) => {
  const now = Date.parse("2026-08-16T12:00:00+09:00");
  const postId = store.createPartyPost({
    guildId: "calendar-guild",
    channelId: "channel",
    authorId: "author",
    topic: "참가 현황 일정",
    capacity: 5,
    eventTime: "오늘",
    confirmedStartAt: Date.parse("2026-08-22T20:00:00+09:00"),
    expiresAt: now + 60_000,
    expiryEnabled: true,
  });
  store.addParticipant(postId, "author");
  store.addParticipant(postId, "participant");
  store.addParticipant(postId, "standby", "standby");

  const [post] = store.listGuildConfirmedPosts("calendar-guild", { now });

  assert.equal(post.capacity, 5);
  assert.equal(post.participantCount, 2);
  assert.deepEqual(store.listUserConfirmedPosts("standby", { now }), []);
}));

test("캘린더 쿼리는 기본 4주 범위와 상태·사용자 필터를 적용한다", () => withStore((store) => {
  const now = Date.parse("2026-08-16T12:00:00+09:00");
  const createCalendarPost = ({ topic, startAt, authorId = "author", guildId = "calendar-guild" }) => store.createPartyPost({
    guildId,
    channelId: "channel",
    authorId,
    topic,
    capacity: 4,
    eventTime: "일정",
    confirmedStartAt: startAt,
    expiresAt: now + 60_000,
    expiryEnabled: true,
  });

  const oldId = createCalendarPost({
    topic: "기본 범위 이전",
    startAt: Date.parse("2026-08-08T23:59:00+09:00"),
  });
  const activeId = createCalendarPost({
    topic: "기본 범위 활성",
    startAt: Date.parse("2026-08-10T20:00:00+09:00"),
    authorId: "calendar-user",
  });
  const closedId = createCalendarPost({
    topic: "기본 범위 마감",
    startAt: Date.parse("2026-08-11T20:00:00+09:00"),
  });
  store.markPostStatus(closedId, "closed");
  const deletedId = createCalendarPost({
    topic: "삭제된 모집",
    startAt: Date.parse("2026-08-12T20:00:00+09:00"),
  });
  store.markPostStatus(deletedId, "deleted");
  const futureId = createCalendarPost({
    topic: "기본 범위 이후",
    startAt: Date.parse("2026-09-06T20:00:00+09:00"),
  });

  assert.deepEqual(
    store.listGuildConfirmedPosts("calendar-guild", { now }).map((post) => post.id),
    [activeId, closedId],
  );
  assert.deepEqual(
    store.listGuildConfirmedPosts("calendar-guild", { now, status: "active" }).map((post) => post.id),
    [activeId],
  );
  assert.deepEqual(
    store.listGuildConfirmedPosts("calendar-guild", { now, status: "closed" }).map((post) => post.id),
    [closedId],
  );
  assert.deepEqual(
    store.listGuildConfirmedPosts("calendar-guild", {
      startAt: Date.parse("2026-09-01T00:00:00+09:00"),
      endAt: Date.parse("2026-09-07T00:00:00+09:00"),
      now,
    }).map((post) => post.id),
    [futureId],
  );
  assert.deepEqual(
    store.listUserConfirmedPosts("calendar-user", { now }).map((post) => post.id),
    [activeId],
  );
  assert.equal(store.getPartyPost(deletedId).status, "deleted");
  assert.equal(store.getPartyPost(oldId).topic, "기본 범위 이전");
}));

test("비활동 자동 마감 대상은 유지기한 없는 활성 모집으로 제한한다", () => withStore((store) => {
  const noExpiryPostId = store.createPartyPost({
    guildId: "guild",
    channelId: "channel",
    authorId: "author",
    topic: "무기한 모집",
    capacity: 4,
    eventTime: "오늘",
    description: "설명",
    expiresAt: 0,
    expiryEnabled: false,
  });
  const expiryPostId = createPost(store);
  const closedPostId = store.createPartyPost({
    guildId: "guild",
    channelId: "channel",
    authorId: "author",
    topic: "이미 종료된 모집",
    capacity: 4,
    eventTime: "오늘",
    description: "설명",
    expiresAt: 0,
    expiryEnabled: false,
  });
  store.markPostStatus(closedPostId, "closed");

  assert.deepEqual(store.listActivePostsWithoutExpiry().map((post) => post.id), [noExpiryPostId]);
  assert.equal(store.markInactivePostClosed(noExpiryPostId), true);
  assert.equal(store.markInactivePostClosed(noExpiryPostId), false);
  assert.equal(store.markInactivePostClosed(expiryPostId), false);
  assert.equal(store.getPartyPost(noExpiryPostId).status, "closed");
}));

test("closed 모집은 서버 유지기한 정책에 맞춰 active로 되살린다", () => withStore((store) => {
  const noExpiryPostId = createPost(store);
  store.markPostStatus(noExpiryPostId, "closed");
  store.markExpiryReminderSent(noExpiryPostId);
  store.recordSyncFailure(noExpiryPostId, "message_delete", Object.assign(new Error("forbidden"), { code: 50013 }));
  const noExpiryRevision = store.getPartyPost(noExpiryPostId).contentRevision;

  assert.equal(store.reactivateClosedPost(noExpiryPostId, { expiryEnabled: false, expiresAt: 123 }), true);
  const noExpiryPost = store.getPartyPost(noExpiryPostId);
  assert.equal(noExpiryPost.status, "active");
  assert.equal(noExpiryPost.expiryEnabled, false);
  assert.equal(noExpiryPost.expiresAt, 0);
  assert.equal(noExpiryPost.expiryRemindedAt, null);
  assert.equal(noExpiryPost.syncFailureCount, 0);
  assert.equal(noExpiryPost.syncRetryAt, null);
  assert.equal(noExpiryPost.syncLastError, null);
  assert.equal(noExpiryPost.contentRevision, noExpiryRevision + 1);
  assert.equal(store.reactivateClosedPost(noExpiryPostId, { expiryEnabled: false, expiresAt: 0 }), false);

  const expiryPostId = createPost(store);
  store.markPostStatus(expiryPostId, "closed");
  const expiresAt = Date.now() + 3 * 24 * 60 * 60 * 1000;
  assert.equal(store.reactivateClosedPost(expiryPostId, { expiryEnabled: true, expiresAt }), true);
  const expiryPost = store.getPartyPost(expiryPostId);
  assert.equal(expiryPost.status, "active");
  assert.equal(expiryPost.expiryEnabled, true);
  assert.equal(expiryPost.expiresAt, expiresAt);

  const invalidExpiryPostId = createPost(store);
  store.markPostStatus(invalidExpiryPostId, "closed");
  assert.throws(
    () => store.reactivateClosedPost(invalidExpiryPostId, { expiryEnabled: true, expiresAt: Date.now() - 1 }),
    /expiry must be in the future/,
  );
}));

test("Discord 메시지 삭제 이벤트용 보정은 활성 모집만 삭제 상태로 바꾼다", () => withStore((store) => {
  const activePostId = createPost(store);
  store.attachMessage(activePostId, "active-message");
  assert.equal(store.markActivePostDeletedByMessage("active-message"), true);
  assert.equal(store.getPartyPost(activePostId).status, "deleted");
  assert.equal(store.markActivePostDeletedByMessage("active-message"), false);
  assert.equal(store.markActivePostDeletedByMessage("unknown-message"), false);
}));

test("참가·취소·수정·연장을 같은 트랜잭션 revision에 반영한다", () => withStore((store) => {
  const id = createPost(store);
  assert.equal(store.getPartyPost(id).contentRevision, 1);
  assert.equal(store.addParticipant(id, "author"), true);
  assert.equal(store.addParticipant(id, "author"), false);
  assert.equal(store.addParticipant(id, "guest"), true);
  assert.equal(store.removeParticipant(id, "guest", ""), true);
  store.updatePostExpiry(id, Date.now() + 120_000);
  store.updatePartyPost(id, {
    topic: "새 주제",
    capacity: 5,
    eventTime: "내일",
    description: "새 설명",
    gameUrl: null,
    gameThumbnailUrl: null,
  });
  assert.equal(store.getPartyPost(id).contentRevision, 6);
  assert.deepEqual(store.listParticipants(id).map((item) => item.userId), ["author"]);
}));

test("본 참가와 깍두기를 분리하고 전환·취소 상태를 저장한다", () => withStore((store) => {
  const id = createPost(store);
  store.addParticipant(id, "regular");
  store.addParticipant(id, "standby", "standby");

  let snapshot = store.getPartySnapshot(id);
  assert.deepEqual(snapshot.participants.map((participant) => participant.userId), ["regular"]);
  assert.deepEqual(snapshot.standbys.map((participant) => participant.userId), ["standby"]);

  assert.equal(store.setParticipantType(id, "regular", "standby", "일정 변경"), true);
  assert.equal(store.setParticipantType(id, "regular", "regular"), true);
  assert.equal(store.removeParticipant(id, "standby", "", "standby_leave"), true);

  snapshot = store.getPartySnapshot(id);
  assert.deepEqual(snapshot.participants.map((participant) => participant.userId), ["regular"]);
  assert.deepEqual(snapshot.standbys, []);
  assert.deepEqual(
    store.executeQuery(`SELECT kind, reason FROM cancellation_events WHERE post_id = ${id} ORDER BY id ASC`)
      .map((row) => ({ kind: row.kind, reason: row.reason })),
    [
      { kind: "participant_to_standby", reason: "일정 변경" },
      { kind: "standby_leave", reason: "" },
    ],
  );
}));

test("확정 일정은 자유 텍스트를 보존하면서 두 timestamp와 revision을 함께 저장한다", () => withStore((store) => {
  const id = createPost(store);
  const startAt = Date.parse("2026-08-22T20:00:00+09:00");
  const endAt = startAt + 60 * 60 * 1000;

  assert.equal(store.getPartyPost(id).confirmedStartAt, null);
  assert.equal(store.setConfirmedSchedule(id, startAt, endAt), true);

  const post = store.getPartyPost(id);
  assert.equal(post.eventTime, "오늘");
  assert.equal(post.confirmedStartAt, startAt);
  assert.equal(post.confirmedEndAt, endAt);
  assert.equal(post.contentRevision, 2);
}));

test("최초 모집 저장 시 확정 일정도 함께 저장한다", () => withStore((store) => {
  const startAt = Date.parse("2026-08-22T20:00:00+09:00");
  const endAt = startAt + 60 * 60 * 1000;
  const id = store.createPartyPost({
    guildId: "guild",
    channelId: "channel",
    authorId: "author",
    topic: "주제",
    capacity: 4,
    eventTime: "이번 주 토요일 오후 8시부터 9시",
    confirmedStartAt: startAt,
    confirmedEndAt: endAt,
    description: "설명",
    expiresAt: Date.now() + 60_000,
    expiryEnabled: true,
  });

  const post = store.getPartyPost(id);
  assert.equal(post.eventTime, "이번 주 토요일 오후 8시부터 9시");
  assert.equal(post.confirmedStartAt, startAt);
  assert.equal(post.confirmedEndAt, endAt);
  assert.equal(post.contentRevision, 1);
}));

test("최초 모집 저장은 잘못된 확정 일정 범위를 거부한다", () => withStore((store) => {
  assert.throws(
    () => store.createPartyPost({
      guildId: "guild",
      channelId: "channel",
      authorId: "author",
      topic: "주제",
      capacity: 4,
      eventTime: "오늘",
      confirmedStartAt: 200,
      confirmedEndAt: 100,
      description: "설명",
      expiresAt: Date.now() + 60_000,
      expiryEnabled: true,
    }),
    /Invalid confirmed schedule/,
  );
  assert.equal(store.listActivePosts().length, 0);
}));

test("확정 종료가 없으면 종료 timestamp를 NULL로 원자 저장한다", () => withStore((store) => {
  const id = createPost(store);
  const startAt = Date.parse("2026-08-22T20:00:00+09:00");

  assert.equal(store.setConfirmedSchedule(id, startAt, null), true);
  const post = store.getPartyPost(id);
  assert.equal(post.confirmedStartAt, startAt);
  assert.equal(post.confirmedEndAt, null);
  assert.equal(post.contentRevision, 2);
}));

test("확정 일정 저장은 유효하지 않은 범위를 거부하고 기존 값을 바꾸지 않는다", () => withStore((store) => {
  const id = createPost(store);
  assert.throws(
    () => store.setConfirmedSchedule(id, 200, 100),
    /Invalid confirmed schedule/,
  );
  assert.deepEqual(
    store.getPartyPost(id),
    { ...store.getPartyPost(id), confirmedStartAt: null, confirmedEndAt: null },
  );
}));

test("확정 일정의 두 열은 하나의 DB 트랜잭션으로 원자적으로 처리한다", () => withStore((store) => {
  const id = createPost(store);
  store.db.exec(`
    CREATE TRIGGER fail_confirmed_schedule
    BEFORE UPDATE OF confirmed_start_at ON party_posts
    BEGIN
      SELECT RAISE(ABORT, 'schedule write failed');
    END;
  `);

  assert.throws(
    () => store.setConfirmedSchedule(id, 200, 300),
    /schedule write failed/,
  );
  const post = store.getPartyPost(id);
  assert.equal(post.confirmedStartAt, null);
  assert.equal(post.confirmedEndAt, null);
  assert.equal(post.contentRevision, 1);
}));

test("저장된 전용 스레드로 모집을 조회한다", () => withStore((store) => {
  const id = createPost(store);
  store.attachThread(id, "thread-id");
  assert.equal(store.getPartyPostByThread("thread-id").id, id);
  assert.equal(store.getPartyPostByThread("other-thread"), null);
}));

test("표현별 revision과 실패 백오프를 독립 기록한다", () => withStore((store) => {
  const id = createPost(store);
  store.addParticipant(id, "author");
  const revision = store.getPartyPost(id).contentRevision;
  store.recordSyncFailure(id, "image", Object.assign(new Error("network"), { code: "ETIMEDOUT" }));
  let post = store.getPartyPost(id);
  assert.equal(post.syncFailureCount, 1);
  assert.ok(post.syncRetryAt > Date.now());
  assert.match(post.syncLastError, /^image:ETIMEDOUT/);
  store.markImageRevision(id, revision);
  post = store.getPartyPost(id);
  assert.equal(post.syncFailureCount, 1);
  store.attachThreadInfoMessage(id, "info", true);
  store.markThreadInfoRevision(id, revision, true);
  post = store.getPartyPost(id);
  assert.equal(post.imageRevision, revision);
  assert.equal(post.threadInfoRevision, revision);
  assert.equal(post.syncFailureCount, 0);
}));

test("삭제 실패는 종료 표현이 성공해도 백오프 재시도 대상으로 유지한다", () => withStore((store) => {
  const id = createPost(store);
  store.attachMessage(id, "message");
  store.addParticipant(id, "author");
  store.markPostStatus(id, "closed");
  const revision = store.getPartyPost(id).contentRevision;
  store.recordSyncFailure(id, "message_delete", Object.assign(new Error("forbidden"), { code: 50013 }));
  store.markImageRevision(id, revision);
  store.attachThread(id, "thread");
  store.attachThreadInfoMessage(id, "info", true);
  store.markThreadInfoRevision(id, revision, true);
  const post = store.getPartyPost(id);
  assert.equal(post.syncFailureCount, 1);
  assert.match(post.syncLastError, /^message_delete:/);
  assert.equal(store.listPostsNeedingSync(post.syncRetryAt + 1).some((item) => item.id === id), true);
}));

test("보정은 활성 모집을 우선하고 과거 마감 카드의 디자인 변경과 미게시 모집은 제외한다", () => withStore((store) => {
  function syncedPost(status) {
    const id = createPost(store);
    store.attachMessage(id, `message-${id}`);
    store.attachThread(id, `thread-${id}`);
    store.attachThreadInfoMessage(id, `info-${id}`, true);
    store.markPostStatus(id, status);
    const revision = store.getPartyPost(id).contentRevision;
    store.markImageRevision(id, revision, 25);
    store.markThreadInfoRevision(id, revision, true);
    return id;
  }

  const closed = syncedPost("closed");
  const pendingClose = syncedPost("closed");
  store.bumpContentRevision(pendingClose);
  const active = syncedPost("active");
  const unpublished = createPost(store);
  const pending = store.listPostsNeedingSync(Date.now(), 50, 26).map((post) => post.id);
  assert.deepEqual(pending, [active, pendingClose]);
  assert.equal(pending.includes(closed), false);
  assert.equal(pending.includes(unpublished), false);
  assert.deepEqual(store.listPostsNeedingSync(Date.now(), 1, 26).map((post) => post.id), [active]);
  store.attachMessage(pendingClose, null);
  assert.equal(store.getPartyPost(pendingClose).status, "closed");
  assert.deepEqual(store.listPostsNeedingSync(Date.now(), 50, 26).map((post) => post.id), [active]);
}));
