import assert from "node:assert/strict";
import test from "node:test";
import {
  GEMINI_SCHEDULE_MODEL,
  DEFAULT_GEMINI_MODEL,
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

test("GEMINI_MODEL 환경변수 또는 호출 옵션으로 사용할 모델을 선택한다", async () => {
  const previousModel = process.env.GEMINI_MODEL;
  try {
    delete process.env.GEMINI_MODEL;
    let requestUrl;
    await parseScheduleText("토요일 8시", {
      apiKey: "test-key",
      fetchImpl: async (url) => {
        requestUrl = url;
        return okResponse({ start_at: "2026-08-22T20:00:00+09:00" });
      },
    });
    assert.match(requestUrl, new RegExp(`models/${DEFAULT_GEMINI_MODEL}:generateContent$`));

    process.env.GEMINI_MODEL = "gemini-env-model";
    await parseScheduleText("토요일 8시", {
      apiKey: "test-key",
      fetchImpl: async (url) => {
        requestUrl = url;
        return okResponse({ start_at: "2026-08-22T20:00:00+09:00" });
      },
    });
    assert.match(requestUrl, /models\/gemini-env-model:generateContent$/);

    await parseScheduleText("토요일 8시", {
      apiKey: "test-key",
      model: "gemini-option-model",
      fetchImpl: async (url) => {
        requestUrl = url;
        return okResponse({ start_at: "2026-08-22T20:00:00+09:00" });
      },
    });
    assert.match(requestUrl, /models\/gemini-option-model:generateContent$/);
  } finally {
    if (previousModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = previousModel;
  }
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

test("Gemini 성공·실패 사용 로그에 호출 문맥과 결과를 전달한다", async () => {
  const logs = [];
  const startText = "2026-08-22T20:00:00+09:00";
  await parseScheduleText("토요일 8시", {
    apiKey: "test-key",
    logContext: {
      serverName: "테스트 서버",
      serverId: "guild-1",
      userName: "홍길동",
      userId: "user-1",
      recruitmentTitle: "레이드 모집",
    },
    logGeminiUsage: (entry) => logs.push(entry),
    fetchImpl: async () => okResponse({ start_at: startText }),
  });

  assert.deepEqual(logs, [{
    serverName: "테스트 서버",
    serverId: "guild-1",
    userName: "홍길동",
    userId: "user-1",
    recruitmentTitle: "레이드 모집",
    model: GEMINI_SCHEDULE_MODEL,
    input: "토요일 8시",
    output: { startAt: Date.parse(startText), endAt: null },
  }]);

  logs.length = 0;
  await assert.rejects(
    () => parseScheduleText("토요일 8시", {
      apiKey: "test-key",
      logContext: { recruitmentTitle: "실패 모집" },
      logGeminiUsage: (entry) => logs.push(entry),
      fetchImpl: async () => ({ ok: false, status: 503 }),
    }),
    (error) => error instanceof GeminiScheduleError && error.code === "api_error",
  );
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0].error, { code: "api_error", status: 503 });
  assert.equal(logs[0].output, null);
});

test("웹훅 로거의 동기·비동기 실패는 Gemini 결과를 방해하지 않는다", async () => {
  const result = await parseScheduleText("내일 저녁 8시", {
    apiKey: "test-key",
    logGeminiUsage: () => {
      throw new Error("webhook unavailable");
    },
    fetchImpl: async () => okResponse({ start_at: "2026-08-22T20:00:00+09:00" }),
  });

  assert.deepEqual(result, {
    startAt: Date.parse("2026-08-22T20:00:00+09:00"),
    endAt: null,
  });
});
