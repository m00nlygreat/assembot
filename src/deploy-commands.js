import { REST, Routes } from "discord.js";
import { commands } from "./commands.js";
import { loadConfig, requireRuntimeConfig } from "./config.js";

const config = loadConfig();
requireRuntimeConfig(config);
const args = process.argv.slice(2);
const guildId = readGuildId(args);
const globalOnly = args.includes("--global-only");

const rest = new REST({ version: "10" }).setToken(config.token);

if (globalOnly) {
  const liveGuildId = process.env.DISCORD_GUILD_ID;
  if (!liveGuildId) {
    throw new Error("--global-only requires DISCORD_GUILD_ID.");
  }

  await rest.put(Routes.applicationCommands(config.clientId), { body: commands });
  console.log(`Registered ${commands.length} global commands.`);

  await rest.put(Routes.applicationGuildCommands(config.clientId, liveGuildId), {
    body: [],
  });
  console.log(`Removed guild commands for ${liveGuildId}.`);
} else if (guildId) {
  await rest.put(Routes.applicationGuildCommands(config.clientId, guildId), {
    body: commands,
  });
  console.log(`Registered ${commands.length} guild commands for ${guildId}.`);
} else {
  await rest.put(Routes.applicationCommands(config.clientId), { body: commands });
  console.log(`Registered ${commands.length} global commands.`);
}

function readGuildId(args) {
  const optionIndex = args.findIndex(
    (arg) => arg === "--guild-id" || arg.startsWith("--guild-id="),
  );
  if (optionIndex === -1) return null;

  const option = args[optionIndex];
  const guildId = option.includes("=")
    ? option.slice(option.indexOf("=") + 1)
    : args[optionIndex + 1];

  if (!guildId || guildId.startsWith("--")) {
    throw new Error("--guild-id requires a Discord guild ID.");
  }

  return guildId;
}
