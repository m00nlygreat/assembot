const DISCORD_WEBHOOK_REQUEST_TIMEOUT_MS = 5_000;
const DISCORD_EMBED_FIELD_MAX_LENGTH = 1_024;
const DISCORD_EMBED_MAX_FIELDS = 25;
const DEFAULT_LOG_TYPE = "custom";
const GEMINI_LOG_TYPE = "gemini_usage";

export function createWebhookLogger(options = {}) {
  const webhookUrl = options.webhookUrl ?? process.env.DISCORD_WEBHOOK_URL;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const payloadBuilders = new Map([[GEMINI_LOG_TYPE, buildGeminiWebhookPayload]]);

  for (const [type, payloadBuilder] of Object.entries(options.logTypes || {})) {
    validateLogType(type, payloadBuilder);
    payloadBuilders.set(type, payloadBuilder);
  }

  const logger = {
    log(type, entry = {}) {
      const payloadBuilder = payloadBuilders.get(type) || buildGenericWebhookPayload;
      return sendWebhookLog(type, entry, { webhookUrl, fetchImpl, payloadBuilder });
    },

    registerLogType(type, payloadBuilder) {
      validateLogType(type, payloadBuilder);
      payloadBuilders.set(type, payloadBuilder);
      return logger;
    },

    logGeminiUsage(entry) {
      return logger.log(GEMINI_LOG_TYPE, entry);
    },
  };

  return logger;
}

export async function sendWebhookLog(type, entry = {}, options = {}) {
  const webhookUrl = options.webhookUrl ?? process.env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) return { sent: false, skipped: "missing_webhook_url" };

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") return { sent: false, skipped: "fetch_unavailable" };

  const payloadBuilder = options.payloadBuilder || buildGenericWebhookPayload;
  const payload = payloadBuilder(entry, type);
  const response = await fetchImpl(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: createWebhookTimeoutSignal(),
  });

  if (!response?.ok) {
    const error = new Error(`Discord webhook request failed with ${response?.status ?? "unknown"}`);
    error.status = response?.status;
    throw error;
  }

  return { sent: true, status: response.status, type };
}

export function sendGeminiUsageLog(entry = {}, options = {}) {
  return sendWebhookLog("gemini_usage", entry, {
    ...options,
    payloadBuilder: options.payloadBuilder || buildGeminiWebhookPayload,
  });
}

export function buildGeminiWebhookPayload(entry = {}) {
  const hasError = Boolean(entry.error);
  const output = hasError
    ? { response: entry.output ?? null, error: entry.error }
    : entry.output;

  return {
    username: "Assembot Gemini Log",
    allowed_mentions: { parse: [] },
    embeds: [{
      title: "Gemini API 사용",
      color: hasError ? 0xed4245 : 0x5865f2,
      fields: [
        {
          name: "서버",
          value: formatIdentity(entry.serverName, entry.serverId),
          inline: true,
        },
        {
          name: "유저",
          value: formatIdentity(entry.userName, entry.userId),
          inline: true,
        },
        {
          name: "모집 제목",
          value: formatFieldValue(entry.recruitmentTitle),
          inline: false,
        },
        {
          name: "인풋",
          value: formatFieldValue(entry.input),
          inline: false,
        },
        {
          name: "아웃풋",
          value: formatFieldValue(output),
          inline: false,
        },
      ],
      footer: entry.model ? { text: `모델: ${entry.model}` } : undefined,
      timestamp: toIsoTimestamp(entry.timestamp),
    }],
  };
}

export function buildGenericWebhookPayload(entry = {}, type = DEFAULT_LOG_TYPE) {
  const fields = Object.entries(entry)
    .filter(([name]) => !["title", "description", "timestamp"].includes(name))
    .slice(0, DISCORD_EMBED_MAX_FIELDS)
    .map(([name, value]) => ({
      name: truncateText(name, 256),
      value: formatFieldValue(value),
      inline: false,
    }));

  return {
    username: "Assembot Log",
    allowed_mentions: { parse: [] },
    embeds: [{
      title: truncateText(serializeValue(entry.title || type) || DEFAULT_LOG_TYPE, 256),
      description: entry.description ? formatFieldValue(entry.description) : undefined,
      fields,
      timestamp: toIsoTimestamp(entry.timestamp),
    }],
  };
}

function validateLogType(type, payloadBuilder) {
  if (typeof type !== "string" || !type.trim()) {
    throw new TypeError("Webhook log type must be a non-empty string");
  }
  if (typeof payloadBuilder !== "function") {
    throw new TypeError(`Webhook payload builder for ${type} must be a function`);
  }
}

function formatIdentity(name, id) {
  const values = [name, id ? `ID: ${id}` : null].filter(Boolean);
  return truncateText(values.join("\n") || "-", DISCORD_EMBED_FIELD_MAX_LENGTH);
}

function formatFieldValue(value) {
  return truncateText(serializeValue(value) || "-", DISCORD_EMBED_FIELD_MAX_LENGTH);
}

function serializeValue(value) {
  if (value == null || value === "") return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function truncateText(value, maxLength) {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 1))}…`;
}

function toIsoTimestamp(value) {
  const date = value == null ? new Date() : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

function createWebhookTimeoutSignal() {
  return typeof AbortSignal?.timeout === "function"
    ? AbortSignal.timeout(DISCORD_WEBHOOK_REQUEST_TIMEOUT_MS)
    : undefined;
}
