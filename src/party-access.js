import { PermissionFlagsBits } from "discord.js";

export function canManagePost(member, post) {
  return member?.user?.id === post?.authorId || isGuildManager(member);
}

export function isGuildManager(member) {
  return Boolean(
    member?.permissions?.has(PermissionFlagsBits.Administrator)
      || member?.permissions?.has(PermissionFlagsBits.ManageGuild),
  );
}
