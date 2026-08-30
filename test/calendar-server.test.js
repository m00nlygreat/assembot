import assert from "node:assert/strict";
import test from "node:test";
import { createCalendarServer } from "../src/calendar-server.js";

const USER_ID = "123456789012345678";
const SERVER_ID = "1274743850191290542";
const NOW = Date.parse("2026-08-16T12:00:00+09:00");

async function withServer(posts, callback, resolveTitle = null, runQuery = () => []) {
  const store = {
    listUserConfirmedPosts(userId) {
      assert.equal(userId, USER_ID);
      return posts;
    },
    listGuildConfirmedPosts(serverId) {
      assert.equal(serverId, SERVER_ID);
      return posts;
    },
    executeQuery(query) {
      return runQuery(query);
    },
  };
  const calendarServer = createCalendarServer({
    store,
    port: 0,
    host: "127.0.0.1",
    now: () => NOW,
    resolveTitle,
  });
  const address = await calendarServer.start();
  try {
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await calendarServer.close();
  }
}

test("HTTP 서버는 사용자 SVG를 inline 헤더로 제공한다", async () => {
  await withServer([
    {
      id: 1,
      status: "active",
      confirmedStartAt: Date.parse("2026-08-11T20:00:00+09:00"),
      topic: "레이드",
    },
  ], async (baseUrl) => {
    const response = await fetch(`${baseUrl}/cal/u${USER_ID}.svg`);
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^image\/svg\+xml/);
    assert.equal(response.headers.get("content-disposition"), `inline; filename="assembot-u${USER_ID}.svg"`);
    assert.match(body, /data-user-id="123456789012345678"/);
    assert.match(body, /data-field="event"[^>]*data-status="active"/);
  });
});

test("캘린더 상단 레이블은 사용자명 resolver 결과를 사용한다", async () => {
  let resolveCount = 0;
  await withServer([], async (baseUrl) => {
    const firstResponse = await fetch(`${baseUrl}/cal/u${USER_ID}.svg`);
    const firstBody = await firstResponse.text();
    const secondResponse = await fetch(`${baseUrl}/cal/u${USER_ID}.svg`);
    const secondBody = await secondResponse.text();
    const icsResponse = await fetch(`${baseUrl}/cal/u${USER_ID}.ics`);
    const ics = await icsResponse.text();

    assert.match(firstBody, /data-field="title"[^>]*>Moon&apos;s Playground</);
    assert.match(secondBody, /data-field="title"[^>]*>Moon&apos;s Playground</);
    assert.match(ics, /X-WR-CALNAME:Moon's Playground/);
    assert.equal(resolveCount, 1);
  }, async ({ scope, userId }) => {
    assert.equal(scope, "user");
    assert.equal(userId, USER_ID);
    resolveCount += 1;
    return "Moon's Playground";
  });
});

test("HTTP 서버는 기존 서버 SVG 경로와 서버명 레이블을 제공한다", async () => {
  await withServer([
    {
      id: 7,
      status: "closed",
      confirmedStartAt: Date.parse("2026-08-13T20:00:00+09:00"),
      topic: "마감 게임",
    },
  ], async (baseUrl) => {
    const response = await fetch(`${baseUrl}/cal/${SERVER_ID}.svg`);
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-disposition"), `inline; filename="assembot-${SERVER_ID}.svg"`);
    assert.match(body, /data-server-id="1274743850191290542"/);
    assert.match(body, /data-field="title"[^>]*>Assembot Guild</);
    assert.match(body, /data-field="event"[^>]*data-status="closed"[^>]*data-icon="✔"/);
  }, async ({ scope, serverId }) => {
    assert.equal(scope, "server");
    assert.equal(serverId, SERVER_ID);
    return "Assembot Guild";
  });
});

test("HTTP 서버는 PNG와 실시간 ICS를 제공한다", async () => {
  let posts = [];
  await withServer(posts, async (baseUrl) => {
    posts.push({
      id: 3,
      status: "active",
      confirmedStartAt: null,
      topic: "일정 미정",
    });
    const emptyIcs = await (await fetch(`${baseUrl}/cal/u${USER_ID}.ics`)).text();
    assert.equal((emptyIcs.match(/BEGIN:VEVENT/g) || []).length, 0);

    const unscheduledSvg = await (await fetch(`${baseUrl}/cal/u${USER_ID}.svg`)).text();
    assert.match(unscheduledSvg, /data-field="unscheduled-section" data-count="1"/);

    posts.push({
      id: 2,
      status: "active",
      confirmedStartAt: Date.parse("2026-08-22T20:00:00+09:00"),
      topic: "보드게임",
    });
    const icsResponse = await fetch(`${baseUrl}/cal/u${USER_ID}.ics`);
    const ics = await icsResponse.text();
    assert.equal(icsResponse.status, 200);
    assert.match(icsResponse.headers.get("content-type"), /^text\/calendar/);
    assert.equal(icsResponse.headers.get("content-disposition"), `attachment; filename="assembot-u${USER_ID}.ics"`);
    assert.match(ics, /SUMMARY:보드게임/);
    assert.doesNotMatch(ics, /일정 미정/);

    const pngResponse = await fetch(`${baseUrl}/cal/u${USER_ID}.png`);
    const png = Buffer.from(await pngResponse.arrayBuffer());
    assert.equal(pngResponse.status, 200);
    assert.equal(pngResponse.headers.get("content-type"), "image/png");
    assert.equal(pngResponse.headers.get("content-disposition"), `inline; filename="assembot-u${USER_ID}.png"`);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), 3_072);
    assert.equal(png.readUInt32BE(20), 2_252);
  });
});

