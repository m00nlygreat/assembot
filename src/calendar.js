import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import {
  buildCalendarRange as buildResolvedCalendarRange,
  CALENDAR_TIME_ZONE,
  resolveCalendarRange,
} from "./calendar-range.js";

export {
  CALENDAR_DAY_COUNT,
  CALENDAR_END_OFFSET_DAYS,
  CALENDAR_START_OFFSET_DAYS,
  CALENDAR_TIME_ZONE,
} from "./calendar-range.js";

export const CALENDAR_PNG_SCALE = 2;

const CALENDAR_WIDTH = 1_536;
const CALENDAR_HEIGHT = 1_024;
const FRAME_X = 24;
const FRAME_Y = 108;
const FRAME_WIDTH = 1_488;
const GRID_X = 33;
const GRID_Y = 115;
const GRID_WIDTH = 1_470;
const HEADER_HEIGHT = 66;
const GRID_BOTTOM = 982;
const CELL_WIDTH = GRID_WIDTH / 7;
const CELL_HEIGHT = (GRID_BOTTOM - (GRID_Y + HEADER_HEIGHT)) / 4;
const CALENDAR_BOTTOM_MARGIN = CALENDAR_HEIGHT - GRID_BOTTOM;
const EVENT_TOP = 62;
const EVENT_CHIP_HEIGHT = 36;
const EVENT_CHIP_GAP = 7;
const EVENT_SEGMENT_SEPARATOR_WIDTH = 1.5;
const MAX_VISIBLE_EVENTS = 3;
const UNSCHEDULED_SECTION_TOP = 18;
const UNSCHEDULED_SECTION_BOTTOM_MARGIN = 24;
const UNSCHEDULED_LABEL_X = 36;
const UNSCHEDULED_ITEMS_X = 160;
const UNSCHEDULED_ITEMS_END = 1_500;
const UNSCHEDULED_CHIP_HEIGHT = 60;
const UNSCHEDULED_CHIP_GAP = 8;
const UNSCHEDULED_CHIP_MIN_WIDTH = 180;
const UNSCHEDULED_CHIP_MAX_WIDTH = 380;
const UNSCHEDULED_TOPIC_TEXT_LIMIT = 16;
const UNSCHEDULED_EVENT_TIME_TEXT_LIMIT = 24;
const DEFAULT_FONT_FAMILY = process.platform === "win32" ? "Malgun Gothic" : "Noto Sans CJK KR";
const SVG_FONT_FAMILY = process.platform === "win32"
  ? "Malgun Gothic, Segoe UI Emoji, sans-serif"
  : "Noto Sans CJK KR, Noto Color Emoji, sans-serif";
const CALENDAR_FONT_FILES = [
  process.env.ASSEMBOT_FONT_PATH,
  process.env.ASSEMBOT_BOLD_FONT_PATH,
  process.env.ASSEMBOT_EMOJI_FONT_PATH,
  process.platform === "win32" ? "C:/Windows/Fonts/malgun.ttf" : null,
  process.platform === "win32" ? "C:/Windows/Fonts/malgunbd.ttf" : null,
  "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
  "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
  "/usr/share/fonts/truetype/noto/NotoSansKR-Regular.ttf",
  "/usr/share/fonts/truetype/noto/NotoSansKR-Bold.ttf",
  process.platform === "win32" ? "C:/Windows/Fonts/seguiemj.ttf" : null,
  "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf",
].filter(Boolean).filter((file) => fs.existsSync(file));
const TWEMOJI_DIRECTORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../node_modules/@twemoji/svg");
const EMOJI_CACHE = new Map();
const WEEKDAY_LABELS = ["일", "월", "화", "수", "목", "금", "토"];
const CLOSED_EVENT_TEXT_COLOR = "#9aa8b9";
const EVENT_COLORS = [
  { chip: "#1b4276", participant: "#2f5a9e", vacant: "#102a4a", accent: "#5ea1ff" },
  { chip: "#4e2b72", participant: "#7546a8", vacant: "#2c1944", accent: "#ba6cff" },
  { chip: "#356717", participant: "#43791e", vacant: "#203e12", accent: "#92dd2d" },
  { chip: "#8a5c08", participant: "#926408", vacant: "#533b08", accent: "#ffb000" },
  { chip: "#155d67", participant: "#237c89", vacant: "#0d3b43", accent: "#42d5df" },
  { chip: "#7c2f4d", participant: "#a34260", vacant: "#4c2031", accent: "#ff6f91" },
];

