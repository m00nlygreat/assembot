import "dotenv/config";
import path from "node:path";

export const DEFAULT_HTTP_PORT = 3_000;
export const DEFAULT_BOT_STATUS = "파티 모집을 도와드려요";
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

export function loadConfig() {
  const token = process.env.DISCORD_TOKEN;
  const clientId = process.env.DISCORD_CLIENT_ID;

  return {
    token,
    clientId,
    geminiApiKey: process.env.GEMINI_API_KEY,
    geminiModel: process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
    mentionRoleId: process.env.MENTION_ROLE_ID?.trim() || null,
    discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL,
    botStatus: process.env.BOT_STATUS?.trim() || DEFAULT_BOT_STATUS,
    databasePath: path.resolve(process.env.DATABASE_PATH || "./data/assembot.sqlite"),
    httpPort: parseHttpPort(process.env.HTTP_PORT),
  };
}

export function requireRuntimeConfig(config) {
  const missing = [];
  if (!config.token) missing.push("DISCORD_TOKEN");
  if (!config.clientId) missing.push("DISCORD_CLIENT_ID");

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }

  if (config.httpPort !== undefined
    && (!Number.isInteger(config.httpPort) || config.httpPort < 0 || config.httpPort > 65_535)) {
    throw new Error("HTTP_PORT must be an integer between 0 and 65535");
  }
}

function parseHttpPort(value) {
  if (value == null || value === "") return DEFAULT_HTTP_PORT;
  const port = Number(value);
  return Number.isInteger(port) && port >= 0 && port <= 65_535 ? port : Number.NaN;
}
