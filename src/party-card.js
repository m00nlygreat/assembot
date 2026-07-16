import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { Resvg } from "@resvg/resvg-js";

export const CARD_WIDTH = 1200;
export const CARD_RENDERER_VERSION = 24;
export const MAX_PARTICIPANT_LOOKUPS = 28;

const FONT_FAMILY = "Assembot";
const SVG_FONT_FAMILY = process.platform === "win32" ? "Malgun Gothic" : "Noto Sans CJK KR";
const DESCRIPTION_FONT_SIZE = 43;
const DESCRIPTION_LINE_HEIGHT = 54;
const TOPIC_EVENT_BASELINE_GAP = 99;
const EVENT_FONT_SIZE = 51;
const EVENT_LINE_HEIGHT = 64;
const EVENT_DESCRIPTION_GAP = 62;
const EVENT_PARTICIPANT_GAP = 56;
const EVENT_TEXT_X = 72;
const EVENT_TEXT_RIGHT_PADDING = 81;
const EVENT_TEXT_BASELINE = 50;
const EVENT_ICON_WIDTH = 42;
const EVENT_ICON_HEIGHT = 40;
const EVENT_ICON_X = 2;
const EVENT_ICON_Y = 15;
const TOPIC_FONT_SIZE = 64;
const TOPIC_LINE_HEIGHT = 76;
const TOPIC_STATUS_ICON_FONT_SIZE = 68;
const TOPIC_TEXT_X = 80;
const TOPIC_COUNT_FONT_SIZE = 60;
const TOPIC_COUNT_GAP = 24;
const TOPIC_COUNT_BASELINE_OFFSET = 2;
const TOPIC_TEXT_VISUAL_CENTER_FACTOR = 0.36;
const TOPIC_ICON_VISUAL_CENTER_FACTOR = 0.34;
const DESCRIPTION_PARTICIPANT_GAP = 56;
const PARTICIPANT_AVATAR_INITIAL_FONT_SIZE = DESCRIPTION_FONT_SIZE * 0.75;
const CHIP_FONT_SIZE = 48;
const CHIP_HEIGHT = 82;
const CHIP_ROW_GAP = 20;
const CHIP_GAP = 16;
const CHIP_MIN_WIDTH = 156;
const CHIP_MAX_WIDTH = 478;
const CHIP_AVATAR_SIZE = 56;
const CHIP_LEFT_PADDING = 20;
const CHIP_NAME_GAP = 19;
const CHIP_RIGHT_PADDING = 29;
const CHIP_OVERFLOW_PADDING = 56;
const CHIP_OVERFLOW_MIN_WIDTH = 116;
const PARTICIPANT_HEADER_HEIGHT = 0;
const PARTICIPANT_ROW_START_Y = 0;
const CARD_BOTTOM_PADDING = 80;
const fontFiles = registerFonts();
const measureCanvas = createCanvas(10, 10);
const measureContext = measureCanvas.getContext("2d");
const twemojiDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../node_modules/@twemoji/svg");
const emojiCache = new Map();

export function createPartyDisplayModel(post, totalParticipantCount, now = Date.now()) {
  const closed = post.status !== "active" || (post.expiryEnabled && post.expiresAt <= now);
  return {
    id: post.id,
    topic: normalizeText(post.topic),
    description: post.description ? normalizeText(post.description) : null,
    eventTime: normalizeText(post.eventTime),
    capacity: post.capacity,
    participantCount: totalParticipantCount,
    expiryEnabled: Boolean(post.expiryEnabled),
    expiresAt: post.expiresAt,
    closed,
    statusLabel: closed ? "모집 종료" : "모집 중",
  };
}