export function buildCalendarRange(now = Date.now(), timeZone = CALENDAR_TIME_ZONE) {
  return buildResolvedCalendarRange(now, timeZone);
}

export function buildCalendarModel(posts = [], now = Date.now(), timeZoneOrOptions = CALENDAR_TIME_ZONE) {
  const { timeZone, rangeOptions } = normalizeCalendarOptions(timeZoneOrOptions);
  const range = resolveCalendarRange({ now, timeZone, ...rangeOptions });
  const nowTimestamp = toTimestamp(now);
  const eventsByDate = new Map(range.days.map((day) => [day.dateKey, []]));
  const unscheduledPosts = [];

  for (const post of posts) {
    if (post?.status === "deleted") continue;
    if (post?.confirmedStartAt == null || post.confirmedStartAt === "") {
      if (isCalendarPostActive(post, nowTimestamp)) {
        unscheduledPosts.push({
          id: post.id,
          topic: normalizeCalendarText(post.topic, "모집"),
          eventTime: normalizeCalendarText(post.eventTime, "일시 미정"),
          active: true,
          status: "active",
          icon: "🤘",
          createdAt: Number.isFinite(Number(post.createdAt)) ? Number(post.createdAt) : null,
        });
      }
      continue;
    }
    const startAt = Number(post?.confirmedStartAt);
    if (!Number.isFinite(startAt)) continue;

    const dateKey = getLocalDateKey(startAt, timeZone);
    const events = eventsByDate.get(dateKey);
    if (!events) continue;

    const active = isCalendarPostActive(post, nowTimestamp);
    events.push({
      id: post.id,
      startAt,
      endAt: post.confirmedEndAt == null || post.confirmedEndAt === ""
        ? null
        : Number.isFinite(Number(post.confirmedEndAt)) ? Number(post.confirmedEndAt) : null,
      time: formatLocalTime(startAt, timeZone),
      topic: normalizeCalendarText(post.topic, "모집"),
      capacity: normalizeCalendarCapacity(post.capacity),
      participantCount: normalizeCalendarParticipantCount(post),
      active,
      status: active ? "active" : "closed",
      icon: active ? "🤘" : "✔",
    });
  }

  for (const events of eventsByDate.values()) {
    events.sort((left, right) => Number(right.active) - Number(left.active)
      || left.startAt - right.startAt
      || String(left.topic).localeCompare(String(right.topic)));
  }

  unscheduledPosts.sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0)
    || Number(right.id) - Number(left.id)
    || String(left.topic).localeCompare(String(right.topic)));

  return {
    ...range,
    unscheduledPosts,
    days: range.days.map((day) => ({ ...day, events: eventsByDate.get(day.dateKey) })),
    gridDays: range.gridDays.map((day) => ({
      ...day,
      events: eventsByDate.get(day.dateKey) || [],
    })),
  };
}

