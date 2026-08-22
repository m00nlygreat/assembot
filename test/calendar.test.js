import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCalendarModel,
  buildCalendarRange,
  buildCalendarSvg,
  buildIcsCalendar,
  escapeIcsText,
  escapeXml,
  renderCalendarPng,
} from "../src/calendar.js";

const USER_ID = "123456789012345678";
const NOW = Date.parse("2026-08-16T12:00:00+09:00");

test("캘린더는 서울 날짜 기준으로 오늘-7일부터 28일을 연속 표시한다", () => {
  const range = buildCalendarRange(NOW);

  assert.equal(range.todayKey, "2026-08-16");
  assert.equal(range.startKey, "2026-08-09");
  assert.equal(range.endExclusiveKey, "2026-09-06");
  assert.equal(range.days.length, 28);
  assert.equal(range.days[0].dateKey, "2026-08-09");
  assert.equal(range.days.at(-1).dateKey, "2026-09-05");
  assert.equal(range.days.find((day) => day.isToday).dateKey, "2026-08-16");
  assert.deepEqual(range.days.slice(0, 7).map((day) => day.weekday), [0, 1, 2, 3, 4, 5, 6]);
});

test("캘린더 날짜 계산은 연도 경계를 넘는다", () => {
  const range = buildCalendarRange(Date.parse("2026-12-31T23:30:00+09:00"));

  assert.equal(range.startKey, "2026-12-24");
  assert.equal(range.days.at(-1).dateKey, "2027-01-20");
  assert.equal(range.days.filter((day) => day.year === 2027).length, 20);
});

test("캘린더는 명시한 날짜 범위를 사용하고 주 단위 격자를 확장한다", () => {
  const now = NOW;
  const model = buildCalendarModel([
    {
      id: 11,
      status: "active",
      confirmedStartAt: Date.parse("2026-08-31T20:00:00+09:00"),
      topic: "월말 일정",
    },
  ], now, {
    timeZone: "Asia/Seoul",
    range: { startKey: "2026-08-01", endKey: "2026-08-31" },
  });
  const svg = buildCalendarSvg([], now, {
    range: { startKey: "2026-08-01", endKey: "2026-08-31" },
  });

  assert.equal(model.startKey, "2026-08-01");
  assert.equal(model.endKey, "2026-08-31");
  assert.equal(model.days.length, 31);
  assert.equal(model.gridDays.length, 42);
  assert.equal(model.days.at(-1).events[0].topic, "월말 일정");
  assert.match(svg, /aria-label="Assembot Calendar 2026\. 8\. 1\. — 8\. 31\."/);
  assert.match(svg, /height="1424\.5"/);
});

test("일정의 날짜와 시각은 UTC 저장값을 서울 현지 날짜·시각으로 변환한다", () => {
  const model = buildCalendarModel([
    {
      id: 9,
      confirmedStartAt: Date.parse("2026-08-31T15:00:00Z"),
      topic: "월 경계",
    },
  ], NOW);
  const day = model.days.find((item) => item.dateKey === "2026-09-01");

  assert.deepEqual(day.events.map((event) => ({ time: event.time, topic: event.topic })), [
    { time: "00:00", topic: "월 경계" },
  ]);
});

