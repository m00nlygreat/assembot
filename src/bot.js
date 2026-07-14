import {
  Client,
  Events,
  GatewayIntentBits,
  MessageType,
  MessageFlags,
  PermissionFlagsBits,
} from "discord.js";
import { loadConfig, requireRuntimeConfig } from "./config.js";
import { Store } from "./database.js";
import { fetchOpenGraphImage } from "./open-graph.js";
import { getYouTubeThumbnail } from "./youtube.js";
import {
  buildCreateSetupComponents,
  buildCreateModal,
  buildEditModal,
  buildExpiryReminderButtons,
  buildLeaveModal,
  buildPartyButtons,
  buildPartyEmbed,
  buildRecruitmentCancelModal,
} from "./ui.js";

const config = loadConfig();
requireRuntimeConfig(config);

const store = new Store(config.databasePath);
const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});
const createDrafts = new Map();
const EPHEMERAL_DELETE_MS = 10_000;
const EXPIRED_POST_CHECK_MS = 30 * 60 * 1000;
const EXPIRY_WARNING_WINDOW_MS = 12 * 60 * 60 * 1000;
const PARTICIPANT_CANCEL_REASON_GRACE_MS = 5 * 60 * 1000;
const AUTO_DELETE_NOTICE = "(10초 뒤 삭제)";

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}.`);
  setInterval(() => void processExpiryJobs(), EXPIRED_POST_CHECK_MS);
  void processExpiryJobs();
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      await handleCommand(interaction);
      return;
    }

    if (interaction.isButton()) {
      await handleButton(interaction);
      return;
    }

    if (interaction.isStringSelectMenu()) {
      await handleSelectMenu(interaction);
      return;
    }

    if (interaction.isModalSubmit()) {
      await handleModal(interaction);
    }
  } catch (error) {
    console.error(error);
    await safeInteractionReply(interaction, "처리 중 문제가 발생했습니다.");
  }
});

async function handleCommand(interaction) {
  if (!interaction.inGuild()) {
    await replyEphemeral(interaction, "서버 안에서만 사용할 수 있습니다.");
    return;
  }

  if (interaction.commandName === "모집") {
    await createPartyPost(interaction);
    return;
  }

  if (interaction.commandName === "모집설정") {
    await updateGuildSettings(interaction);
  }
}

async function createPartyPost(interaction) {
  const guildId = interaction.guildId;
  const channelId = interaction.channelId;

  if (!canCreateInChannel(guildId, channelId)) {
    await replyEphemeral(interaction, "이 채널에서는 파티 모집을 만들 수 없습니다.");
    return;
  }

  if (!canMemberCreate(guildId, interaction.member)) {
    await replyEphemeral(interaction, "파티 모집을 만들 수 있는 역할이 없습니다.");
    return;
  }

  const draftId = createDraft(interaction);
  const draft = getCreateDraft(draftId);
  await replyEphemeral(interaction, buildCreateSetupPrompt(draft), {
    components: buildCreateSetupComponents(draftId, getMentionRoleOptions(interaction), draft),
    deleteAfterMs: null,
  });
}

async function submitPostCreate(interaction, draftId) {
  const draft = getCreateDraft(draftId);
  if (!draft || draft.userId !== interaction.user.id || draft.channelId !== interaction.channelId) {
    await replyEphemeral(interaction, "파티 모집 생성 정보가 만료되었습니다. 다시 실행해 주세요.");
    return;
  }

  const topic = interaction.fields.getTextInputValue("topic").trim();
  const capacityText = interaction.fields.getTextInputValue("capacity").trim();
  const eventTime = interaction.fields.getTextInputValue("event_time").trim();
  const description = interaction.fields.getTextInputValue("description").trim();
  const gameUrlText = interaction.fields.getTextInputValue("game_url").trim();
  const gameUrl = normalizeGameUrl(gameUrlText);
  const capacity = Number.parseInt(capacityText, 10);

  const validRetention = !draft.expiryEnabled || [1, 3, 7].includes(draft.retentionDays);
  if (!validRetention || !topic || !eventTime || !description || !Number.isInteger(capacity) || capacity < 1 || capacity > 999) {
    await replyEphemeral(interaction, "주제, 일시, 모집 인원, 설명을 확인해 주세요.");
    return;
  }
  if (gameUrlText && !gameUrl) {
    await replyEphemeral(interaction, "게임 소개 URL은 https 주소로 입력해 주세요.");
    return;
  }
  if (
    draft.mentionRoleId &&
    !getMentionRoleOptions(interaction).some((role) => role.id === draft.mentionRoleId)
  ) {
    await replyEphemeral(interaction, "선택한 멘션 역할을 더 이상 사용할 수 없습니다. 다시 선택해 주세요.");
    return;
  }

  draft.requiredInfo = { topic, capacity, eventTime, description };
  await deferEphemeral(interaction);
  await publishPartyPost(interaction, draft, { gameUrl, mentionRoleId: draft.mentionRoleId });
  await draft.sourceInteraction.deleteReply().catch(() => null);
  await editEphemeral(interaction, "파티 모집글을 게시했습니다.");
}

async function publishPartyPost(interaction, draft, additionalInfo = {}) {
  const { topic, capacity, eventTime, description } = draft.requiredInfo;
  const gameUrl = additionalInfo.gameUrl || "";
  const mentionRoleId = additionalInfo.mentionRoleId || null;
  const expiresAt = draft.expiryEnabled
    ? Date.now() + draft.retentionDays * 24 * 60 * 60 * 1000
    : 0;

  const postId = store.createPartyPost({
    guildId: draft.guildId,
    channelId: draft.channelId,
    authorId: draft.userId,
    topic,
    capacity,
    eventTime,
    description,
    gameUrl,
    mentionRoleId,
    expiresAt,
    expiryEnabled: draft.expiryEnabled,
  });
  store.addParticipant(postId, draft.userId);
  const post = store.getPartyPost(postId);

  let message;
  try {
    message = await interaction.channel.send({
      content: buildPartyPostContent(post) || undefined,
      embeds: [buildPartyEmbed(post, store.listParticipants(post.id))],
      components: buildPartyButtons(post),
      allowedMentions: mentionRoleId
        ? { parse: [], roles: [mentionRoleId] }
        : { parse: [] },
    });
  } catch (error) {
    store.markPostStatus(postId, "deleted");
    throw error;
  }
  store.attachMessage(postId, message.id);
  createDrafts.delete(draft.id);

  void updateGameThumbnail(postId);
  return post;
}

async function updateGuildSettings(interaction) {
  if (!isGuildManager(interaction.member)) {
    await replyEphemeral(interaction, "서버 관리자만 설정을 변경할 수 있습니다.");
    return;
  }

  const guildId = interaction.guildId;
  const subcommand = interaction.options.getSubcommand();

  if (subcommand === "보기") {
    await replyEphemeral(interaction, renderSettings(guildId));
    return;
  }

  if (subcommand === "허용채널추가") {
    const channel = interaction.options.getChannel("채널", true);
    store.addAllowedChannel(guildId, channel.id);
    await replyEphemeral(interaction, `${channel} 채널을 허용했습니다.`);
    return;
  }

  if (subcommand === "허용채널제거") {
    const channel = interaction.options.getChannel("채널", true);
    store.removeAllowedChannel(guildId, channel.id);
    await replyEphemeral(interaction, `${channel} 채널을 제거했습니다.`);
    return;
  }

  if (subcommand === "생성역할추가") {
    const role = interaction.options.getRole("역할", true);
    store.addCreatorRole(guildId, role.id);
    await replyEphemeral(interaction, `${role} 역할을 허용했습니다.`);
    return;
  }

  if (subcommand === "생성역할제거") {
    const role = interaction.options.getRole("역할", true);
    store.removeCreatorRole(guildId, role.id);
    await replyEphemeral(interaction, `${role} 역할을 제거했습니다.`);
    return;
  }

  if (subcommand === "멘션역할추가") {
    const role = interaction.options.getRole("역할", true);
    store.addMentionRole(guildId, role.id);
    await replyEphemeral(interaction, `${role} 역할의 멘션을 허용했습니다.`);
    return;
  }

  if (subcommand === "멘션역할제거") {
    const role = interaction.options.getRole("역할", true);
    store.removeMentionRole(guildId, role.id);
    await replyEphemeral(interaction, `${role} 역할을 멘션 가능 목록에서 제거했습니다.`);
    return;
  }

  if (subcommand === "자동삭제") {
    const enabled = interaction.options.getBoolean("사용", true);
    store.setSetting(guildId, "auto_delete", enabled);
    await replyEphemeral(interaction, `자동 삭제를 ${enabled ? "켰습니다" : "껐습니다"}.`);
    return;
  }

  if (subcommand === "dm알림") {
    const enabled = interaction.options.getBoolean("사용", true);
    store.setSetting(guildId, "dm_notifications", enabled);
    await replyEphemeral(interaction, `DM 알림을 ${enabled ? "켰습니다" : "껐습니다"}.`);
  }
}

async function handleButton(interaction) {
  const [scope, action, postIdText, extraText] = interaction.customId.split(":");
  if (scope !== "party") return;

  const postId = Number(postIdText);
  const post = store.getPartyPost(postId);
  if (!post || post.status !== "active") {
    await replyEphemeral(interaction, "이미 종료된 모집입니다.");
    return;
  }

  if (action === "expiry_delete") {
    await deletePostFromExpiryReminder(interaction, post);
    return;
  }

  if (action === "expiry_extend") {
    await extendPostFromExpiryReminder(interaction, post, Number(extraText));
    return;
  }

  if (action === "join") {
    await toggleParticipant(interaction, post);
    return;
  }

  if (!canManagePost(interaction.member, post)) {
    await replyEphemeral(interaction, "모집 작성자 또는 서버 관리자만 사용할 수 있습니다.");
    return;
  }

  if (action === "edit") {
    await interaction.showModal(buildEditModal(post));
    return;
  }

  if (action === "cancel") {
    await interaction.showModal(buildRecruitmentCancelModal(post.id));
    return;
  }

  if (action === "delete") {
    await deferEphemeral(interaction);
    await sendPartyThreadMessage(post, `${interaction.user}님이 모집글을 삭제했습니다.`);
    store.markPostStatus(post.id, "deleted");
    await safeDeleteMessage(post);
    await editEphemeral(interaction, "모집글을 삭제했습니다.");
  }
}

async function deletePostFromExpiryReminder(interaction, post) {
  if (interaction.user.id !== post.authorId) {
    await replyEphemeral(interaction, "모집 작성자만 사용할 수 있습니다.");
    return;
  }

  store.markPostStatus(post.id, "deleted");
  await safeDeleteMessage(post);
  await interaction.update({
    content: `파티 모집 "${post.topic}"을 지금 삭제했습니다.`,
    components: [],
  });
}

async function extendPostFromExpiryReminder(interaction, post, days) {
  if (interaction.user.id !== post.authorId) {
    await replyEphemeral(interaction, "모집 작성자만 사용할 수 있습니다.");
    return;
  }

  if (![1, 3, 7].includes(days)) {
    await replyEphemeral(interaction, "연장 기간을 확인해 주세요.");
    return;
  }

  const baseTime = Math.max(post.expiresAt, Date.now());
  const expiresAt = baseTime + days * 24 * 60 * 60 * 1000;
  store.updatePostExpiry(post.id, expiresAt);
  await refreshPartyMessage(post.id);
  await sendPartyThreadMessage(post, `${interaction.user}님이 모집글 유지기한을 ${days}일 연장했습니다.`);
  await interaction.update({
    content: `파티 모집 "${post.topic}"의 유지기한을 ${days}일 연장했습니다.\n새 유지기한: <t:${Math.floor(expiresAt / 1000)}:R>`,
    components: [],
  });
}

async function handleSelectMenu(interaction) {
  const [scope, action, draftId, pageText] = interaction.customId.split(":");
  if (scope !== "party" || !["create_retention", "create_mention"].includes(action)) return;

  const draft = getOwnedCreateDraft(interaction, draftId);
  if (!draft) {
    await replyEphemeral(interaction, "파티 모집 생성 정보가 만료되었습니다. 다시 실행해 주세요.");
    return;
  }

  if (action === "create_retention") {
    const retentionDays = Number(interaction.values[0]);
    if (![1, 3, 7].includes(retentionDays)) {
      await replyEphemeral(interaction, "유지기한을 다시 선택해 주세요.");
      return;
    }
    draft.retentionDays = retentionDays;
    await interaction.showModal(buildCreateModal(draftId));
    return;
  } else {
    const selectedValue = interaction.values[0];
    if (selectedValue.startsWith("page:")) {
      await interaction.update({
        content: buildCreateSetupPrompt(draft),
        components: buildCreateSetupComponents(
          draftId,
          getMentionRoleOptions(interaction),
          { ...draft, page: Number(selectedValue.slice(5)) },
        ),
      });
      return;
    }
    const mentionRoleId = selectedValue === "none" ? null : selectedValue;
    const mentionRoles = getMentionRoleOptions(interaction);
    if (mentionRoleId && !mentionRoles.some((role) => role.id === mentionRoleId)) {
      await replyEphemeral(interaction, "이 역할은 모집글에서 멘션할 수 없습니다.");
      return;
    }
    draft.mentionRoleId = mentionRoleId;
    if (!draft.expiryEnabled) {
      await interaction.showModal(buildCreateModal(draftId));
      return;
    }
  }

  await interaction.update({
    content: buildCreateSetupPrompt(draft),
    components: buildCreateSetupComponents(
      draftId,
      getMentionRoleOptions(interaction),
      { ...draft, page: Number(pageText) || 0 },
    ),
  });
}

async function toggleParticipant(interaction, post) {
  if (interaction.user.id === post.authorId) {
    await replyEphemeral(interaction, "모집 작성자는 참가를 취소할 수 없습니다.");
    return;
  }

  const participant = store.getParticipant(post.id, interaction.user.id);
  if (participant) {
    if (Date.now() - participant.joinedAt <= PARTICIPANT_CANCEL_REASON_GRACE_MS) {
      await leaveParticipant(interaction, post, "");
      return;
    }
    await interaction.showModal(buildLeaveModal(post.id));
    return;
  }

  if (post.expiryEnabled && Date.now() >= post.expiresAt) {
    await replyEphemeral(interaction, "게시 유지기한이 지나 더 이상 참가할 수 없습니다.");
    return;
  }

  store.addParticipant(post.id, interaction.user.id);
  await refreshPartyMessage(post.id);
  await sendPartyThreadMessage(post, `${interaction.user}님이 참가했습니다.`);
  await replyEphemeral(interaction, "참가 처리했습니다.");
  await notifyAuthor(
    post,
    buildJoinDmMessage(post, interaction.user.id),
  );
}

async function handleModal(interaction) {
  const [scope, action, postIdText] = interaction.customId.split(":");
  if (scope !== "party") return;

  if (action === "create_modal") {
    await submitPostCreate(interaction, postIdText);
    return;
  }

  const post = store.getPartyPost(Number(postIdText));
  if (!post || post.status !== "active") {
    await replyEphemeral(interaction, "이미 종료된 모집입니다.");
    return;
  }

  if (action === "leave_modal") {
    await submitParticipantLeave(interaction, post);
    return;
  }

  if (!canManagePost(interaction.member, post)) {
    await replyEphemeral(interaction, "모집 작성자 또는 서버 관리자만 사용할 수 있습니다.");
    return;
  }

  if (action === "edit_modal") {
    await submitPostEdit(interaction, post);
    return;
  }

  if (action === "cancel_modal") {
    await submitRecruitmentCancel(interaction, post);
  }
}

async function submitParticipantLeave(interaction, post) {
  const reason = interaction.fields.getTextInputValue("reason").trim();
  await leaveParticipant(interaction, post, reason);
}

async function leaveParticipant(interaction, post, reason) {
  if (!store.isParticipant(post.id, interaction.user.id)) {
    await replyEphemeral(interaction, "현재 참가 상태가 아닙니다.");
    return;
  }

  store.removeParticipant(post.id, interaction.user.id, reason);
  await refreshPartyMessage(post.id);
  await replyEphemeral(interaction, "참가를 취소했습니다.");
  await sendPartyThreadMessage(
    post,
    reason
      ? `${interaction.user}님이 참가를 취소했습니다.\n사유: ${reason}`
      : `${interaction.user}님이 참가를 취소했습니다.`,
  );
  await notifyAuthor(
    post,
    buildParticipantLeaveDmMessage(post, interaction.user.id, reason),
  );
}

async function submitPostEdit(interaction, post) {
  const topic = interaction.fields.getTextInputValue("topic").trim();
  const capacityText = interaction.fields.getTextInputValue("capacity").trim();
  const eventTime = interaction.fields.getTextInputValue("event_time").trim();
  const description = interaction.fields.getTextInputValue("description").trim();
  const gameUrl = normalizeGameUrl(interaction.fields.getTextInputValue("game_url").trim());
  const capacity = Number.parseInt(capacityText, 10);

  if (!topic || !eventTime || !Number.isInteger(capacity) || capacity < 1 || capacity > 999) {
    await replyEphemeral(interaction, "주제, 일시, 모집 인원을 확인해 주세요.");
    return;
  }
  if (interaction.fields.getTextInputValue("game_url").trim() && !gameUrl) {
    await replyEphemeral(interaction, "게임 소개 URL은 웹 주소로 입력해 주세요.");
    return;
  }

  store.updatePartyPost(post.id, { topic, capacity, eventTime, description, gameUrl, gameThumbnailUrl: null });
  await refreshPartyMessage(post.id);
  await sendPartyThreadMessage(post, `${interaction.user}님이 모집글을 수정했습니다.`);
  await replyEphemeral(interaction, "모집글을 수정했습니다.");
  void updateGameThumbnail(post.id);
}

async function submitRecruitmentCancel(interaction, post) {
  const reason = interaction.fields.getTextInputValue("reason").trim();
  const participants = store.listParticipants(post.id);

  await deferEphemeral(interaction);
  store.addCancellation(post.id, interaction.user.id, "recruitment_cancel", reason);
  await sendPartyThreadMessage(post, `${interaction.user}님이 모집을 취소했습니다.\n사유: ${reason}`);
  store.markPostStatus(post.id, "canceled");

  if (store.getSettings(post.guildId).dmNotificationsEnabled) {
    await Promise.all(
      participants.filter((participant) => participant.userId !== post.authorId).map((participant) =>
        safeDm(
          participant.userId,
          buildRecruitmentCancelDmMessage(post, reason),
        ),
      ),
    );
  }

  await safeDeleteMessage(post);
  await editEphemeral(interaction, "모집을 취소하고 참가 예정자에게 알림을 보냈습니다.");
}

async function refreshPartyMessage(postId) {
  const post = store.getPartyPost(postId);
  if (!post?.messageId) return;

  const channel = await client.channels.fetch(post.channelId).catch(() => null);
  const message = await channel?.messages.fetch(post.messageId).catch(() => null);
  if (!message) return;

  const participants = store.listParticipants(post.id);
  await message.edit({
    content: buildPartyPostContent(post) || null,
    embeds: [buildPartyEmbed(post, participants)],
    components: buildPartyButtons(post),
    allowedMentions: { parse: [] },
  });
}

async function updateGameThumbnail(postId) {
  const post = store.getPartyPost(postId);
  if (!post?.gameUrl) return;

  const thumbnailUrl = getYouTubeThumbnail(post.gameUrl) ?? await fetchOpenGraphImage(post.gameUrl);
  const currentPost = store.getPartyPost(postId);
  if (!thumbnailUrl || currentPost?.gameUrl !== post.gameUrl) return;

  store.updateGameThumbnail(postId, thumbnailUrl);
  await refreshPartyMessage(postId);
}

function normalizeGameUrl(value) {
  if (!value) return null;

  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

async function sendPartyThreadMessage(post, content) {
  const thread = await ensurePartyThread(post);
  await thread?.send(content).catch(() => null);
}

async function ensurePartyThread(post) {
  if (post.threadId) {
    const thread = await client.channels.fetch(post.threadId).catch(() => null);
    if (thread) {
      if (thread.archived) {
        await thread.setArchived(false).catch(() => null);
      }
      return thread;
    }
  }

  if (!post.messageId) return null;

  const channel = await client.channels.fetch(post.channelId).catch(() => null);
  const message = await channel?.messages.fetch(post.messageId).catch(() => null);
  if (!message) return null;

  return createPartyThread(message, post);
}

async function createPartyThread(message, post) {
  const existingThread = message.thread || null;
  if (existingThread) {
    store.attachThread(post.id, existingThread.id);
    return existingThread;
  }

  const thread = await message
    .startThread({
      name: buildPartyThreadName(post),
      autoArchiveDuration: 1440,
    })
    .catch(() => null);

  if (thread) {
    store.attachThread(post.id, thread.id);
    await deleteThreadCreatedSystemMessage(message.channel, thread);
  }

  return thread;
}

async function deleteThreadCreatedSystemMessage(channel, thread) {
  const messages = await channel.messages.fetch({ limit: 10 }).catch(() => null);
  const systemMessage = messages?.find((message) => {
    return (
      message.type === MessageType.ThreadCreated &&
      message.createdTimestamp >= thread.createdTimestamp - 5_000 &&
      (!message.thread || message.thread.id === thread.id)
    );
  });

  await systemMessage?.delete().catch(() => null);
}

function buildPartyThreadName(post) {
  const name = post.topic.replace(/\s+/g, " ").trim();
  return name.slice(0, 100);
}

async function processExpiryJobs() {
  await closeMissingPosts();
  await sendExpiryReminderDms();
  await deleteExpiredPosts();
}

async function closeMissingPosts() {
  const activePosts = store.listActivePosts();

  for (const post of activePosts) {
    const channel = await client.channels.fetch(post.channelId).catch(() => null);
    const message = await channel?.messages.fetch(post.messageId).catch(() => null);

    if (!message) {
      store.markPostStatus(post.id, "deleted");
    }
  }
}

async function sendExpiryReminderDms() {
  const posts = store.listPostsExpiringSoon(EXPIRY_WARNING_WINDOW_MS);

  for (const post of posts) {
    const settings = store.getSettings(post.guildId);
    if (!settings.autoDeleteEnabled || !settings.dmNotificationsEnabled) continue;

    const sent = await safeDm(post.authorId, {
      content: buildExpiryReminderDmMessage(post),
      components: buildExpiryReminderButtons(post.id),
    });

    if (sent) {
      store.markExpiryReminderSent(post.id);
    }
  }
}

async function deleteExpiredPosts() {
  const expiredPosts = store.listExpiredPosts();

  for (const post of expiredPosts) {
    const settings = store.getSettings(post.guildId);
    if (!settings.autoDeleteEnabled) continue;

    store.markPostStatus(post.id, "expired");
    await safeDeleteMessage(post);
    if (settings.dmNotificationsEnabled) {
      await safeDm(
        post.authorId,
        buildExpiryDmMessage(post),
      );
    }
  }
}

async function safeDeleteMessage(post) {
  const channel = await client.channels.fetch(post.channelId).catch(() => null);
  const message = await channel?.messages.fetch(post.messageId).catch(() => null);
  await message?.delete().catch(() => null);
}

async function notifyAuthor(post, content) {
  if (!store.getSettings(post.guildId).dmNotificationsEnabled) return;
  await safeDm(post.authorId, content);
}

async function safeDm(userId, content) {
  const user = await client.users.fetch(userId).catch(() => null);
  if (!user) return false;
  const message = await user.send(content).catch(() => null);
  return Boolean(message);
}

function buildJoinDmMessage(post, userId) {
  return `[${post.topic}] 새 참가자: <@${userId}>`;
}

function buildParticipantLeaveDmMessage(post, userId, reason) {
  const message = `[${post.topic}] 참가 취소: <@${userId}>`;
  return reason ? `${message}\n사유: ${reason}` : message;
}

function buildRecruitmentCancelDmMessage(post, reason) {
  return `[${post.topic}] 모집 취소\n사유: ${reason}`;
}

function buildExpiryDmMessage(post) {
  return `[${post.topic}] 유지기한 만료로 삭제됨`;
}

function buildExpiryReminderDmMessage(post) {
  return `[${post.topic}] 모집이 12시간 뒤 종료됩니다.`;
}

function createDraft(interaction) {
  cleanupCreateDrafts();
  const draftId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const settings = store.getSettings(interaction.guildId);
  createDrafts.set(draftId, {
    id: draftId,
    userId: interaction.user.id,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    expiryEnabled: settings.autoDeleteEnabled,
    retentionDays: null,
    mentionRoleId: null,
    sourceInteraction: interaction,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });
  return draftId;
}

function buildCreateSetupPrompt(draft) {
  return draft.expiryEnabled
    ? "멘션 역할을 선택한 뒤 게시 유지기한을 선택해 주세요."
    : "멘션 역할을 선택해 주세요.";
}

function getOwnedCreateDraft(interaction, draftId) {
  const draft = getCreateDraft(draftId);
  if (!draft || draft.userId !== interaction.user.id || draft.channelId !== interaction.channelId) {
    return null;
  }
  return draft;
}

function buildPartyPostContent(post) {
  if (post.mentionRoleId) return `<@&${post.mentionRoleId}>`;
  return post.postMessage || "";
}

function getMentionRoleOptions(interaction) {
  const allowedRoleIds = store.listMentionRoles(interaction.guildId);
  return [...interaction.guild.roles.cache.values()]
    .filter((role) =>
      role.id !== interaction.guildId &&
      !role.managed &&
      (allowedRoleIds.length === 0 || allowedRoleIds.includes(role.id)),
    )
    .sort((left, right) => right.position - left.position)
    .map((role) => ({ id: role.id, name: role.name }));
}

function getCreateDraft(draftId) {
  const draft = createDrafts.get(draftId);
  if (!draft) return null;
  if (draft.expiresAt < Date.now()) {
    createDrafts.delete(draftId);
    return null;
  }
  return draft;
}

function cleanupCreateDrafts() {
  const now = Date.now();
  for (const [draftId, draft] of createDrafts.entries()) {
    if (draft.expiresAt < now) {
      createDrafts.delete(draftId);
    }
  }
}

function canCreateInChannel(guildId, channelId) {
  const allowedChannels = store.listAllowedChannels(guildId);
  return allowedChannels.length === 0 || allowedChannels.includes(channelId);
}

function canMemberCreate(guildId, member) {
  if (isGuildManager(member)) return true;

  const creatorRoles = store.listCreatorRoles(guildId);
  if (creatorRoles.length === 0) return true;

  return creatorRoles.some((roleId) => member.roles.cache.has(roleId));
}

function canManagePost(member, post) {
  return member.user.id === post.authorId || isGuildManager(member);
}

function isGuildManager(member) {
  return (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageGuild)
  );
}

function renderSettings(guildId) {
  const settings = store.getSettings(guildId);
  const channels = store.listAllowedChannels(guildId);
  const roles = store.listCreatorRoles(guildId);
  const mentionRoles = store.listMentionRoles(guildId);

  return [
    `자동 삭제: ${settings.autoDeleteEnabled ? "켜짐" : "꺼짐"}`,
    `DM 알림: ${settings.dmNotificationsEnabled ? "켜짐" : "꺼짐"}`,
    `허용 채널: ${channels.length ? channels.map((id) => `<#${id}>`).join(", ") : "제한 없음"}`,
    `생성 가능 역할: ${roles.length ? roles.map((id) => `<@&${id}>`).join(", ") : "제한 없음"}`,
    `멘션 가능 역할: ${mentionRoles.length ? mentionRoles.map((id) => `<@&${id}>`).join(", ") : "제한 없음"}`,
  ].join("\n");
}

async function safeInteractionReply(interaction, content) {
  if (interaction.replied || interaction.deferred) {
    const message = await interaction
      .followUp({ content: withAutoDeleteNotice(content), flags: MessageFlags.Ephemeral })
      .catch(() => null);
    scheduleDelete(() => message?.delete());
    return;
  }
  await replyEphemeral(interaction, content).catch(() => null);
}

async function replyEphemeral(interaction, content, options = {}) {
  const shouldDelete = options.deleteAfterMs !== null;
  await interaction.reply({
    content: shouldDelete ? withAutoDeleteNotice(content) : content,
    flags: MessageFlags.Ephemeral,
    components: options.components || [],
    withResponse: true,
  });
  if (shouldDelete) {
    scheduleDelete(() => interaction.deleteReply(), options.deleteAfterMs || EPHEMERAL_DELETE_MS);
  }
}

async function deferEphemeral(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
}

async function editEphemeral(interaction, content) {
  await interaction.editReply(withAutoDeleteNotice(content));
  scheduleDelete(() => interaction.deleteReply());
}

function withAutoDeleteNotice(content) {
  return `${content} ${AUTO_DELETE_NOTICE}`;
}

function scheduleDelete(deleteFn, delayMs = EPHEMERAL_DELETE_MS) {
  setTimeout(() => {
    deleteFn()?.catch(() => null);
  }, delayMs);
}

await client.login(config.token);