export function buildCalendarSvg(posts = [], now = Date.now(), options = {}) {
  const timeZone = options.timeZone || CALENDAR_TIME_ZONE;
  const model = buildCalendarModel(posts, now, { timeZone, range: options.range });
  const titleText = normalizeCalendarText(options.title, "Assembot Calendar");
  const title = escapeXml(titleText);
  const rangeLabel = escapeXml(formatRangeLabel(model.startKey, model.endKey));
  const rowCount = Math.ceil(model.gridDays.length / 7);
  const gridBottom = GRID_Y + HEADER_HEIGHT + rowCount * CELL_HEIGHT;
  const hasUnscheduledPosts = model.unscheduledPosts.length > 0;
  const unscheduledRows = hasUnscheduledPosts
    ? planUnscheduledRows(model.unscheduledPosts, UNSCHEDULED_ITEMS_END - UNSCHEDULED_ITEMS_X)
    : [];
  const unscheduledContentHeight = unscheduledRows.length * UNSCHEDULED_CHIP_HEIGHT
    + Math.max(0, unscheduledRows.length - 1) * UNSCHEDULED_CHIP_GAP;
  const calendarHeight = gridBottom
    + CALENDAR_BOTTOM_MARGIN
    + (hasUnscheduledPosts
      ? UNSCHEDULED_SECTION_TOP + unscheduledContentHeight + UNSCHEDULED_SECTION_BOTTOM_MARGIN
      : 0);
  const frameHeight = gridBottom - FRAME_Y;
  const identity = options.userId
    ? ` data-user-id="${escapeXml(options.userId)}"`
    : options.serverId ? ` data-server-id="${escapeXml(options.serverId)}"` : "";
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CALENDAR_WIDTH}" height="${calendarHeight}" viewBox="0 0 ${CALENDAR_WIDTH} ${calendarHeight}" role="img" aria-label="${title} ${rangeLabel}"${identity}>`,
    "<defs>",
    `  <clipPath id="calendar-frame-clip"><rect x="${FRAME_X}" y="${FRAME_Y}" width="${FRAME_WIDTH}" height="${frameHeight}" rx="14"/></clipPath>`,
    "</defs>",
    `<rect width="${CALENDAR_WIDTH}" height="${calendarHeight}" fill="#091421"/>`,
    renderCalendarInlineText(titleText, 36, 55, 31, 800, "#f3f6fb", "title"),
    `<text data-field="range" x="1500" y="55" text-anchor="end" fill="#f3f6fb" font-family="${SVG_FONT_FAMILY}" font-size="24" font-weight="700">${rangeLabel}</text>`,
    `<rect x="${FRAME_X}" y="${FRAME_Y}" width="${FRAME_WIDTH}" height="${frameHeight}" rx="14" fill="#0b1a29" stroke="#415269" stroke-width="2"/>`,
    `<g clip-path="url(#calendar-frame-clip)">`,
    `<rect x="${GRID_X}" y="${GRID_Y}" width="${GRID_WIDTH}" height="${HEADER_HEIGHT}" fill="#1a2b43"/>`,
  ];

  for (let weekday = 0; weekday < WEEKDAY_LABELS.length; weekday += 1) {
    const x = GRID_X + weekday * CELL_WIDTH + CELL_WIDTH / 2;
    const color = weekday === 0 ? "#ff6868" : weekday === 6 ? "#72aefe" : "#f3f6fb";
    parts.push(`<text data-field="weekday" data-weekday="${weekday}" x="${formatNumber(x)}" y="${GRID_Y + 44}" text-anchor="middle" fill="${color}" font-family="${SVG_FONT_FAMILY}" font-size="30" font-weight="800">${WEEKDAY_LABELS[weekday]}</text>`);
  }

  for (let index = 0; index < model.gridDays.length; index += 1) {
    const day = model.gridDays[index];
    const x = GRID_X + (index % 7) * CELL_WIDTH;
    const y = GRID_Y + HEADER_HEIGHT + Math.floor(index / 7) * CELL_HEIGHT;
    const weekend = day.weekday === 0 || day.weekday === 6;
    const background = day.isToday ? "#101f31" : weekend ? "#0d1b2a" : "#0b1927";
    const dateColor = day.weekday === 0 ? "#ff6868" : day.weekday === 6 ? "#72aefe" : "#e7edf6";
    const clipId = `calendar-day-clip-${day.dateKey}`;
    const visibleEvents = getVisibleEvents(day.events);

    parts.push(`<g id="calendar-day-${day.dateKey}" data-field="day" data-date="${day.dateKey}">`);
    parts.push(`<rect x="${formatNumber(x)}" y="${formatNumber(y)}" width="${formatNumber(CELL_WIDTH)}" height="${formatNumber(CELL_HEIGHT)}" fill="${background}"/>`);
    parts.push(`<clipPath id="${clipId}"><rect x="${formatNumber(x + 1)}" y="${formatNumber(y + 1)}" width="${formatNumber(CELL_WIDTH - 2)}" height="${formatNumber(CELL_HEIGHT - 2)}"/></clipPath>`);
    parts.push(`<text data-field="date" x="${formatNumber(x + 17)}" y="${formatNumber(y + 42)}" fill="${dateColor}" font-family="${SVG_FONT_FAMILY}" font-size="24" font-weight="600">${day.month}/${day.day}</text>`);
    if (day.events.length > 0) {
      parts.push(`<text data-field="event-count" data-count="${day.events.length}" x="${formatNumber(x + CELL_WIDTH - 17)}" y="${formatNumber(y + 42)}" text-anchor="end" fill="#9aafc5" font-family="${SVG_FONT_FAMILY}" font-size="18" font-weight="700">${day.events.length}개</text>`);
    }
    parts.push(`<g data-field="events" clip-path="url(#${clipId})">`);
    for (const [eventIndex, event] of visibleEvents.entries()) {
      const eventY = y + EVENT_TOP + eventIndex * (EVENT_CHIP_HEIGHT + EVENT_CHIP_GAP);
      const palette = EVENT_COLORS[colorIndex(event.id)];
      const accent = event.active ? palette.accent : CLOSED_EVENT_TEXT_COLOR;
      const label = `${event.time} ${event.topic}`;
      const variant = event.active ? "chip" : "plain";
      parts.push(`<g data-field="event" data-variant="${variant}" data-post-id="${escapeXml(event.id ?? "")}" data-status="${event.status}" data-icon="${escapeXml(event.icon)}" data-capacity="${event.capacity}" data-participant-count="${event.participantCount}">`);
      if (event.active) {
        parts.push(renderCalendarEventBar({
          x: x + 15,
          y: eventY,
          width: CELL_WIDTH - 30,
          height: EVENT_CHIP_HEIGHT,
          capacity: event.capacity,
          participantCount: event.participantCount,
          participantFill: palette.participant,
          vacantFill: palette.vacant,
          id: `${event.id ?? "event"}-${day.dateKey}-${eventIndex}`,
        }));
        parts.push(renderCalendarStatusIcon(event.icon, x + 31, eventY + 24, 18, accent));
        parts.push(renderCalendarInlineText(truncateCalendarText(label, 18), x + 53, eventY + 24, 16, 600, "#f4f7fb", "event-label"));
      } else {
        parts.push(renderCalendarStatusIcon(event.icon, x + 15, eventY + 24, 18, CLOSED_EVENT_TEXT_COLOR));
        parts.push(renderCalendarInlineText(truncateCalendarText(label, 18), x + 43, eventY + 24, 16, 600, CLOSED_EVENT_TEXT_COLOR, "event-label"));
      }
      parts.push("</g>");
    }
    parts.push("</g>");
    if (day.isToday) {
      parts.push(`<rect data-field="today" x="${formatNumber(x + 1)}" y="${formatNumber(y + 1)}" width="${formatNumber(CELL_WIDTH - 2)}" height="${formatNumber(CELL_HEIGHT - 2)}" fill="none" stroke="#ff625e" stroke-width="2"/>`);
    }
    parts.push("</g>");
  }

  for (let column = 0; column <= 7; column += 1) {
    const x = GRID_X + column * CELL_WIDTH;
    parts.push(`<line x1="${formatNumber(x)}" y1="${GRID_Y}" x2="${formatNumber(x)}" y2="${formatNumber(gridBottom)}" stroke="#2b3c50" stroke-width="1"/>`);
  }
  for (let row = 0; row <= rowCount; row += 1) {
    const y = GRID_Y + HEADER_HEIGHT + row * CELL_HEIGHT;
    parts.push(`<line x1="${GRID_X}" y1="${formatNumber(y)}" x2="${formatNumber(GRID_X + GRID_WIDTH)}" y2="${formatNumber(y)}" stroke="#2b3c50" stroke-width="1"/>`);
  }
  parts.push("</g>");
  if (hasUnscheduledPosts) {
    parts.push(renderUnscheduledSection(model.unscheduledPosts, unscheduledRows, gridBottom + UNSCHEDULED_SECTION_TOP));
  }
  parts.push("</svg>");
  return parts.join("");
}

