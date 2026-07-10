import { REST, Routes } from "discord.js";
import { commands } from "./commands.js";
import { loadConfig, requireRuntimeConfig } from "./config.js";

const config = loadConfig();
requireRuntimeConfig(config);

const rest = new REST({ version: "10" }).setToken(config.token);

if (config.guildId) {
  await rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), {
    body: commands,
  });
  console.log(`Registered ${commands.length} guild commands for ${config.guildId}.`);
} else {
  await rest.put(Routes.applicationCommands(config.clientId), { body: commands });
  console.log(`Registered ${commands.length} global commands.`);
}