export function planParticipantChips(participants, totalCount, infoWidth) {
  const availableWidth = infoWidth;
  const candidates = participants.slice(0, MAX_PARTICIPANT_LOOKUPS).map((participant) => {
    const displayName = normalizeText(participant.displayName || participant.userId || "참가자");
    const availableNameWidth = CHIP_MAX_WIDTH
      - CHIP_LEFT_PADDING - CHIP_AVATAR_SIZE - CHIP_NAME_GAP - CHIP_RIGHT_PADDING;
    const fittedName = ellipsize(displayName, availableNameWidth, CHIP_FONT_SIZE, 650);
    const nameWidth = measureText(fittedName, CHIP_FONT_SIZE, 650);
    return {
      ...participant,
      displayName,
      fittedName,
      width: Math.max(
        CHIP_MIN_WIDTH,
        Math.min(
          CHIP_MAX_WIDTH,
          CHIP_LEFT_PADDING + CHIP_AVATAR_SIZE + CHIP_NAME_GAP + nameWidth + CHIP_RIGHT_PADDING,
        ),
      ),
    };
  });

  let shown = fitRows(candidates, availableWidth, null);
  if (shown.length < totalCount) {
    while (true) {
      const omitted = totalCount - shown.length;
      const overflowWidth = Math.max(
        CHIP_OVERFLOW_MIN_WIDTH,
        measureText(`+${omitted}`, CHIP_FONT_SIZE, 750) + CHIP_OVERFLOW_PADDING,
      );
      const withReservedOverflow = fitRows(candidates, availableWidth, overflowWidth);
      if (withReservedOverflow.length === shown.length) break;
      shown = withReservedOverflow;
    }
  }

  const omittedCount = Math.max(0, totalCount - shown.length);
  const rows = [[], []];
  let row = 0;
  let x = 0;
  for (const participant of shown) {
    if (x > 0 && x + participant.width > availableWidth) {
      row += 1;
      x = 0;
    }
    if (row > 1) break;
    rows[row].push({ ...participant, x });
    x += participant.width + CHIP_GAP;
  }

  let overflow = null;
  if (omittedCount > 0) {
    const label = `+${omittedCount}`;
    const width = Math.max(
      CHIP_OVERFLOW_MIN_WIDTH,
      measureText(label, CHIP_FONT_SIZE, 750) + CHIP_OVERFLOW_PADDING,
    );
    const lastRow = rows[1];
    const last = lastRow.at(-1);
    overflow = {
      label,
      width,
      x: last ? last.x + last.width + CHIP_GAP : 0,
    };
  }

  return { rows, omittedCount, overflow };
}

function fitRows(candidates, availableWidth, reservedOverflowWidth) {
  const shown = [];
  let row = 0;
  let x = 0;
  for (const participant of candidates) {
    const reserve = row === 1 && reservedOverflowWidth
      ? reservedOverflowWidth + (x > 0 ? CHIP_GAP : 0)
      : 0;
    if (x > 0 && x + participant.width + reserve > availableWidth) {
      row += 1;
      x = 0;
    }
    if (row > 1) break;
    const rowReserve = row === 1 && reservedOverflowWidth ? reservedOverflowWidth + CHIP_GAP : 0;
    if (participant.width + rowReserve > availableWidth) break;
    shown.push(participant);
    x += participant.width + CHIP_GAP;
  }
  if (!reservedOverflowWidth) return shown;

  while (shown.length > 0) {
    const layout = layoutWidths(shown, availableWidth);
    const secondWidth = layout[1];
    if (secondWidth + (secondWidth ? CHIP_GAP : 0) + reservedOverflowWidth <= availableWidth) break;
    shown.pop();
  }
  return shown;
}

function layoutWidths(participants, availableWidth) {
  const rows = [0, 0];
  let row = 0;
  for (const participant of participants) {
    const next = rows[row] ? rows[row] + CHIP_GAP + participant.width : participant.width;
    if (next > availableWidth && row === 0) row = 1;
    rows[row] = rows[row] ? rows[row] + CHIP_GAP + participant.width : participant.width;
  }
  return rows;
}

export async function renderPartyCard({ model, participants, coverImage = null, now = Date.now() }) {
  const infoX = coverImage ? 30 : 48;
  const infoWidth = coverImage ? 622 : 1104;
  const plan = planParticipantChips(participants, model.participantCount, infoWidth);
  const svg = buildPartyCardSvg({ model, participants, plan, coverImage, now, infoX, infoWidth });
  const renderer = new Resvg(svg, {
    font: {
      fontFiles,
      loadSystemFonts: true,
      defaultFontFamily: SVG_FONT_FAMILY,
    },
    fitTo: { mode: "original" },
  });
  return { svg, png: Buffer.from(renderer.render().asPng()), plan };
}