function renderUnscheduledSection(posts, rows, y) {
  const parts = [
    `<g data-field="unscheduled-section" data-count="${posts.length}" data-row-count="${rows.length}" aria-label="일정 미정 모집">`,
  ];

  for (const [rowIndex, row] of rows.entries()) {
    const rowY = y + rowIndex * (UNSCHEDULED_CHIP_HEIGHT + UNSCHEDULED_CHIP_GAP);
    let x = UNSCHEDULED_ITEMS_X;
    if (rowIndex === 0) {
      parts.push(renderCalendarInlineText("일정 미정", UNSCHEDULED_LABEL_X, rowY + 24, 22, 800, "#9aafc5", "unscheduled-label"));
    }

    for (const item of row) {
      const palette = EVENT_COLORS[colorIndex(item.id)];
      parts.push(`<g data-field="unscheduled-event" data-post-id="${escapeXml(item.id ?? "")}" data-status="active" data-icon="🤘">`);
      parts.push(`<rect data-field="unscheduled-chip" x="${formatNumber(x)}" y="${formatNumber(rowY)}" width="${formatNumber(item.width)}" height="${UNSCHEDULED_CHIP_HEIGHT}" rx="6" fill="${palette.chip}"/>`);
      parts.push(`<rect data-field="unscheduled-bar" x="${formatNumber(x)}" y="${formatNumber(rowY)}" width="7" height="${UNSCHEDULED_CHIP_HEIGHT}" rx="3" fill="${palette.accent}"/>`);
      parts.push(renderCalendarStatusIcon("🤘", x + 23, rowY + 30, 18, palette.accent));
      parts.push(renderCalendarInlineText(item.topic, x + 45, rowY + 22, 15, 700, "#f4f7fb", "unscheduled-topic"));
      parts.push(renderCalendarInlineText(item.eventTime, x + 45, rowY + 45, 13, 500, "#d7e2ef", "unscheduled-event-time"));
      parts.push("</g>");
      x += item.width + UNSCHEDULED_CHIP_GAP;
    }
  }

  parts.push("</g>");
  return parts.join("");
}

