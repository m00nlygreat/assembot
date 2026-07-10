import "dotenv/config";
import path from "node:path";

export function loadConfig() {
  const token = process.env.DISCORD_TOKEN;
  const clientId = process.env.DISCORD_CLIENT_ID;

  return {
    token,
    clientId,
    guildId: process.env.DISCORD_GUILD_ID || null,
    databasePath: path.resolve(process.env.DATABASE_PATH || "./data/assembot.sqlite"),
  };
}

export function requireRuntimeConfig(config) {
  const missing = [];
  if (!config.token) missing.push("DISCORD_TOKEN");
  if (!config.clientId) missing.push("DISCORD_CLIENT_ID");

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
}
