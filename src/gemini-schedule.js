import { sendGeminiUsageLog } from "./webhook-logger.js";

export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
export const GEMINI_SCHEDULE_MODEL = DEFAULT_GEMINI_MODEL;
export const SCHEDULE_TIME_ZONE = "Asia/Seoul";
const GEMINI_JSON_MIME_TYPE = "APPLICATION_JSON";

const REQUEST_TIMEOUT_MS = 30_000;
const scheduleResponseSchema = {
  type: "object",
  properties: {
    start_at: {
      type: "string",
      description: "확정 시작 일시. 반드시 시간대 오프셋이 포함된 ISO 8601 일시.",
    },
    end_at: {
      type: "string",
      description: "확정 종료 일시. 찾지 못하면 이 필드를 생략한다.",
    },
  },
  required: ["start_at"],
  additionalProperties: false,
};

export class GeminiScheduleError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = "GeminiScheduleError";
    this.code = code;
  }
}

export async function parseScheduleText(text, options = {}) {
  const input = String(text ?? "").trim();
  if (!input) throw new GeminiScheduleError("empty_input");

  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY;
  if (!apiKey) throw new GeminiScheduleError("missing_api_key");
  const model = options.model?.trim() || process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const generateContentUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const requestedAt = toDate(options.requestedAt ?? new Date(), "requested_at");
  const timeZone = options.timeZone || SCHEDULE_TIME_ZONE;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new GeminiScheduleError("fetch_unavailable");

  const logGeminiUsage = options.logGeminiUsage || sendGeminiUsageLog;
  let requestStarted = false;
  let responseText = "";
  try {
    requestStarted = true;
    const response = await fetchImpl(generateContentUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{
          role: "user",
          parts: [{ text: buildSchedulePrompt(input, requestedAt, timeZone) }],
        }],
        generationConfig: {
          responseFormat: {
            text: {
              mimeType: GEMINI_JSON_MIME_TYPE,
              schema: scheduleResponseSchema,
            },
          },
        },
      }),
      signal: options.signal || AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const error = new GeminiScheduleError("api_error", `Gemini API request failed with ${response.status}`);
      error.status = response.status;
      throw error;
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new GeminiScheduleError("invalid_api_response");
    }

    responseText = payload?.candidates?.[0]?.content?.parts
      ?.filter((part) => part?.thought !== true)
      ?.map((part) => typeof part?.text === "string" ? part.text : "")
      .join("")
      .trim();
    if (!responseText) throw new GeminiScheduleError("empty_model_result");

    let result;
    try {
      result = JSON.parse(responseText);
    } catch {
      throw new GeminiScheduleError("invalid_json_result");
    }

    const normalizedResult = normalizeScheduleResult(result);
    queueGeminiUsageLog(logGeminiUsage, options, {
      input,
      output: normalizedResult,
    });
    return normalizedResult;
  } catch (error) {
    if (requestStarted) {
      queueGeminiUsageLog(logGeminiUsage, options, {
        input,
        output: responseText || null,
        error: toLoggableGeminiError(error),
      });
    }
    throw error;
  }
}

function queueGeminiUsageLog(logGeminiUsage, options, entry) {
  if (typeof logGeminiUsage !== "function") return;

  void Promise.resolve().then(() => logGeminiUsage({
    ...options.logContext,
    model: options.model?.trim() || process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
    ...entry,
  })).catch((error) => {
    console.error("gemini_usage_log_failed", {
      code: error?.code || error?.name || "unknown",
      status: error?.status,
    });
  });
}

function toLoggableGeminiError(error) {
  return {
    code: error?.code || error?.name || "unknown",
    ...(error?.status === undefined ? {} : { status: error.status }),
  };
}

export function normalizeScheduleResult(result) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new GeminiScheduleError("invalid_schedule_result");
  }

  const startAt = parseIsoTimestamp(result.start_at, "start_at");
  const endAt = result.end_at == null || result.end_at === ""
    ? null
    : parseIsoTimestamp(result.end_at, "end_at");
  if (endAt !== null && endAt <= startAt) {
    throw new GeminiScheduleError("invalid_schedule_range");
  }

  return { startAt, endAt };
}

function buildSchedulePrompt(input, requestedAt, timeZone) {
  const localRequestedAt = new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "full",
    timeStyle: "long",
    timeZone,
  }).format(requestedAt);

  return [
    "Discord 파티 모집의 자연어 일정 문장을 확정 일시로 변환한다.",
    `입력 문장: ${JSON.stringify(input)}`,
    `요청 시각(UTC ISO 8601): ${requestedAt.toISOString()}`,
    `요청 시각(${timeZone}): ${localRequestedAt}`,
    `기준 시간대: ${timeZone}`,
    "요청 시각과 기준 시간대를 사용해 날짜가 생략된 문장을 해석한다.",
    "start_at은 반드시 시간대 오프셋이 포함된 완전한 ISO 8601 일시로 반환한다.",
    "종료 시각을 문장에서 확정할 수 없으면 end_at을 생략한다.",
    "과거 일시나 불명확한 일시는 추측하지 말고 start_at을 유효하지 않게 반환하지 말고 해석을 거부한다.",
  ].join("\n");
}

function parseIsoTimestamp(value, fieldName) {
  if (typeof value !== "string" || !hasExplicitTimeZone(value)) {
    throw new GeminiScheduleError(`invalid_${fieldName}`);
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new GeminiScheduleError(`invalid_${fieldName}`);
  return timestamp;
}

function toDate(value, fieldName) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new GeminiScheduleError(`invalid_${fieldName}`);
  return date;
}

function hasExplicitTimeZone(value) {
  return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
}