function planUnscheduledRows(posts, maxWidth) {
  const items = posts.map((post) => {
    const topic = truncateCalendarText(normalizeCalendarText(post.topic, "모집"), UNSCHEDULED_TOPIC_TEXT_LIMIT);
    const eventTime = truncateCalendarText(normalizeCalendarText(post.eventTime, "일시 미정"), UNSCHEDULED_EVENT_TIME_TEXT_LIMIT);
    const textWidth = Math.max(
      estimateCalendarTextWidth(topic, 15),
      estimateCalendarTextWidth(eventTime, 13),
    );
    return {
      id: post.id,
      topic,
      eventTime,
      width: Math.min(
        UNSCHEDULED_CHIP_MAX_WIDTH,
        Math.max(UNSCHEDULED_CHIP_MIN_WIDTH, 14 + 18 + 8 + textWidth + 14),
      ),
    };
  });

  const rows = [];
  let row = [];
  let rowWidth = 0;
  for (const item of items) {
    const fittedItem = item.width <= maxWidth ? item : { ...item, width: maxWidth };
    const nextWidth = fittedItem.width + (row.length ? UNSCHEDULED_CHIP_GAP : 0);
    if (row.length && rowWidth + nextWidth > maxWidth) {
      rows.push(row);
      row = [];
      rowWidth = 0;
    }
    row.push(fittedItem);
    rowWidth += fittedItem.width + (row.length > 1 ? UNSCHEDULED_CHIP_GAP : 0);
  }

  if (row.length) rows.push(row);
  return rows;
}

function normalizeCalendarOptions(timeZoneOrOptions) {
  if (typeof timeZoneOrOptions === "string") {
    return { timeZone: timeZoneOrOptions, rangeOptions: {} };
  }

  const range = timeZoneOrOptions?.range || {};
  return {
    timeZone: timeZoneOrOptions?.timeZone || CALENDAR_TIME_ZONE,
    rangeOptions: {
      from: range.from || range.startKey || null,
      to: range.to || range.endKey || null,
    },
  };
}

export function renderCalendarPng(svg, scale = CALENDAR_PNG_SCALE) {
  if (typeof svg !== "string" || !svg.trim()) throw new Error("Calendar SVG is required");
  if (!Number.isFinite(scale) || scale <= 0) throw new Error("Invalid calendar PNG scale");
  const renderer = new Resvg(svg, {
    font: {
      fontFiles: CALENDAR_FONT_FILES,
      loadSystemFonts: true,
      defaultFontFamily: DEFAULT_FONT_FAMILY,
    },
    fitTo: { mode: "zoom", value: scale },
  });
  return Buffer.from(renderer.render().asPng());
}

