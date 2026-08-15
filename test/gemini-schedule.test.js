import assert from "node:assert/strict";
import test from "node:test";
import {
  GEMINI_SCHEDULE_MODEL,
  GeminiScheduleError,
  normalizeScheduleResult,
  parseScheduleText,
} from "../src/gemini-schedule.js";

function okResponse(value) {
  return {
    ok: true,
    status: 200,
    async json() {
      return {
        candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }],
      };
    },
  };
}

test("Gemini 구조화 결과에서 종료 일시가 없으면 비워 둔다", async () => {
  let request;
  const startText = "2026-08-22T20:00:00+09:00";
  const result = await parseScheduleText("이번 주 토요일 저녁 8시", {
    apiKey: "test-key",
    requestedAt: new Date("2026-08-16T03:00:00.000Z"),
    fetchImpl: async (url, init) => {
      request = { url, init };
      return okResponse({ start_at: startText });
    },
  });

  const startAt = Date.parse(startText);
  assert.deepEqual(result, {
    startAt,
    endAt: null,
  });
  assert.match(request.url, new RegExp(`models/${GEMINI_SCHEDULE_MODEL}:generateContent$`));
  assert.equal(request.init.headers["x-goog-api-key"], "test-key");
  const body = JSON.parse(request.init.body);
  const prompt = body.contents[0].parts[0].text;
  assert.match(prompt, /이번 주 토요일 저녁 8시/);
  assert.match(prompt, /2026-08-16T03:00:00\.000Z/);
  assert.match(prompt, /Asia\/Seoul/);
  assert.equal(body.generationConfig.responseFormat.text.mimeType, "APPLICATION_JSON");
  assert.deepEqual(body.generationConfig.responseFormat.text.schema.required, ["start_at"]);
});

test("Gemini 결과는 시작·종료의 유효성과 순서를 검증한다", () => {
  const startAt = Date.parse("2026-08-22T20:00:00+09:00");
  assert.deepEqual(
    normalizeScheduleResult({
      start_at: "2026-08-22T20:00:00+09:00",
      end_at: "2026-08-22T21:30:00+09:00",
    }),
    { startAt, endAt: Date.parse("2026-08-22T21:30:00+09:00") },
  );
  assert.throws(
    () => normalizeScheduleResult({
      start_at: "2026-08-22T20:00:00+09:00",
      end_at: "2026-08-22T19:00:00+09:00",
    }),
    (error) => error instanceof GeminiScheduleError && error.code === "invalid_schedule_range",
  );
  assert.throws(
    () => normalizeScheduleResult({ start_at: "2026-08-22T20:00:00" }),
    (error) => error instanceof GeminiScheduleError && error.code === "invalid_start_at",
  );
});

test("Gemini API 실패와 빈 결과는 변환 실패로 처리한다", async () => {
  await assert.rejects(
    () => parseScheduleText("토요일 8시", {
      apiKey: "test-key",
      fetchImpl: async () => ({ ok: false, status: 503 }),
    }),
    (error) => error instanceof GeminiScheduleError
      && error.code === "api_error"
      && error.status === 503,
  );
  await assert.rejects(
    () => parseScheduleText("토요일 8시", {
      apiKey: "test-key",
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async json() { return { candidates: [] }; },
      }),
    }),
    (error) => error instanceof GeminiScheduleError && error.code === "empty_model_result",
  );
});