test("HTTP 서버는 날짜·상태 파라미터로 커스텀 캘린더를 제공한다", async () => {
  await withServer([
    {
      id: 21,
      status: "closed",
      confirmedStartAt: Date.parse("2026-08-31T20:00:00+09:00"),
      topic: "월말 일정",
    },
  ], async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/cal/u${USER_ID}.svg?from=2026-08-01&to=2026-08-31&status=closed`,
    );
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-assembot-calendar-from"), "2026-08-01");
    assert.equal(response.headers.get("x-assembot-calendar-to"), "2026-08-31");
    assert.equal(response.headers.get("x-assembot-calendar-status"), "closed");
    assert.match(body, /aria-label="Assembot Calendar 2026\. 8\. 1\. — 8\. 31\."/);
    assert.match(body, /data-date="2026-08-31"/);
  });
});

test("HTTP 서버는 잘못된 캘린더 범위와 상태를 400으로 거절한다", async () => {
  await withServer([], async (baseUrl) => {
    const invalidStatus = await fetch(`${baseUrl}/cal/u${USER_ID}.svg?status=unknown`);
    assert.equal(invalidStatus.status, 400);

    const invalidDate = await fetch(`${baseUrl}/cal/u${USER_ID}.svg?from=2026-02-30&to=2026-03-01`);
    assert.equal(invalidDate.status, 400);

    const oversizedRange = await fetch(`${baseUrl}/cal/u${USER_ID}.ics?from=2026-01-01&to=2026-04-01`);
    assert.equal(oversizedRange.status, 400);
  });
});

test("HTTP 서버는 잘못된 사용자 ID와 경로를 구분해 거절한다", async () => {
  await withServer([], async (baseUrl) => {
    const invalidId = await fetch(`${baseUrl}/cal/unot-a-user.svg`);
    assert.equal(invalidId.status, 400);
    assert.equal(invalidId.headers.get("content-disposition"), null);

    const invalidServerId = await fetch(`${baseUrl}/cal/not-a-server.svg`);
    assert.equal(invalidServerId.status, 400);
    assert.equal(invalidServerId.headers.get("content-disposition"), null);

    const invalidPath = await fetch(`${baseUrl}/cal/legacy/${SERVER_ID}.svg`);
    assert.equal(invalidPath.status, 404);
    assert.equal(invalidPath.headers.get("content-disposition"), null);

    const unsupportedMethod = await fetch(`${baseUrl}/cal/u${USER_ID}.svg`, { method: "POST" });
    assert.equal(unsupportedMethod.status, 405);
    assert.equal(unsupportedMethod.headers.get("allow"), "GET, HEAD");
    assert.equal(unsupportedMethod.headers.get("content-disposition"), null);
  });
});

test("HTTP 서버는 query 파라미터를 그대로 실행하고 JSON 결과를 반환한다", async () => {
  let executedQuery;
  await withServer([], async (baseUrl) => {
    const query = "SELECT topic FROM party_posts WHERE guild_id = 'guild-1'";
    const response = await fetch(`${baseUrl}/query?query=${encodeURIComponent(query)}`);

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^application\/json/);
    assert.deepEqual(await response.json(), [{ topic: "레이드" }]);
  }, null, (query) => {
    executedQuery = query;
    return [{ topic: "레이드" }];
  });
  assert.equal(executedQuery, "SELECT topic FROM party_posts WHERE guild_id = 'guild-1'");
});

test("HTTP 서버는 query가 없거나 SQL 실행에 실패하면 400을 반환한다", async () => {
  await withServer([], async (baseUrl) => {
    const missingQuery = await fetch(`${baseUrl}/query`);
    assert.equal(missingQuery.status, 400);

    const invalidQuery = await fetch(`${baseUrl}/query?QUERY=${encodeURIComponent("SELECT")}`);
    assert.equal(invalidQuery.status, 400);
    assert.deepEqual(await invalidQuery.json(), { error: "invalid query" });
  }, null, () => {
    throw new Error("invalid query");
  });
});