test("SVG는 활성 모집만 카드와 막대로 표시하고 마감 모집은 텍스트와 체크마크만 표시한다", () => {
  const svg = buildCalendarSvg([
    {
      id: 1,
      status: "active",
      capacity: 5,
      participantCount: 2,
      confirmedStartAt: Date.parse("2026-08-11T20:00:00+09:00"),
      topic: "A&B <레이드>",
    },
    {
      id: 2,
      status: "closed",
      confirmedStartAt: Date.parse("2026-08-12T20:00:00+09:00"),
      topic: "마감 레이드",
    },
    {
      id: 3,
      status: "deleted",
      confirmedStartAt: Date.parse("2026-08-13T20:00:00+09:00"),
      topic: "삭제된 레이드",
    },
  ], NOW, { userId: USER_ID });

  assert.equal((svg.match(/data-field="day"/g) || []).length, 28);
  assert.match(svg, /data-user-id="123456789012345678"/);
  assert.match(svg, /data-date="2026-08-11"/);
  assert.match(svg, /20:00 A&amp;B &lt;레이드&gt;/);
  assert.equal(svg.includes("20:00 A&B <레이드>"), false);
  assert.match(svg, /data-field="event"[^>]*data-variant="chip"[^>]*data-status="active"[^>]*data-icon="🤘"/);
  assert.match(svg, /data-field="event"[^>]*data-variant="plain"[^>]*data-status="closed"[^>]*data-icon="✔"/);
  assert.doesNotMatch(svg, /삭제된 레이드/);
  const activeBar = svg.match(/<g data-field="event-bar" data-status="active"[\s\S]*?<\/g>/)?.[0] || "";
  assert.ok(activeBar);
  assert.match(activeBar, /data-capacity="5" data-participant-count="2" data-filled-count="2"/);
  assert.equal((activeBar.match(/data-field="event-bar-segment"/g) || []).length, 5);
  assert.equal((activeBar.match(/data-occupied="true"/g) || []).length, 2);
  const segmentWidths = [...activeBar.matchAll(/data-field="event-bar-segment"[^>]*width="([\d.]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(segmentWidths).size, 1);
  const occupiedColors = [...activeBar.matchAll(/data-field="event-bar-segment"[^>]*data-occupied="true"[^>]*fill="([^"]+)"/g)].map((match) => match[1]);
  const vacantColors = [...activeBar.matchAll(/data-field="event-bar-segment"[^>]*data-occupied="false"[^>]*fill="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(occupiedColors).size, 1);
  assert.equal(new Set(vacantColors).size, 1);
  assert.notEqual(occupiedColors[0], vacantColors[0]);
  const separatorWidths = [...activeBar.matchAll(/data-field="event-bar-separator"[^>]*width="([\d.]+)"/g)].map((match) => Number(match[1]));
  assert.ok(separatorWidths.every((width) => width <= 1.5));
  assert.equal(svg.includes('data-field="event-bar" data-status="closed"'), false);
  const closedEvent = svg.match(/<g data-field="event" data-variant="plain"[^>]*data-status="closed"[\s\S]*?<\/g>/)?.[0] || "";
  assert.ok(closedEvent);
  assert.doesNotMatch(closedEvent, /<rect /);
  assert.match(closedEvent, /data-field="event-status-icon"[^>]*>✔<\/text>/);
  assert.match(closedEvent, /20:00 마감 레이드/);
});

test("일정 미정인 활성 모집을 캘린더 아래에 표시한다", () => {
  const posts = [
    {
      id: 10,
      status: "active",
      createdAt: 2,
      topic: "보드게임 일정 미정",
      eventTime: "이번 주 토요일 오후 10시",
      confirmedStartAt: null,
    },
    {
      id: 11,
      status: "active",
      createdAt: 1,
      topic: "레이드 시간 조율 중",
      eventTime: "일정 조율 중",
      confirmedStartAt: "",
    },
    {
      id: 12,
      status: "closed",
      topic: "종료되어 숨김",
      confirmedStartAt: null,
    },
    {
      id: 13,
      status: "active",
      topic: "확정 일정",
      confirmedStartAt: Date.parse("2026-08-18T20:00:00+09:00"),
    },
  ];
  const model = buildCalendarModel(posts, NOW);
  const svg = buildCalendarSvg(posts, NOW);

  assert.deepEqual(model.unscheduledPosts.map((post) => post.id), [10, 11]);
  assert.match(svg, /data-field="unscheduled-section" data-count="2" data-row-count="1"/);
  assert.equal((svg.match(/data-field="unscheduled-event"/g) || []).length, 2);
  assert.match(svg, /data-field="unscheduled-event"[^>]*data-post-id="11"/);
  assert.match(svg, /data-field="unscheduled-event"[^>]*data-post-id="10"/);
  assert.match(svg, />일정 미정<\/text>/);
  assert.match(svg, /보드게임 일정 미정/);
  assert.match(svg, /레이드 시간 조율 중/);
  assert.match(svg, /data-field="unscheduled-event-time"[^>]*>이번 주 토요일 오후 10시<\/text>/);
  assert.match(svg, /data-field="unscheduled-event-time"[^>]*>일정 조율 중<\/text>/);
  assert.ok(Number(svg.match(/^<svg[^>]* height="([\d.]+)"/)?.[1]) > 1_024);
});

test("일정 미정 모집은 한 줄 단위로 줄바꿈하고 요약하지 않는다", () => {
  const posts = Array.from({ length: 8 }, (_, index) => ({
    id: 100 + index,
    status: "active",
    createdAt: index + 1,
    topic: `아주 긴 미정 모집 제목 ${index + 1}`,
    confirmedStartAt: null,
  }));
  const svg = buildCalendarSvg(posts, NOW);
  const rowCount = Number(svg.match(/data-field="unscheduled-section"[^>]*data-row-count="(\d+)"/)?.[1]);
  const chipYs = [...svg.matchAll(/data-field="unscheduled-chip"[^>]* y="([\d.]+)"/g)].map((match) => match[1]);

  assert.ok(rowCount > 1);
  assert.equal((svg.match(/data-field="unscheduled-event"/g) || []).length, posts.length);
  assert.equal(svg.includes('data-field="unscheduled-summary"'), false);
  assert.equal(svg.includes("외 "), false);
  assert.ok(new Set(chipYs).size > 1);
  assert.ok(Number(svg.match(/^<svg[^>]* height="([\d.]+)"/)?.[1]) > 1_102);
});

test("SVG는 이모지 글리프를 Twemoji 경로로 삽입한다", () => {
  const svg = buildCalendarSvg([
    {
      id: 8,
      status: "active",
      confirmedStartAt: Date.parse("2026-08-11T20:00:00+09:00"),
      topic: "🎮 한글 게임",
    },
  ], NOW);
  assert.match(svg, /data-field="event-status-icon"[^>]*viewBox="0 0 36 36"/);
  assert.match(svg, /data-field="event-label"[\s\S]*>20:00 <\/text>/);
  assert.match(svg, /> 한글 게임<\/text>/);
});

test("날짜 칸은 전체 일정 수를 표시하고 활성 일정을 먼저 최대 3개 보여준다", () => {
  const posts = [
    { id: 1, status: "closed", confirmedStartAt: Date.parse("2026-08-12T18:00:00+09:00"), topic: "마감 이른" },
    { id: 2, status: "active", confirmedStartAt: Date.parse("2026-08-12T20:00:00+09:00"), topic: "활성 늦은" },
    { id: 3, status: "active", confirmedStartAt: Date.parse("2026-08-12T19:00:00+09:00"), topic: "활성 이른" },
    { id: 4, status: "closed", confirmedStartAt: Date.parse("2026-08-12T21:00:00+09:00"), topic: "마감 늦은" },
    { id: 5, status: "active", confirmedStartAt: Date.parse("2026-08-12T22:00:00+09:00"), topic: "활성 가장 늦은" },
  ];
  const model = buildCalendarModel(posts, NOW);
  const day = model.days.find((item) => item.dateKey === "2026-08-12");
  const svg = buildCalendarSvg(posts, NOW);
  const visibleEventIds = [...svg.matchAll(/data-field="event"[^>]*data-post-id="([^"]+)"/g)].map((match) => match[1]);

  assert.deepEqual(day.events.map((event) => ({ id: event.id, status: event.status })), [
    { id: 3, status: "active" },
    { id: 2, status: "active" },
    { id: 5, status: "active" },
    { id: 1, status: "closed" },
    { id: 4, status: "closed" },
  ]);
  assert.match(svg, /data-field="event-count" data-count="5"[^>]*>5개<\/text>/);
  assert.deepEqual(visibleEventIds, ["3", "2", "5"]);
  assert.equal((svg.match(/data-field="event"/g) || []).length, 3);
  assert.equal(svg.includes("+2개 일정"), false);
  assert.equal(svg.includes("overflow"), false);
});

test("SVG는 2배 크기의 PNG로 변환된다", () => {
  const svg = buildCalendarSvg([], NOW);
  const png = renderCalendarPng(svg);

  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 3_072);
  assert.equal(png.readUInt32BE(20), 2_048);
  assert.ok(png.length > 1_000);
});

test("ICS는 활성·마감 확정 일정마다 VEVENT를 만들고 KST와 특수문자를 보존한다", () => {
  const ics = buildIcsCalendar([
    {
      id: 1,
      status: "active",
      confirmedStartAt: Date.parse("2026-08-22T20:00:00+09:00"),
      confirmedEndAt: Date.parse("2026-08-22T21:30:00+09:00"),
      topic: "레이드, A; B\\C",
      eventTime: "토요일\n저녁",
    },
    {
      id: 2,
      status: "closed",
      confirmedStartAt: Date.parse("2026-08-23T20:00:00+09:00"),
      topic: "제외",
    },
    {
      id: 3,
      status: "deleted",
      confirmedStartAt: Date.parse("2026-08-24T20:00:00+09:00"),
      topic: "삭제되어 제외",
    },
    {
      id: 4,
      status: "active",
      confirmedStartAt: null,
      topic: "확정 없음",
    },
  ], { userId: USER_ID, now: NOW, title: "달빛 서버" });

  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.match(ics, /X-WR-CALNAME:달빛 서버/);
  assert.match(ics, /DTSTART;TZID=Asia\/Seoul:20260822T200000/);
  assert.match(ics, /DTEND;TZID=Asia\/Seoul:20260822T213000/);
  assert.ok(ics.includes("SUMMARY:레이드\\, A\\; B\\\\C"));
  assert.ok(ics.includes("DESCRIPTION:토요일\\n저녁"));
  assert.match(ics, /SUMMARY:제외/);
  assert.doesNotMatch(ics, /삭제되어 제외/);
  assert.match(ics, /X-ASSEMBOT-STATUS:closed/);
  assert.match(ics, /DTSTAMP:20260816T030000Z/);
  assert.match(ics, /\r\nEND:VCALENDAR\r\n$/);
});

test("ICS 긴 줄은 UTF-8 75바이트 이하로 접고 XML·ICS 이스케이프 함수는 독립 동작한다", () => {
  const ics = buildIcsCalendar([
    {
      id: 3,
      status: "active",
      confirmedStartAt: Date.parse("2026-08-25T20:00:00+09:00"),
      topic: "긴 주제 ".repeat(40),
    },
  ], { userId: USER_ID, now: NOW });

  for (const line of ics.split("\r\n")) {
    assert.ok(Buffer.byteLength(line, "utf8") <= 75, `line is too long: ${line}`);
  }
  assert.equal(escapeXml(`a&<>'"`), "a&amp;&lt;&gt;&apos;&quot;");
  assert.equal(escapeIcsText("a,b;c\\d\ne"), "a\\,b\\;c\\\\d\\ne");
});
