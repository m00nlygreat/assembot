import assert from "node:assert/strict";
import test from "node:test";
import {
  CARD_WIDTH,
  buildPartyCardSvg,
  createPartyDisplayModel,
  escapeXml,
  normalizeText,
  planParticipantChips,
  renderPartyCard,
} from "../src/party-card.js";

const NOW = Date.parse("2026-07-15T03:00:00Z");

function makePost(overrides = {}) {
  return {
    id: 7,
    topic: "심야 레이드 파티 모집",
    description: "저장된 설명만 표시합니다.",
    eventTime: "7월 18일 토요일 오후 10시부터 자정까지",
    capacity: 6,
    status: "active",
    expiryEnabled: true,
    expiresAt: NOW + 2 * 86_400_000,
    ...overrides,
  };
}

function makeParticipants(count = 18) {
  return Array.from({ length: count }, (_, index) => ({
    userId: String(index + 1),
    displayName: index === 0
      ? "✨ 참가자"
      : index === 1
      ? "아주 긴 이름 👨‍👩‍👧‍👦 e\u0301 <script>테스트</script>"
      : `참가자 ${index + 1}`,
  }));
}

function getSvgHeight(svg) {
  return Number(svg.match(/^<svg[^>]* height="(\d+)"/)?.[1]);
}

test("닉네임을 grapheme 안전 텍스트로 정규화하고 XML 이스케이프한다", () => {
  assert.equal(normalizeText("  달빛\n\t검사\u0000  "), "달빛 검사");
  assert.equal(escapeXml("<&\"'>"), "&lt;&amp;&quot;&apos;&gt;");
});

test("참가자 칩을 모든 줄에 배치하고 인원을 생략하지 않는다", () => {
  const participants = makeParticipants();
  const plan = planParticipantChips(participants, participants.length, 622);
  const shown = plan.rows.flat();
  assert.equal(shown.length, participants.length);
  assert.equal(plan.omittedCount, 0);
  assert.equal(plan.overflow, null);
  assert.ok(plan.rows.length > 2);
  assert.ok(plan.rows.every((row) => row.every((chip) => chip.width <= 478)));
  assert.ok(shown[1].fittedName.endsWith("…"));
});