export function buildPartyCardSvg({ model, participants, plan, coverImage, now, infoX, infoWidth }) {
  const byId = new Map(participants.map((participant) => [participant.userId, participant]));
  const descriptionLines = model.description
    ? wrapText(model.description, infoWidth - 64, DESCRIPTION_FONT_SIZE, 3, 750)
    : [];
  const participantCountLabel = `${model.participantCount}/${model.capacity}`;
  const participantCountWidth = measureText(participantCountLabel, TOPIC_COUNT_FONT_SIZE, 900);
  const topicTextWidth = Math.max(
    160,
    infoWidth - TOPIC_TEXT_X - participantCountWidth - TOPIC_COUNT_GAP,
  );
  const topicLines = wrapText(model.topic, topicTextWidth, TOPIC_FONT_SIZE, 2, 900);
  const topicY = 96;
  const eventLines = wrapText(
    model.eventTime,
    infoWidth - EVENT_TEXT_X - EVENT_TEXT_RIGHT_PADDING,
    EVENT_FONT_SIZE,
    2,
    800,
  );
  const eventHeight = eventLines.length > 1 ? 136 : 72;
  const eventY = topicY
    + Math.max(0, topicLines.length - 1) * TOPIC_LINE_HEIGHT
    + TOPIC_EVENT_BASELINE_GAP
    - EVENT_TEXT_BASELINE;
  const descriptionY = eventY + eventHeight + EVENT_DESCRIPTION_GAP;
  const participantsY = descriptionLines.length
    ? descriptionY + Math.max(0, descriptionLines.length - 1) * DESCRIPTION_LINE_HEIGHT + DESCRIPTION_PARTICIPANT_GAP
    : eventY + eventHeight + EVENT_PARTICIPANT_GAP;
  const topicVisualCenterY = topicY - TOPIC_FONT_SIZE * TOPIC_TEXT_VISUAL_CENTER_FACTOR;
  const topicStatusY = topicVisualCenterY
    + TOPIC_STATUS_ICON_FONT_SIZE * 0.94 * TOPIC_ICON_VISUAL_CENTER_FACTOR;
  const participantCountY = topicVisualCenterY
    + TOPIC_COUNT_FONT_SIZE * TOPIC_TEXT_VISUAL_CENTER_FACTOR
    + TOPIC_COUNT_BASELINE_OFFSET;
  const participantRowCount = plan.rows[1].length || plan.overflow
    ? 2
    : plan.rows[0].length
      ? 1
      : 0;
  const participantSectionHeight = participantRowCount
    ? PARTICIPANT_ROW_START_Y
      + participantRowCount * CHIP_HEIGHT
      + (participantRowCount - 1) * CHIP_ROW_GAP
    : PARTICIPANT_HEADER_HEIGHT;
  const cardHeight = participantsY + participantSectionHeight + CARD_BOTTOM_PADDING;
  const closedFilter = model.closed ? ' filter="url(#closed)"' : "";
  const topicStatusIcon = model.closed ? "✔" : "🤘";
  const topicStatusColor = model.closed ? "#cbd5e1" : "#34d399";
  const topicStatusLabel = model.closed ? "모집 종료" : "모집 중";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${cardHeight}" viewBox="0 0 ${CARD_WIDTH} ${cardHeight}" role="img">
  <title>${escapeXml(model.topic)}</title>
  <defs>
    <linearGradient id="card-bg" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1200" y2="${cardHeight}"><stop offset="0" stop-color="#111827"/><stop offset="1" stop-color="#090d14"/></linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#34d399"/><stop offset="1" stop-color="#22d3ee"/></linearGradient>
    <clipPath id="cover-clip"><rect x="682" y="0" width="518" height="${cardHeight}"/></clipPath>
    <filter id="closed"><feColorMatrix type="saturate" values="0.18"/></filter>
    <style>.text{font-family:"${SVG_FONT_FAMILY}","Noto Sans KR","Malgun Gothic","Assembot Emoji","Noto Color Emoji",sans-serif}.muted{fill:#a8b6ca}</style>
  </defs>
  <g${closedFilter}>
    <rect id="card-surface" data-field="cardSurface" x="0" y="0" width="1200" height="${cardHeight}" fill="url(#card-bg)"/>
    ${coverImage ? renderCover(coverImage, cardHeight) : ""}
    <g id="recruitment-info" data-field="recruitmentInfo" transform="translate(${infoX} 0)">
      <g id="topic" data-field="topic">
        <g id="topic-status" data-field="topicStatus" data-status="${model.closed ? "closed" : "active"}" data-icon="${escapeXml(topicStatusIcon)}" aria-label="${topicStatusLabel}">${renderInlineText(topicStatusIcon, 0, topicStatusY, TOPIC_STATUS_ICON_FONT_SIZE, 900, topicStatusColor)}</g>
        ${renderTextLines(topicLines, TOPIC_TEXT_X, topicY, TOPIC_LINE_HEIGHT, TOPIC_FONT_SIZE, 900, "#ffffff", 2.4)}
        <g id="participant-count" data-field="participantCount">${renderSvgText(participantCountLabel, infoWidth, participantCountY, TOPIC_COUNT_FONT_SIZE, 900, "#ffffff", 2.4, "end")}</g>
      </g>
      <g id="event-time" data-field="eventTime" data-variant="containerless" transform="translate(0 ${eventY})">
        <rect x="${EVENT_ICON_X}" y="${EVENT_ICON_Y}" width="${EVENT_ICON_WIDTH}" height="${EVENT_ICON_HEIGHT}" rx="7" fill="none" stroke="#5eead4" stroke-width="4"/><path d="M13 7V22M33 7V22M${EVENT_ICON_X} 32H${EVENT_ICON_X + EVENT_ICON_WIDTH}" fill="none" stroke="#5eead4" stroke-width="4" stroke-linecap="round"/>
        ${renderTextLines(eventLines, EVENT_TEXT_X, EVENT_TEXT_BASELINE, EVENT_LINE_HEIGHT, EVENT_FONT_SIZE, 800, "#ffffff", 1.2)}
      </g>
      ${descriptionLines.length ? `<g id="description" data-field="description">${renderTextLines(descriptionLines, 0, descriptionY, DESCRIPTION_LINE_HEIGHT, DESCRIPTION_FONT_SIZE, 750, "#e2e8f0", 1.2)}</g>` : ""}
      <g id="participants" data-field="participants" data-variant="containerless" transform="translate(0 ${participantsY})">
        ${renderParticipantRows(plan, byId, model.id, PARTICIPANT_ROW_START_Y)}
      </g>
    </g>
  </g>
</svg>`;
}

function renderCover(image, cardHeight) {
  const href = `data:${image.contentType};base64,${image.buffer.toString("base64")}`;
  return `<g id="cover-image-slot" data-field="coverImage" clip-path="url(#cover-clip)"><image x="682" y="0" width="518" height="${cardHeight}" href="${href}" preserveAspectRatio="xMidYMid slice"/><path data-field="coverDivider" data-variant="opaque" d="M726 0H682V${cardHeight}H770Z" fill="url(#card-bg)"/></g>`;
}

function renderParticipantRows(plan, participantById, postId, participantRowStartY) {
  const rowY = [participantRowStartY, participantRowStartY + CHIP_HEIGHT + CHIP_ROW_GAP];
  const rows = plan.rows.map((row, rowIndex) => row.map((chip) => {
    const participant = participantById.get(chip.userId) || chip;
    const safeId = safeSvgId(`${postId}-${chip.userId}`);
    const avatar = participant.avatarImage;
    const avatarCenterX = chip.x + CHIP_LEFT_PADDING + CHIP_AVATAR_SIZE / 2;
    const avatarCenterY = rowY[rowIndex] + CHIP_HEIGHT / 2;
    const textBaseline = rowY[rowIndex] + 59;
    const icon = avatar
      ? `<defs><clipPath id="avatar-${safeId}"><circle cx="${avatarCenterX}" cy="${avatarCenterY}" r="28"/></clipPath></defs><image x="${chip.x + CHIP_LEFT_PADDING}" y="${rowY[rowIndex] + 13}" width="${CHIP_AVATAR_SIZE}" height="${CHIP_AVATAR_SIZE}" href="data:${avatar.contentType};base64,${avatar.buffer.toString("base64")}" preserveAspectRatio="xMidYMid slice" clip-path="url(#avatar-${safeId})"/>`
      : `<circle cx="${avatarCenterX}" cy="${avatarCenterY}" r="28" fill="${colorForUser(chip.userId)}"/>${renderAvatarInitial(firstGrapheme(chip.displayName), avatarCenterX, avatarCenterY, PARTICIPANT_AVATAR_INITIAL_FONT_SIZE)}`;
    return `<g data-user-id="${escapeXml(chip.userId)}"><rect x="${chip.x}" y="${rowY[rowIndex]}" width="${chip.width}" height="${CHIP_HEIGHT}" rx="${CHIP_HEIGHT / 2}" fill="#1b2a40"/>${icon}${renderInlineText(chip.fittedName, chip.x + CHIP_LEFT_PADDING + CHIP_AVATAR_SIZE + CHIP_NAME_GAP, textBaseline, CHIP_FONT_SIZE, 800, "#ffffff", 1.1)}</g>`;
  }).join("")).join("");
  const overflow = plan.overflow
    ? `<g id="participant-overflow" data-field="participantOverflow"><rect x="${plan.overflow.x}" y="${rowY[1]}" width="${plan.overflow.width}" height="${CHIP_HEIGHT}" rx="${CHIP_HEIGHT / 2}" fill="#2b3a50"/><text x="${plan.overflow.x + plan.overflow.width / 2}" y="${rowY[1] + 59}" class="text" fill="#ffffff" font-size="${CHIP_FONT_SIZE}" font-weight="850" text-anchor="middle">${plan.overflow.label}</text></g>`
    : "";
  return `<g id="participant-chip-list" data-field="participantList" data-row-start="${rowY[0]}" data-row-gap="${CHIP_ROW_GAP}" data-padding="0">${rows}${overflow}</g>`;
}

function renderTextLines(lines, x, y, lineHeight, fontSize, weight, fill, strokeWidth = 0) {
  return lines.map((line, index) => renderInlineText(line, x, y + index * lineHeight, fontSize, weight, fill, strokeWidth)).join("");
}

function renderInlineText(value, x, y, fontSize, weight, fill, strokeWidth = 0) {
  const graphemes = segmentGraphemes(value);
  if (!graphemes.some((grapheme) => getEmojiSvg(grapheme))) {
    return renderSvgText(value, x, y, fontSize, weight, fill, strokeWidth);
  }

  const parts = [];
  let cursor = x;
  let textRun = "";
  const flushText = () => {
    if (!textRun) return;
    parts.push(renderSvgText(textRun, cursor, y, fontSize, weight, fill, strokeWidth));
    cursor += measurePlainText(textRun, fontSize, weight);
    textRun = "";
  };
  for (const grapheme of graphemes) {
    const emoji = getEmojiSvg(grapheme);
    if (!emoji) {
      textRun += grapheme;
      continue;
    }
    flushText();
    const size = fontSize * 0.94;
    parts.push(`<svg x="${cursor}" y="${y - size * 0.84}" width="${size}" height="${size}" viewBox="0 0 36 36">${emoji}</svg>`);
    cursor += fontSize;
  }
  flushText();
  return parts.join("");
}

function renderSvgText(value, x, y, fontSize, weight, fill, boldOffset = 0, textAnchor = "start") {
  const offsets = boldOffset > 0 ? [-boldOffset * 0.55, boldOffset * 0.55, 0] : [0];
  const anchor = textAnchor === "start" ? "" : ` text-anchor="${textAnchor}"`;
  return offsets.map((offset) => `<text x="${x + offset}" y="${y}" class="text" fill="${fill}" font-size="${fontSize}" font-weight="${weight}"${anchor}>${escapeXml(value)}</text>`).join("");
}

function renderAvatarInitial(value, centerX, centerY, fontSize = 16) {
  const emoji = getEmojiSvg(value);
  if (emoji) {
    return `<svg x="${centerX - fontSize / 2}" y="${centerY - fontSize / 2}" width="${fontSize}" height="${fontSize}" viewBox="0 0 36 36">${emoji}</svg>`;
  }
  return `<text x="${centerX}" y="${centerY + fontSize * 0.38}" class="text" fill="#071018" font-size="${fontSize}" font-weight="800" text-anchor="middle">${escapeXml(value)}</text>`;
}

export function wrapText(value, maxWidth, fontSize, maxLines, weight = 400) {
  const graphemes = segmentGraphemes(normalizeText(value));
  const lines = [];
  let cursor = 0;
  while (cursor < graphemes.length && lines.length < maxLines) {
    let low = cursor + 1;
    let high = graphemes.length;
    let best = cursor;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const candidate = graphemes.slice(cursor, middle).join("").trim();
      if (measureText(candidate, fontSize, weight) <= maxWidth) {
        best = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    if (best === cursor) best = cursor + 1;
    let end = best;
    if (best < graphemes.length) {
      const slice = graphemes.slice(cursor, best).join("");
      const whitespace = slice.lastIndexOf(" ");
      if (whitespace > Math.floor(slice.length * 0.45)) end = cursor + segmentGraphemes(slice.slice(0, whitespace)).length;
    }
    lines.push(graphemes.slice(cursor, end).join("").trim());
    cursor = end;
    while (graphemes[cursor] === " ") cursor += 1;
  }
  if (cursor < graphemes.length && lines.length) {
    lines[lines.length - 1] = ellipsize(lines[lines.length - 1] + graphemes.slice(cursor).join(""), maxWidth, fontSize, weight);
  }
  return lines.length ? lines : [""];
}

export function ellipsize(value, maxWidth, fontSize = CHIP_FONT_SIZE, weight = 400) {
  const text = normalizeText(value);
  if (measureText(text, fontSize, weight) <= maxWidth) return text;
  const graphemes = segmentGraphemes(text);
  const ellipsisWidth = measureText("…", fontSize, weight);
  let low = 0;
  let high = graphemes.length;
  let best = 0;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const width = measureText(graphemes.slice(0, middle).join(""), fontSize, weight) + ellipsisWidth;
    if (width <= maxWidth) {
      best = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return `${graphemes.slice(0, best).join("")}…`;
}

export function normalizeText(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

export function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function measureText(value, fontSize, weight) {
  const graphemes = segmentGraphemes(value);
  if (!graphemes.some((grapheme) => getEmojiSvg(grapheme))) {
    return measurePlainText(value, fontSize, weight);
  }
  let width = 0;
  let textRun = "";
  for (const grapheme of graphemes) {
    if (getEmojiSvg(grapheme)) {
      width += measurePlainText(textRun, fontSize, weight) + fontSize;
      textRun = "";
    } else {
      textRun += grapheme;
    }
  }
  return width + measurePlainText(textRun, fontSize, weight);
}

function measurePlainText(value, fontSize, weight) {
  const canvasWeight = Number(weight) >= 600 ? "bold" : "normal";
  measureContext.font = `${canvasWeight} ${fontSize}px "${FONT_FAMILY}", "Noto Sans CJK KR", "Noto Sans KR", "Malgun Gothic", "Assembot Emoji", sans-serif`;
  return measureContext.measureText(value).width;
}

function segmentGraphemes(value) {
  if (typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("ko", { granularity: "grapheme" });
    return [...segmenter.segment(value)].map((part) => part.segment);
  }
  return Array.from(value);
}

function firstGrapheme(value) {
  return segmentGraphemes(normalizeText(value))[0] || "?";
}

function getEmojiSvg(grapheme) {
  if (emojiCache.has(grapheme)) return emojiCache.get(grapheme);
  const originalCode = [...grapheme].map((character) => character.codePointAt(0).toString(16)).join("-");
  const normalizedCode = [...grapheme]
    .map((character) => character.codePointAt(0))
    .filter((codePoint) => codePoint !== 0xfe0f)
    .map((codePoint) => codePoint.toString(16))
    .join("-");
  for (const code of new Set([normalizedCode, originalCode])) {
    const file = path.join(twemojiDirectory, `${code}.svg`);
    if (!fs.existsSync(file)) continue;
    const source = fs.readFileSync(file, "utf8");
    const innerSvg = source.replace(/^\s*<svg\b[^>]*>/i, "").replace(/<\/svg>\s*$/i, "");
    emojiCache.set(grapheme, innerSvg);
    return innerSvg;
  }
  emojiCache.set(grapheme, null);
  return null;
}

function safeSvgId(value) {
  return Buffer.from(String(value)).toString("hex").slice(0, 96);
}

function colorForUser(userId) {
  let hash = 0;
  for (const character of String(userId)) hash = ((hash << 5) - hash + character.charCodeAt(0)) | 0;
  const colors = ["#38bdf8", "#a78bfa", "#fbbf24", "#fb7185", "#34d399", "#22d3ee"];
  return colors[Math.abs(hash) % colors.length];
}

function registerFonts() {
  const baseCandidates = [
    process.env.ASSEMBOT_FONT_PATH,
    process.env.ASSEMBOT_BOLD_FONT_PATH,
    "C:/Windows/Fonts/malgun.ttf",
    "C:/Windows/Fonts/malgunbd.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansKR-Regular.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansKR-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  ].filter(Boolean);
  const emojiCandidates = [
    process.env.ASSEMBOT_EMOJI_FONT_PATH,
    "C:/Windows/Fonts/seguiemj.ttf",
    "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf",
  ].filter(Boolean);
  const baseFonts = baseCandidates.filter((file) => fs.existsSync(file));
  const emojiFonts = emojiCandidates.filter((file) => fs.existsSync(file));
  for (const file of baseFonts) GlobalFonts.registerFromPath(file, FONT_FAMILY);
  for (const file of emojiFonts) GlobalFonts.registerFromPath(file, "Assembot Emoji");
  return [...baseFonts, ...emojiFonts];
}