export function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function escapeIcsText(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

function renderCalendarStatusIcon(value, x, baseline, fontSize, fill) {
  const emoji = value === "✔" ? null : getEmojiSvg(value);
  if (!emoji) {
    return `<text data-field="event-status-icon" x="${formatNumber(x)}" y="${formatNumber(baseline)}" fill="${fill}" font-family="${SVG_FONT_FAMILY}" font-size="${fontSize}" font-weight="800">${escapeXml(value)}</text>`;
  }

  const size = fontSize;
  return `<svg data-field="event-status-icon" x="${formatNumber(x)}" y="${formatNumber(baseline - size * 0.86)}" width="${size}" height="${size}" viewBox="0 0 36 36">${emoji}</svg>`;
}

function renderCalendarEventBar({ x, y, width, height, capacity, participantCount, participantFill, vacantFill, id }) {
  const segmentCount = normalizeCalendarCapacity(capacity);
  const visibleParticipantCount = Math.min(
    segmentCount,
    normalizeCalendarParticipantCount({ participantCount }),
  );
  const segmentWidth = width / segmentCount;
  const separatorWidth = segmentCount > 1
    ? Math.min(EVENT_SEGMENT_SEPARATOR_WIDTH, segmentWidth * 0.08)
    : 0;
  const clipId = safeSvgId(`calendar-event-bar-clip-${id}`);
  const parts = [
    `<defs><clipPath id="${clipId}"><rect x="${formatNumber(x)}" y="${formatNumber(y)}" width="${formatNumber(width)}" height="${formatNumber(height)}" rx="6"/></clipPath></defs>`,
    `<g data-field="event-bar" data-status="active" data-capacity="${segmentCount}" data-participant-count="${normalizeCalendarParticipantCount({ participantCount })}" data-filled-count="${visibleParticipantCount}" clip-path="url(#${clipId})">`,
    `<rect data-field="event-bar-track" x="${formatNumber(x)}" y="${formatNumber(y)}" width="${formatNumber(width)}" height="${formatNumber(height)}" fill="${vacantFill}"/>`,
  ];

  for (let index = 0; index < segmentCount; index += 1) {
    const segmentX = x + index * segmentWidth;
    parts.push(`<rect data-field="event-bar-segment" data-index="${index}" data-occupied="${index < visibleParticipantCount}" x="${formatNumber(segmentX)}" y="${formatNumber(y)}" width="${formatNumber(segmentWidth)}" height="${formatNumber(height)}" fill="${index < visibleParticipantCount ? participantFill : vacantFill}"/>`);
  }

  for (let index = 1; index < segmentCount; index += 1) {
    const separatorX = x + index * segmentWidth - separatorWidth / 2;
    parts.push(`<rect data-field="event-bar-separator" data-index="${index}" x="${formatNumber(separatorX)}" y="${formatNumber(y)}" width="${formatNumber(separatorWidth)}" height="${formatNumber(height)}" fill="#091421"/>`);
  }

  parts.push("</g>");
  return parts.join("");
}

function renderCalendarInlineText(value, x, baseline, fontSize, fontWeight, fill, dataField) {
  const graphemes = splitGraphemes(value);
  if (!graphemes.some((grapheme) => getEmojiSvg(grapheme))) {
    return `<text data-field="${dataField}" x="${formatNumber(x)}" y="${formatNumber(baseline)}" fill="${fill}" font-family="${SVG_FONT_FAMILY}" font-size="${fontSize}" font-weight="${fontWeight}">${escapeXml(value)}</text>`;
  }

  const parts = [];
  let cursor = x;
  let textRun = "";
  const flushText = () => {
    if (!textRun) return;
    parts.push(`<text x="${formatNumber(cursor)}" y="${formatNumber(baseline)}" fill="${fill}" font-family="${SVG_FONT_FAMILY}" font-size="${fontSize}" font-weight="${fontWeight}">${escapeXml(textRun)}</text>`);
    cursor += estimateCalendarTextWidth(textRun, fontSize);
    textRun = "";
  };

  for (const grapheme of graphemes) {
    const emoji = getEmojiSvg(grapheme);
    if (!emoji) {
      textRun += grapheme;
      continue;
    }
    flushText();
    const size = fontSize;
    parts.push(`<svg x="${formatNumber(cursor)}" y="${formatNumber(baseline - size * 0.86)}" width="${size}" height="${size}" viewBox="0 0 36 36">${emoji}</svg>`);
    cursor += size;
  }
  flushText();
  return `<g data-field="${dataField}">${parts.join("")}</g>`;
}

function estimateCalendarTextWidth(value, fontSize) {
  let width = 0;
  for (const character of String(value)) {
    if (/\s/u.test(character)) {
      width += fontSize * 0.35;
    } else if (/[\p{Script=Hangul}\p{Script=Han}]/u.test(character)) {
      width += fontSize;
    } else {
      width += fontSize * 0.56;
    }
  }
  return width;
}

function getEmojiSvg(grapheme) {
  if (EMOJI_CACHE.has(grapheme)) return EMOJI_CACHE.get(grapheme);
  const originalCode = [...grapheme].map((character) => character.codePointAt(0).toString(16)).join("-");
  const normalizedCode = [...grapheme]
    .map((character) => character.codePointAt(0))
    .filter((codePoint) => codePoint !== 0xfe0f)
    .map((codePoint) => codePoint.toString(16))
    .join("-");
  for (const code of new Set([normalizedCode, originalCode])) {
    const file = path.join(TWEMOJI_DIRECTORY, `${code}.svg`);
    if (!fs.existsSync(file)) continue;
    const source = fs.readFileSync(file, "utf8");
    const innerSvg = source.replace(/^\s*<svg\b[^>]*>/i, "").replace(/<\/svg>\s*$/i, "");
    EMOJI_CACHE.set(grapheme, innerSvg);
    return innerSvg;
  }
  EMOJI_CACHE.set(grapheme, null);
  return null;
}

export function buildIcsCalendar(posts = [], options = {}) {
  const isUserCalendar = options.userId != null;
  const ownerId = String(options.userId ?? options.serverId ?? options.guildId ?? "");
  const ownerType = isUserCalendar ? "user" : "server";
  const ownerProperty = isUserCalendar ? "X-ASSEMBOT-USER-ID" : "X-ASSEMBOT-SERVER-ID";
  const now = options.now ?? Date.now();
  const timeZone = options.timeZone || CALENDAR_TIME_ZONE;
  const calendarName = normalizeCalendarText(options.title, "Assembot Calendar");
  const scheduledPosts = posts
    .filter((post) => post?.status !== "deleted")
    .filter((post) => post?.confirmedStartAt != null && post.confirmedStartAt !== "")
    .filter((post) => Number.isFinite(Number(post?.confirmedStartAt)))
    .sort((left, right) => Number(left.confirmedStartAt) - Number(right.confirmedStartAt) || Number(left.id) - Number(right.id));

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Assembot//Calendar//KO",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    `X-WR-TIMEZONE:${timeZone}`,
    "BEGIN:VTIMEZONE",
    `TZID:${timeZone}`,
    `X-LIC-LOCATION:${timeZone}`,
    "BEGIN:STANDARD",
    "TZOFFSETFROM:+0900",
    "TZOFFSETTO:+0900",
    "TZNAME:KST",
    "DTSTART:19700101T000000",
    "END:STANDARD",
    "END:VTIMEZONE",
  ];

  for (const post of scheduledPosts) {
    const startAt = Number(post.confirmedStartAt);
    const endAt = Number(post.confirmedEndAt);
    lines.push(
      "BEGIN:VEVENT",
      `UID:assembot-${ownerType}-${ownerId}-${post.id}@calendar`,
      `DTSTAMP:${formatIcsUtcTimestamp(now)}`,
      `DTSTART;TZID=${timeZone}:${formatIcsLocalTimestamp(startAt, timeZone)}`,
    );
    if (Number.isFinite(endAt) && endAt > startAt) {
      lines.push(`DTEND;TZID=${timeZone}:${formatIcsLocalTimestamp(endAt, timeZone)}`);
    }
    lines.push(
      `SUMMARY:${escapeIcsText(post.topic || "모집")}`,
      `DESCRIPTION:${escapeIcsText(post.eventTime || "")}`,
      `${ownerProperty}:${ownerId}`,
      `X-ASSEMBOT-POST-ID:${post.id}`,
      `X-ASSEMBOT-STATUS:${escapeIcsText(post.status || "active")}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.flatMap(foldIcsLine).join("\r\n") + "\r\n";
}

export function formatIcsLocalTimestamp(timestamp, timeZone = CALENDAR_TIME_ZONE) {
  const parts = getDateTimeParts(timestamp, timeZone);
  return `${parts.year}${parts.month}${parts.day}T${parts.hour}${parts.minute}${parts.second}`;
}

export function formatIcsUtcTimestamp(timestamp) {
  const date = toValidDate(timestamp);
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    "T",
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
    "Z",
  ].join("");
}

export function formatLocalTime(timestamp, timeZone = CALENDAR_TIME_ZONE) {
  const parts = getDateTimeParts(timestamp, timeZone);
  return `${parts.hour}:${parts.minute}`;
}

export function getLocalDateKey(timestamp, timeZone = CALENDAR_TIME_ZONE) {
  const parts = getDateTimeParts(timestamp, timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function isCalendarPostActive(post, now = Date.now()) {
  if (post?.status != null && post.status !== "active") return false;

  const expiresAt = Number(post.expiresAt);
  return !(post.expiryEnabled && Number.isFinite(expiresAt) && expiresAt <= toTimestamp(now));
}

export function normalizeCalendarText(value, fallback = "") {
  const normalized = String(value ?? fallback)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return normalized || fallback;
}

function normalizeCalendarCapacity(value) {
  const capacity = Number(value);
  return Number.isInteger(capacity) && capacity > 0 ? capacity : 1;
}

function normalizeCalendarParticipantCount(post) {
  const value = post?.participantCount ?? (Array.isArray(post?.participants) ? post.participants.length : 0);
  const count = Number(value);
  return Number.isInteger(count) && count > 0 ? count : 0;
}

export function truncateCalendarText(value, maxGraphemes) {
  const text = normalizeCalendarText(value);
  if (maxGraphemes <= 0) return "";
  const segments = splitGraphemes(text);
  if (segments.length <= maxGraphemes) return text;
  if (maxGraphemes === 1) return "…";
  return `${segments.slice(0, maxGraphemes - 1).join("")}…`;
}

function getVisibleEvents(events) {
  return events.slice(0, MAX_VISIBLE_EVENTS);
}

function toTimestamp(value) {
  return toValidDate(value).getTime();
}

function colorIndex(id) {
  const text = String(id ?? "");
  let hash = 0;
  for (const character of text) hash = (hash * 31 + character.codePointAt(0)) | 0;
  return Math.abs(hash) % EVENT_COLORS.length;
}

function formatRangeLabel(startKey, endKey) {
  const start = dateKeyToDate(startKey);
  const end = dateKeyToDate(endKey);
  const startLabel = `${start.getUTCFullYear()}. ${start.getUTCMonth() + 1}. ${start.getUTCDate()}.`;
  const endLabel = start.getUTCFullYear() === end.getUTCFullYear()
    ? `${end.getUTCMonth() + 1}. ${end.getUTCDate()}.`
    : `${end.getUTCFullYear()}. ${end.getUTCMonth() + 1}. ${end.getUTCDate()}.`;
  return `${startLabel} — ${endLabel}`;
}

function getDateTimeParts(timestamp, timeZone) {
  const date = toValidDate(timestamp);
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const values = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  };
}

function shiftDateKey(dateKey, days) {
  const date = dateKeyToDate(dateKey);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateKeyToDate(dateKey) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (!Number.isFinite(date.getTime())) throw new Error(`Invalid date key: ${dateKey}`);
  return date;
}

function toValidDate(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Invalid date");
  return date;
}

function splitGraphemes(value) {
  if (typeof Intl.Segmenter === "function") {
    return [...new Intl.Segmenter("ko", { granularity: "grapheme" }).segment(value)].map((item) => item.segment);
  }
  return Array.from(value);
}

function foldIcsLine(line) {
  const result = [];
  let current = "";
  let byteLength = 0;
  for (const character of String(line)) {
    const characterLength = Buffer.byteLength(character, "utf8");
    const limit = current ? 74 : 75;
    if (current && byteLength + characterLength > limit) {
      result.push(current);
      current = ` ${character}`;
      byteLength = 1 + characterLength;
      continue;
    }
    current += character;
    byteLength += characterLength;
  }
  result.push(current);
  return result;
}

function formatNumber(value) {
  return Number(value.toFixed(2)).toString();
}

function safeSvgId(value) {
  return String(value ?? "")
    .replace(/[^A-Za-z0-9_.:-]/g, "-")
    .replace(/^-+/, "svg-") || "svg-id";
}

function pad(value) {
  return String(value).padStart(2, "0");
}