test("모집 카드는 깍두기 이름 대신 참가자 목록 끝에 인원만 표시한다", () => {
  const participants = makeParticipants(1);
  const model = createPartyDisplayModel(makePost(), participants.length, NOW, 2);
  const svg = buildPartyCardSvg({
    model,
    participants,
    plan: planParticipantChips(participants, participants.length, 1104),
    coverImage: null,
    now: NOW,
    infoX: 48,
    infoWidth: 1104,
  });

  assert.match(svg, /data-field="standbyCount"[\s\S]*\[\+ 2명\]/);
  assert.equal((svg.match(/data-user-id="/g) || []).length, participants.length);
});

test("대표 이미지·유지기한 조합을 PNG로 결정적으로 렌더링한다", async () => {
  const coverImage = {
    contentType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  };
  for (const hasCover of [false, true]) {
    for (const expiryEnabled of [false, true]) {
      const post = makePost({ expiryEnabled, expiresAt: expiryEnabled ? NOW + 86_400_000 : 0 });
      const participants = makeParticipants(8);
      const model = createPartyDisplayModel(post, participants.length, NOW);
      const input = { model, participants, coverImage: hasCover ? coverImage : null, now: NOW };
      const first = await renderPartyCard(input);
      const second = await renderPartyCard(input);
      assert.equal(first.png.subarray(1, 4).toString(), "PNG");
      assert.deepEqual(first.png, second.png);
      const cardHeight = getSvgHeight(first.svg);
      assert.ok(cardHeight > 0);
      assert.ok(first.svg.includes(`width="${CARD_WIDTH}" height="${cardHeight}" viewBox="0 0 ${CARD_WIDTH} ${cardHeight}"`));
      assert.equal(first.png.readUInt32BE(16), CARD_WIDTH);
      assert.equal(first.png.readUInt32BE(20), cardHeight);
      const cardSurface = first.svg.match(/<rect id="card-surface"[^>]*\/>/)?.[0] || "";
      assert.ok(cardSurface);
      assert.equal(cardSurface.includes("stroke="), false);
      assert.equal(cardSurface.includes("rx="), false);
      assert.ok(cardSurface.includes(`x="0" y="0" width="1200" height="${cardHeight}"`));
      assert.equal(first.svg.includes('data-field="coverImage"'), hasCover);
      assert.equal(first.svg.includes('data-field="expiry"'), false);
      assert.equal(first.svg.includes('data-field="coverDivider" data-variant="opaque"'), hasCover);
      const participantSurface = first.svg.match(/<rect id="participant-surface"[^>]*>/)?.[0] || "";
      const participantSectionY = Number(participantSurface.match(/ y="(\d+)"/)?.[1]);
      assert.ok(participantSurface);
      assert.equal(participantSurface.includes('width="1200"'), true);
      assert.equal(participantSurface.includes('fill="#080d16"'), true);
      assert.ok(participantSectionY > 0 && participantSectionY < cardHeight);
      if (hasCover) {
        assert.ok(first.svg.includes(`<image x="682" y="0" width="518" height="${participantSectionY}"`));
        assert.ok(first.svg.includes(`d="M726 0H682V${participantSectionY}H770Z"`));
        assert.ok(first.svg.includes('data-field="recruitmentInfo" transform="translate(30 0)"'));
      }
      assert.ok(first.svg.includes('data-field="topic"'));
      assert.match(first.svg, /id="topic-status" data-field="topicStatus" data-status="active" data-icon="🤘"/);
      assert.match(first.svg, /id="participant-count" data-field="participantCount"[\s\S]*text-anchor="end"/);
      assert.match(first.svg, /id="participant-count"[\s\S]*>8\/6</);
      assert.equal(first.svg.includes('data-field="status"'), false);
      assert.equal(first.svg.includes('data-field="participantSummary"'), false);
      assert.ok(first.svg.includes('data-field="participantCount"'));
      assert.equal(first.svg.includes('data-field="participantProgress"'), false);
      assert.ok(first.svg.includes('data-field="eventTime" data-variant="containerless"'));
      assert.ok(first.svg.includes('data-field="participants" data-variant="containerless"'));
      assert.ok(first.svg.includes(`data-field="participants" data-variant="containerless" transform="translate(48 ${participantSectionY})"`));
      assert.equal(first.svg.includes('>일시<'), false);
      assert.equal(first.svg.includes('>게시 유지기한<'), false);
      assert.equal(first.svg.includes('2026.'), false);
      assert.equal(first.svg.includes('>1일 뒤<'), false);
      assert.ok(first.svg.includes('data-field="participantList" data-row-start="32" data-row-gap="20" data-padding="0"'));
      assert.equal(first.svg.includes('data-field="participantOverflow"'), false);
      assert.ok(first.svg.includes('viewBox="0 0 36 36"'));
    }
  }
});

test("제목과 설명을 구분한 모집 정보 텍스트 크기로 렌더링한다", async () => {
  const participants = makeParticipants(2);
  const model = createPartyDisplayModel(makePost(), participants.length, NOW);
  const { svg } = await renderPartyCard({ model, participants, now: NOW });

  assert.match(svg, /id="topic"[\s\S]*font-size="64"/);
  assert.match(svg, /id="description"[\s\S]*font-size="43"/);
  assert.match(svg, /id="event-time"[\s\S]*font-size="51"/);
  assert.match(svg, /id="event-time"[\s\S]*<rect x="2" y="15" width="42" height="40"/);
  assert.match(svg, /id="event-time"[\s\S]*<text x="72" y="50"/);
  assert.match(svg, /id="topic-status" data-field="topicStatus" data-status="active" data-icon="🤘"/);
  assert.match(svg, /id="participant-count"[\s\S]*font-size="60"/);
  assert.match(svg, /data-field="participantList"[^>]*data-row-start="32" data-row-gap="20"/);
  assert.match(svg, /data-user-id="1"[\s\S]*font-size="48"/);
  assert.match(svg, /data-user-id="1"[\s\S]*width="32.25" height="32.25"/);
  assert.match(svg, /data-user-id="2"[\s\S]*font-size="32.25"/);
});

test("내용과 참가자 줄 수에 맞춰 이미지 높이를 조정하고 설명을 최대 세 줄 표시한다", async () => {
  const longDescription = "긴 설명이 여러 줄로 자연스럽게 배치되는지 확인하기 위한 문장입니다. ".repeat(20);
  const scenarios = [
    { participants: [], description: "짧은 설명" },
    { participants: makeParticipants(1), description: "짧은 설명" },
    { participants: makeParticipants(8), description: "짧은 설명" },
    { participants: makeParticipants(8), description: longDescription },
  ];
  const heights = [];

  for (const scenario of scenarios) {
    const model = createPartyDisplayModel(
      makePost({ description: scenario.description }),
      scenario.participants.length,
      NOW,
    );
    const { svg, png } = await renderPartyCard({ model, participants: scenario.participants, now: NOW });
    const height = getSvgHeight(svg);
    heights.push(height);
    assert.equal(png.readUInt32BE(20), height);

    if (scenario.description === longDescription) {
      const descriptionGroup = svg.match(/<g id="description"[^>]*>([\s\S]*?)<\/g>/)?.[1] || "";
      assert.equal((descriptionGroup.match(/<text /g) || []).length, 9);
    }
  }

  assert.ok(heights[0] < heights[1]);
  assert.ok(heights[1] < heights[2]);
  assert.ok(heights[2] < heights[3]);
});

test("참가자가 세 줄을 넘겨도 모두 카드에 표시한다", async () => {
  const participants = makeParticipants(18);
  const model = createPartyDisplayModel(makePost({ description: "짧은 설명" }), participants.length, NOW);
  const { svg, plan } = await renderPartyCard({ model, participants, now: NOW });

  assert.ok(plan.rows.length > 2);
  assert.equal((svg.match(/data-user-id="/g) || []).length, participants.length);
  assert.equal(svg.includes('data-field="participantOverflow"'), false);
  assert.equal(svg.includes(">+"), false);
  assert.match(svg, new RegExp(`data-row-count="${plan.rows.length}"`));
});

test("종료 모델은 종료 문구를 표시한다", async () => {
  const post = makePost({ status: "closed" });
  const participants = makeParticipants(2);
  const model = createPartyDisplayModel(post, participants.length, NOW);
  const { svg } = await renderPartyCard({ model, participants, now: NOW });
  assert.match(svg, /id="topic-status" data-field="topicStatus" data-status="closed" data-icon="✔"/);
  assert.doesNotMatch(svg, /data-field="status"/);
  assert.match(svg, /filter="url\(#closed\)"/);
});
