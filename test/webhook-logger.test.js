import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGeminiWebhookPayload,
  createWebhookLogger,
} from "../src/webhook-logger.js";

function fieldsByName(payload) {
  return Object.fromEntries(payload.embeds[0].fields.map((field) => [field.name, field.value]));
}

test("Gemini 웹훅 payload에 서버·유저·모집 제목·인풋·아웃풋을 담는다", () => {
  const payload = buildGeminiWebhookPayload({
    serverName: "테스트 서버",
    serverId: "guild-1",
    userName: "홍길동",
    userId: "user-1",
    recruitmentTitle: "레이드 파티 모집",
    input: "이번 주 토요일 저녁 8시",
    output: { startAt: 1_756_000_000_000, endAt: null },
    model: "gemini-3.6-flash",
  });

  const fields = fieldsByName(payload);
  assert.equal(payload.embeds[0].title, "Gemini API 사용");
  assert.match(fields["서버"], /테스트 서버/);
  assert.match(fields["서버"], /guild-1/);
  assert.match(fields["유저"], /홍길동/);
  assert.match(fields["유저"], /user-1/);
  assert.equal(fields["모집 제목"], "레이드 파티 모집");
  assert.equal(fields["인풋"], "이번 주 토요일 저녁 8시");
  assert.match(fields["아웃풋"], /startAt/);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
});

test("웹훅 로거는 기본 Gemini 타입과 등록된 확장 로그 타입을 전송한다", async () => {
  const requests = [];
  const logger = createWebhookLogger({
    webhookUrl: "https://discord.com/api/webhooks/test-id/test-token",
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return { ok: true, status: 204 };
    },
  });
  logger.registerLogType("party_created", (entry, type) => ({
    username: "Assembot Log",
    embeds: [{ title: type, description: entry.topic }],
  }));

  await logger.logGeminiUsage({ input: "내일 8시", output: { startAt: 1 } });
  await logger.log("party_created", { topic: "테스트 모집" });

  assert.equal(requests.length, 2);
  assert.equal(JSON.parse(requests[0].init.body).embeds[0].title, "Gemini API 사용");
  assert.deepEqual(JSON.parse(requests[1].init.body).embeds[0], {
    title: "party_created",
    description: "테스트 모집",
  });
});
