import {
  Client,
  ActivityType,
  Events,
  GatewayIntentBits,
  MessageType,
  MessageFlags,
  Partials,
  RESTEvents,
} from "discord.js";
import { setTimeout as delay } from "node:timers/promises";
import { loadConfig, requireRuntimeConfig } from "./config.js";
import { Store } from "./database.js";
import { fetchOpenGraphImage } from "./open-graph.js";
import { getYouTubeThumbnail } from "./youtube.js";
import { createImageLoader } from "./image-fetch.js";
import { CoalescingTaskQueue, getPresentationSyncNeeds } from "./presentation-sync.js";
import {
  getDelayUntilNextUtcHour,
  INACTIVE_POST_SWEEP_UTC_HOUR,
  isInactiveThreadMessage,
} from "./inactivity.js";
import {
  CARD_RENDERER_VERSION,
  createPartyDisplayModel,
  renderPartyCard,
} from "./party-card.js";
import { buildThreadInfo } from "./thread-info.js";
import { getRecruitmentCloseRecipients } from "./party-policy.js";
import { getParticipantLabel } from "./participant-label.js";
import { parseScheduleText, SCHEDULE_TIME_ZONE } from "./gemini-schedule.js";
import { createWebhookLogger } from "./webhook-logger.js";
import { canManagePost, isGuildManager } from "./party-access.js";
import {
  buildGameStartNoticeMessages,
  GAME_START_NOTICE_WINDOW_MS,
} from "./game-start-notice.js";
import {
  formatScheduleConfirmation,
  SCHEDULE_TEXT_OPTION_NAME,
  validateScheduleCommand,
} from "./schedule-command.js";
import { buildPartyPostContent } from "./party-message.js";
import { createCalendarServer } from "./calendar-server.js";
import { setThreadMembership } from "./thread-membership.js";
import {
  buildCreateSetupComponents,
  buildCreateModal,
  buildEditModal,
  buildExpiryReminderButtons,
  buildLeaveModal,
  buildStandbyModal,
  buildPartyButtons,
  buildRecruitmentCloseDmComponents,
  buildRecruitmentCloseReasonModal,
  buildReviveRetentionComponents,
  buildThreadInfoButtons,
} from "./ui.js";

const config = loadConfig();
requireRuntimeConfig(config);
const webhookLogger = createWebhookLogger({ webhookUrl: config.discordWebhookUrl });

const store = new Store(config.databasePath);
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
  partials: [Partials.Channel, Partials.Message],
});
const calendarServer = createCalendarServer({
  store,
  port: config.httpPort,
  resolveTitle: async ({ scope, userId, serverId }) => {
    if (scope === "server") {
      const guild = client.guilds.cache.get(serverId)
        || await client.guilds.fetch(serverId).catch(() => null);
      return guild?.name || null;
    }

    const user = await client.users.fetch(userId).catch(() => null);
    return user?.globalName || user?.username || null;
  },
});
const createDrafts = new Map();
const presentationQueue = new CoalescingTaskQueue(async (postId, trace) => {
  const syncTrace = trace || createPartyActionTrace("presentation_sync", postId);
  try {
    return await synchronizePartyPresentation(postId, syncTrace);
  } finally {
    if (!trace) syncTrace.finish();
  }
});
const loadCoverImage = createImageLoader({ maxEntries: 64, ttlMs: 30 * 60 * 1000, concurrency: 3 });
const loadAvatarImage = createImageLoader({ maxEntries: 256, ttlMs: 60 * 60 * 1000, concurrency: 4 });
const EPHEMERAL_DELETE_MS = 10_000;
const EXPIRED_POST_CHECK_MS = 30 * 60 * 1000;
const PRESENTATION_RECONCILE_MS = 60 * 1000;
const INACTIVE_POST_SWEEP_BATCH_SIZE = 4;
const EXPIRY_WARNING_WINDOW_MS = 12 * 60 * 60 * 1000;
const PARTICIPANT_CANCEL_REASON_GRACE_MS = 5 * 60 * 1000;
const RECRUITMENT_CLOSE_DM_DELETE_MS = 5 * 60 * 1000;
const AUTO_DELETE_NOTICE = "(10초 뒤 삭제)";
let expiryJobInterval = null;
let presentationReconcileInterval = null;
let presentationReconcileRunning = false;
let inactivePostSweepTimer = null;
let shutdownPromise = null;

client.rest.on(RESTEvents.RateLimited, (data) => {
  console.warn("discord_rest_rate_limited", {
    method: data.method,
    route: data.route,
    majorParameter: data.majorParameter,
    global: data.global,
    retryAfterMs: data.retryAfter,
    sublimitMs: data.sublimitTimeout,
  });
});

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}.`);
  readyClient.user.setActivity(config.botStatus, { type: ActivityType.Playing });
  expiryJobInterval = setInterval(() => {
    void processExpiryJobs().catch((error) => console.error("expiry_jobs_failed", error));
  }, EXPIRED_POST_CHECK_MS);
  presentationReconcileInterval = setInterval(() => {
    void reconcilePartyPresentations().catch((error) => console.error("presentation_reconcile_failed", error));
  }, PRESENTATION_RECONCILE_MS);
  void processExpiryJobs().catch((error) => console.error("expiry_jobs_failed", error));
  void reconcilePartyPresentations().catch((error) => console.error("presentation_reconcile_failed", error));
  scheduleInactivePostSweep();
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

client.on(Events.MessageDelete, (message) => {
  store.markActivePostDeletedByMessage(message.id);
});

client.on(Events.MessageBulkDelete, (messages) => {
  for (const message of messages.values()) {
    store.markActivePostDeletedByMessage(message.id);
  }
});

process.once("SIGINT", () => requestShutdown("SIGINT"));
process.once("SIGTERM", () => requestShutdown("SIGTERM"));
process.once("SIGBREAK", () => requestShutdown("SIGBREAK"));

async function handleCommand(interaction) {
  if (!interaction.inGuild()) {
    await replyEphemeral(interaction, "서버 안에서만 사용할 수 있습니다.");
    return;
  }

  if (interaction.commandName === "모집") {
    await createPartyPost(interaction);
    return;
  }

  if (interaction.commandName === "일정") {
    await confirmSchedule(interaction);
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
  if (!draft || draft.userId !== interaction.user.id || draft.sourceChannelId !== interaction.channelId) {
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
  const confirmedSchedule = await tryParseInitialSchedule(eventTime, interaction, topic);
  await publishPartyPost(interaction, draft, {
    gameUrl,
    mentionRoleId: draft.mentionRoleId,
    confirmedStartAt: confirmedSchedule?.startAt ?? null,
    confirmedEndAt: confirmedSchedule?.endAt ?? null,
  });
  await draft.sourceInteraction.deleteReply().catch(() => null);
  await editEphemeral(
    interaction,
    confirmedSchedule
      ? "파티 모집글을 게시했습니다.\n확정 일정도 등록했습니다."
      : "파티 모집글을 게시했습니다.\n입력한 자유 일정으로 등록했습니다.",
  );
}

async function tryParseInitialSchedule(eventTime, interaction, recruitmentTitle) {
  if (!eventTime) return null;

  try {
    return await parseScheduleText(eventTime, {
      apiKey: config.geminiApiKey,
      model: config.geminiModel,
      requestedAt: new Date(interaction.createdTimestamp || Date.now()),
      timeZone: SCHEDULE_TIME_ZONE,
      logGeminiUsage: webhookLogger.logGeminiUsage,
      logContext: buildGeminiLogContext(interaction, recruitmentTitle),
    });
  } catch (error) {
    console.error("initial_schedule_confirmation_failed", {
      code: error?.code || error?.name || "unknown",
      status: error?.status,
    });
    return null;
  }
}

function buildGeminiLogContext(interaction, recruitmentTitle) {
  return {
    serverId: interaction.guildId || interaction.guild?.id || null,
    serverName: interaction.guild?.name || null,
    userId: interaction.user?.id || null,
    userName: interaction.member?.displayName
      || interaction.user?.globalName
      || interaction.user?.username
      || interaction.user?.tag
      || null,
    recruitmentTitle: recruitmentTitle || null,
  };
}

async function publishPartyPost(interaction, draft, additionalInfo = {}) {
  const { topic, capacity, eventTime, description } = draft.requiredInfo;
  const gameUrl = additionalInfo.gameUrl || "";
  const mentionRoleId = additionalInfo.mentionRoleId || null;
  const confirmedStartAt = additionalInfo.confirmedStartAt ?? null;
  const confirmedEndAt = additionalInfo.confirmedEndAt ?? null;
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
    confirmedStartAt,
    confirmedEndAt,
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
    const snapshot = store.getPartySnapshot(postId);
    const card = await buildPartyCard(snapshot);
    const targetChannel = draft.channelId === interaction.channelId
      ? interaction.channel
      : await client.channels.fetch(draft.channelId);
    message = await targetChannel.send({
      content: buildPartyPostContent(post) || undefined,
      files: [{ attachment: card.png, name: cardFileName(post, snapshot.post.contentRevision) }],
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
  store.markImageRevision(postId, store.getPartyPost(postId).contentRevision, CARD_RENDERER_VERSION);

  try {
    await refreshPartyPresentation(postId);
  } catch (error) {
    store.markPostStatus(postId, "deleted");
    const createdPost = store.getPartyPost(postId);
    const thread = createdPost.threadId
      ? await client.channels.fetch(createdPost.threadId).catch(() => null)
      : null;
    await thread?.delete().catch(() => null);
    const deleted = await safeDeleteMessage(createdPost);
    if (!deleted) await refreshPartyPresentationSafely(postId);
    throw error;
  }
  createDrafts.delete(draft.id);

  void updateGameThumbnail(postId).catch((error) => {
    store.recordSyncFailure(postId, "thumbnail", error);
    logPresentationError(store.getPartyPost(postId), "thumbnail", error);
  });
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

  if (subcommand === "유지기한") {
    const enabled = interaction.options.getBoolean("사용", true);
    store.setSetting(guildId, "expiry", enabled);
    await replyEphemeral(interaction, `유지기한 사용을 ${enabled ? "켰습니다" : "껐습니다"}.`);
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

  if (action === "close_reason") {
    if (!post) {
      await replyEphemeral(interaction, "모집글을 찾을 수 없습니다.");
      return;
    }
    if (interaction.user.id !== post.authorId) {
      await replyEphemeral(interaction, "모집 작성자만 마감 사유를 전달할 수 있습니다.");
      return;
    }
    if (!["closed", "deleted"].includes(post.status)) {
      await replyEphemeral(interaction, "아직 마감되지 않은 모집입니다.");
      return;
    }
    await interaction.showModal(buildRecruitmentCloseReasonModal(post.id));
    return;
  }

  if (action === "revive") {
    if (!post) {
      await replyEphemeral(interaction, "모집글을 찾을 수 없습니다.");
      return;
    }
    if (post.status !== "closed") {
      await replyEphemeral(interaction, "살릴 수 있는 마감 상태의 모집이 아닙니다.");
      return;
    }
    if (!canManagePost(interaction.member, post)) {
      await replyEphemeral(interaction, "모집 작성자 또는 서버 관리자만 사용할 수 있습니다.");
      return;
    }

    const settings = store.getSettings(post.guildId);
    if (settings.expiryEnabled) {
      await replyEphemeral(interaction, "새 게시 유지기한을 선택해 주세요.", {
        components: buildReviveRetentionComponents(post.id),
        deleteAfterMs: null,
      });
      return;
    }

    await reviveRecruitment(interaction, post, { expiryEnabled: false });
    return;
  }

  if (action === "repost") {
    if (!post) {
      await replyEphemeral(interaction, "모집글을 찾을 수 없습니다.");
      return;
    }
    const draftId = createDraft(interaction, {
      channelId: post.channelId,
      initialValues: {
        topic: post.topic,
        capacity: post.capacity,
        eventTime: post.eventTime,
        description: post.description,
        gameUrl: post.gameUrl,
      },
    });
    const draft = getCreateDraft(draftId);
    await replyEphemeral(interaction, buildCreateSetupPrompt(draft), {
      components: buildCreateSetupComponents(draftId, getMentionRoleOptions(interaction), draft),
      deleteAfterMs: null,
    });
    return;
  }

  if (action === "thread_delete") {
    if (!post) {
      await replyEphemeral(interaction, "모집글을 찾을 수 없습니다.");
      return;
    }
    if (!canManagePost(interaction.member, post)) {
      await replyEphemeral(interaction, "모집 작성자 또는 서버 관리자만 사용할 수 있습니다.");
      return;
    }
    await deferEphemeral(interaction);
    const deleted = await safeDeleteThread(post);
    await editEphemeral(interaction, deleted ? "스레드를 삭제했습니다." : "스레드를 삭제하지 못했습니다.");
    return;
  }

  if (action === "delete") {
    if (!post) {
      await replyEphemeral(interaction, "모집글을 찾을 수 없습니다.");
      return;
    }
    if (!canManagePost(interaction.member, post)) {
      await replyEphemeral(interaction, "모집 작성자 또는 서버 관리자만 사용할 수 있습니다.");
      return;
    }
    const trace = createPartyActionTrace("recruitment_delete", post.id);
    await trace.run("defer_interaction", () => deferEphemeral(interaction));
    await trace.run("thread_announcement", () =>
      sendPartyThreadMessage(post, `${interaction.user}님이 모집글을 삭제했습니다.`, trace));
    await trace.run("mark_post_deleted", () => store.markPostStatus(post.id, "deleted"));
    const deleted = await trace.run("delete_original_message", () => safeDeleteMessage(post, trace));
    if (deleted) {
      await trace.run("refresh_thread_info", () => refreshThreadInfoSafely(post.id, trace));
    } else {
      await trace.run("refresh_party_presentation_after_delete_failure", () =>
        refreshPartyPresentationSafely(post.id, trace));
    }
    await trace.run("complete_interaction", () => editEphemeral(interaction, "모집글을 삭제했습니다."));
    trace.finish({ originalMessageDeleted: deleted });
    return;
  }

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

  if (isPostClosed(post)) {
    await deferEphemeral(interaction);
    await refreshPartyPresentationSafely(post.id);
    await editEphemeral(interaction, "이미 종료된 모집입니다.");
    return;
  }

  if (action === "join") {
    await toggleParticipant(interaction, post);
    return;
  }

  if (action === "standby") {
    await toggleStandbyParticipant(interaction, post);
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

  if (action === "close" || action === "cancel") {
    await closeRecruitment(interaction, post);
    return;
  }

}

async function deletePostFromExpiryReminder(interaction, post) {
  if (interaction.user.id !== post.authorId) {
    await replyEphemeral(interaction, "모집 작성자만 사용할 수 있습니다.");
    return;
  }

  await interaction.deferUpdate();
  store.markPostStatus(post.id, "deleted");
  const deleted = await safeDeleteMessage(post);
  if (deleted) {
    await refreshThreadInfoSafely(post.id);
  } else {
    await refreshPartyPresentationSafely(post.id);
  }
  await interaction.editReply({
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

  await interaction.deferUpdate();
  const baseTime = Math.max(post.expiresAt, Date.now());
  const expiresAt = baseTime + days * 24 * 60 * 60 * 1000;
  store.updatePostExpiry(post.id, expiresAt);
  await refreshPartyPresentationSafely(post.id);
  await sendPartyThreadMessage(post, `${interaction.user}님이 모집글 유지기한을 ${days}일 연장했습니다.`);
  await interaction.editReply({
    content: `파티 모집 "${post.topic}"의 유지기한을 ${days}일 연장했습니다.\n새 유지기한: <t:${Math.floor(expiresAt / 1000)}:R>`,
    components: [],
  });
}

async function reviveRecruitment(interaction, post, {
  expiryEnabled,
  retentionDays = null,
  updateOriginal = false,
}) {
  if (expiryEnabled && ![1, 3, 7].includes(retentionDays)) {
    await replyEphemeral(interaction, "유지기한을 다시 선택해 주세요.");
    return;
  }

  if (updateOriginal) {
    await interaction.deferUpdate();
  } else {
    await deferEphemeral(interaction);
  }

  const expiresAt = expiryEnabled
    ? Date.now() + retentionDays * 24 * 60 * 60 * 1000
    : 0;
  if (!post.messageId) {
    await finishReviveInteraction(interaction, "기존 모집 메시지를 찾을 수 없어 모집을 살리지 못했습니다.", updateOriginal);
    return;
  }
  const reactivated = store.reactivateClosedPost(post.id, { expiryEnabled, expiresAt });
  if (!reactivated) {
    await finishReviveInteraction(interaction, "이미 모집 상태가 변경되었습니다.", updateOriginal);
    return;
  }

  await refreshPartyPresentationSafely(post.id);
  const currentPost = store.getPartyPost(post.id);
  if (!currentPost || currentPost.status !== "active") {
    if (currentPost) await refreshThreadInfoSafely(currentPost.id);
    await finishReviveInteraction(
      interaction,
      "기존 모집 메시지를 찾을 수 없어 모집을 살리지 못했습니다.",
      updateOriginal,
    );
    return;
  }

  await sendPartyThreadMessage(currentPost, `${interaction.user}님이 모집을 다시 열었습니다.`);
  const content = expiryEnabled
    ? `모집을 다시 열었습니다.\n새 유지기한: <t:${Math.floor(expiresAt / 1000)}:R>`
    : "모집을 다시 열었습니다.";
  await finishReviveInteraction(interaction, content, updateOriginal);
}

async function finishReviveInteraction(interaction, content, updateOriginal) {
  if (!updateOriginal) {
    await editEphemeral(interaction, content);
    return;
  }

  try {
    await interaction.editReply({
      content: withAutoDeleteNotice(content),
      components: [],
    });
  } catch (error) {
    if (!isDiscordMissingResource(error)) throw error;
    return;
  }
  scheduleDelete(() => interaction.deleteReply());
}

async function handleSelectMenu(interaction) {
  const [scope, action, targetId, pageText] = interaction.customId.split(":");
  if (scope !== "party") return;

  if (action === "revive_retention") {
    const post = store.getPartyPost(Number(targetId));
    if (!post) {
      await replyEphemeral(interaction, "모집글을 찾을 수 없습니다.");
      return;
    }
    if (post.status !== "closed") {
      await replyEphemeral(interaction, "살릴 수 있는 마감 상태의 모집이 아닙니다.");
      return;
    }
    if (!canManagePost(interaction.member, post)) {
      await replyEphemeral(interaction, "모집 작성자 또는 서버 관리자만 사용할 수 있습니다.");
      return;
    }

    const retentionDays = Number(interaction.values[0]);
    if (![1, 3, 7].includes(retentionDays)) {
      await replyEphemeral(interaction, "유지기한을 다시 선택해 주세요.");
      return;
    }

    const settings = store.getSettings(post.guildId);
    await reviveRecruitment(interaction, post, {
      expiryEnabled: settings.expiryEnabled,
      retentionDays,
      updateOriginal: true,
    });
    return;
  }

  if (!["create_retention", "create_mention"].includes(action)) return;

  const draftId = targetId;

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
    await interaction.showModal(buildCreateModal(draftId, draft.initialValues));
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
      await interaction.showModal(buildCreateModal(draftId, draft.initialValues));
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
  if (participant?.participantType === "standby") {
    await deferEphemeral(interaction);
    const changed = store.setParticipantType(post.id, interaction.user.id, "regular");
    if (!changed) {
      await editEphemeral(interaction, "참가 상태가 이미 변경되었습니다.");
      return;
    }
    const threadMembershipSynced = await syncParticipantThreadMembership(
      post,
      interaction.user.id,
      true,
    );
    await refreshPartyPresentationSafely(post.id);
    await sendPartyThreadMessage(post, `${getParticipantLabel(interaction)}님이 깍두기에서 본 참가로 전환했습니다.`);
    await editEphemeral(
      interaction,
      threadMembershipSynced
        ? "본 참가로 전환했습니다."
        : "본 참가로 전환했습니다. 스레드 참여 처리에 실패했습니다. 잠시 후 다시 시도해 주세요.",
    );
    await notifyAuthor(post, buildParticipantPromotionDmMessage(post, interaction.user.id));
    return;
  }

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

  await deferEphemeral(interaction);
  store.addParticipant(post.id, interaction.user.id);
  const threadMembershipSynced = await syncParticipantThreadMembership(
    post,
    interaction.user.id,
    true,
  );
  await refreshPartyPresentationSafely(post.id);
  await sendPartyThreadMessage(post, `${getParticipantLabel(interaction)}님이 참가했습니다.`);
  await editEphemeral(
    interaction,
    threadMembershipSynced
      ? "참가 처리했습니다."
      : "참가 처리했습니다. 스레드 참여 처리에 실패했습니다. 잠시 후 다시 시도해 주세요.",
  );
  await notifyAuthor(
    post,
    buildJoinDmMessage(post, interaction.user.id),
  );
}

async function toggleStandbyParticipant(interaction, post) {
  if (interaction.user.id === post.authorId) {
    await replyEphemeral(interaction, "모집 작성자는 참가 상태를 변경할 수 없습니다.");
    return;
  }

  const participant = store.getParticipant(post.id, interaction.user.id);
  if (participant?.participantType === "regular") {
    await interaction.showModal(buildStandbyModal(post.id));
    return;
  }

  if (participant?.participantType === "standby") {
    await deferEphemeral(interaction);
    store.removeParticipant(post.id, interaction.user.id, "", "standby_leave");
    await refreshPartyPresentationSafely(post.id);
    await sendPartyThreadMessage(post, `${getParticipantLabel(interaction)}님이 깍두기 참가를 취소했습니다.`);
    await editEphemeral(interaction, "깍두기 참가를 취소했습니다.");
    await notifyAuthor(post, buildStandbyLeaveDmMessage(post, interaction.user.id));
    return;
  }

  if (post.expiryEnabled && Date.now() >= post.expiresAt) {
    await replyEphemeral(interaction, "게시 유지기한이 지나 더 이상 깍두기 참가를 신청할 수 없습니다.");
    return;
  }

  await deferEphemeral(interaction);
  store.addParticipant(post.id, interaction.user.id, "standby");
  await refreshPartyPresentationSafely(post.id);
  await sendPartyThreadMessage(post, `${getParticipantLabel(interaction)}님이 깍두기로 참가했습니다.`);
  await editEphemeral(interaction, "깍두기 참가 처리했습니다.");
  await notifyAuthor(post, buildStandbyJoinDmMessage(post, interaction.user.id));
}

async function handleModal(interaction) {
  const [scope, action, postIdText] = interaction.customId.split(":");
  if (scope !== "party") return;

  if (action === "create_modal") {
    await submitPostCreate(interaction, postIdText);
    return;
  }

  const post = store.getPartyPost(Number(postIdText));
  if (action === "close_reason_modal") {
    await submitRecruitmentCloseReason(interaction, post);
    return;
  }

  if (!post || isPostClosed(post)) {
    if (!post) {
      await replyEphemeral(interaction, "이미 종료된 모집입니다.");
      return;
    }
    await deferEphemeral(interaction);
    await refreshPartyPresentationSafely(post.id);
    await editEphemeral(interaction, "이미 종료된 모집입니다.");
    return;
  }

  if (action === "leave_modal") {
    await submitParticipantLeave(interaction, post);
    return;
  }

  if (action === "standby_modal") {
    await submitParticipantStandby(interaction, post);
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

}

async function confirmSchedule(interaction) {
  const text = interaction.options.getString(SCHEDULE_TEXT_OPTION_NAME)?.trim() || "";
  const post = store.getPartyPostByThread(interaction.channelId);
  const validationError = validateScheduleCommand({
    text,
    channelId: interaction.channelId,
    post,
    member: interaction.member,
  });
  if (validationError) {
    await replyEphemeral(interaction, validationError);
    return;
  }

  await deferEphemeral(interaction);
  try {
    const schedule = await parseScheduleText(text, {
      apiKey: config.geminiApiKey,
      model: config.geminiModel,
      requestedAt: new Date(interaction.createdTimestamp || Date.now()),
      timeZone: SCHEDULE_TIME_ZONE,
      logGeminiUsage: webhookLogger.logGeminiUsage,
      logContext: buildGeminiLogContext(interaction, post.topic),
    });
    store.setConfirmedSchedule(post.id, schedule.startAt, schedule.endAt);
    await refreshPartyPresentationSafely(post.id);
    await editEphemeral(
      interaction,
      formatScheduleConfirmation(schedule.startAt, schedule.endAt),
    );
  } catch (error) {
    console.error("schedule_confirmation_failed", {
      postId: post.id,
      code: error?.code || error?.name || "unknown",
      status: error?.status,
    });
    await editEphemeral(interaction, "일정을 해석하지 못했습니다. 날짜와 시간을 포함해 다시 시도해 주세요.");
  }
}

async function submitParticipantLeave(interaction, post) {
  const reason = interaction.fields.getTextInputValue("reason").trim();
  await leaveParticipant(interaction, post, reason);
}

async function submitParticipantStandby(interaction, post) {
  if (interaction.user.id === post.authorId) {
    await replyEphemeral(interaction, "모집 작성자는 참가 상태를 변경할 수 없습니다.");
    return;
  }
  const reason = interaction.fields.getTextInputValue("reason").trim();
  if (!reason) {
    await replyEphemeral(interaction, "깍두기 전환 사유를 입력해 주세요.");
    return;
  }
  const participant = store.getParticipant(post.id, interaction.user.id);
  if (participant?.participantType !== "regular") {
    await replyEphemeral(interaction, "현재 본 참가 상태가 아닙니다.");
    return;
  }

  await deferEphemeral(interaction);
  const changed = store.setParticipantType(post.id, interaction.user.id, "standby", reason);
  if (!changed) {
    await editEphemeral(interaction, "참가 상태가 이미 변경되었습니다.");
    return;
  }
  await syncParticipantThreadMembership(post, interaction.user.id, false);
  await refreshPartyPresentationSafely(post.id);
  await sendPartyThreadMessage(
    post,
    `${getParticipantLabel(interaction)}님이 본 참가에서 깍두기로 전환했습니다.\n사유: ${reason}`,
  );
  await editEphemeral(interaction, "깍두기로 전환했습니다.");
  await notifyAuthor(post, buildParticipantStandbyDmMessage(post, interaction.user.id, reason));
}

async function leaveParticipant(interaction, post, reason) {
  if (!store.isParticipant(post.id, interaction.user.id)) {
    await replyEphemeral(interaction, "현재 참가 상태가 아닙니다.");
    return;
  }

  await deferEphemeral(interaction);
  store.removeParticipant(post.id, interaction.user.id, reason);
  const threadMembershipSynced = await syncParticipantThreadMembership(
    post,
    interaction.user.id,
    false,
  );
  await refreshPartyPresentationSafely(post.id);
  await editEphemeral(
    interaction,
    threadMembershipSynced
      ? "참가를 취소했습니다."
      : "참가를 취소했습니다. 스레드 나가기 처리에 실패했습니다. 잠시 후 다시 시도해 주세요.",
  );
  await sendPartyThreadMessage(
    post,
    reason
      ? `${getParticipantLabel(interaction)}님이 참가를 취소했습니다.\n사유: ${reason}`
      : `${getParticipantLabel(interaction)}님이 참가를 취소했습니다.`,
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

  await deferEphemeral(interaction);
  store.updatePartyPost(post.id, { topic, capacity, eventTime, description, gameUrl, gameThumbnailUrl: null });
  await refreshPartyPresentationSafely(post.id);
  await sendPartyThreadMessage(post, `${interaction.user}님이 모집글을 수정했습니다.`);
  await editEphemeral(interaction, "모집글을 수정했습니다.");
  void updateGameThumbnail(post.id).catch((error) => {
    store.recordSyncFailure(post.id, "thumbnail", error);
    logPresentationError(store.getPartyPost(post.id), "thumbnail", error);
  });
}

async function closeRecruitment(interaction, post) {
  const trace = createPartyActionTrace("recruitment_close", post.id);
  const participants = await trace.run("read_participants", () => store.listParticipants(post.id));
  const recipients = await trace.run("select_close_recipients", () =>
    getRecruitmentCloseRecipients(participants, post.authorId));

  await trace.run("defer_interaction", () => deferEphemeral(interaction));
  await trace.run("write_close_cancellation", () =>
    store.addCancellation(post.id, interaction.user.id, "recruitment_close", ""));
  await trace.run("mark_post_closed", () => store.markPostStatus(post.id, "closed"));
  await trace.run("thread_announcement", () =>
    sendPartyThreadMessage(post, `${interaction.user}님이 모집을 마감했습니다.`, trace));

  const settings = await trace.run("read_guild_settings", () => store.getSettings(post.guildId));
  const deleted = settings.autoDeleteEnabled
    ? await trace.run("delete_original_message", () => safeDeleteMessage(post, trace))
    : false;
  if (deleted) {
    await trace.run("mark_post_deleted", () => store.markPostStatus(post.id, "deleted"));
    await trace.run("refresh_thread_info", () => refreshThreadInfoSafely(post.id, trace));
  } else {
    await trace.run("refresh_party_presentation", () => refreshPartyPresentationSafely(post.id, trace));
  }

  const promptSent = recipients.length > 0 && settings.dmNotificationsEnabled
    ? await trace.run("send_close_prompt_dm", () => sendRecruitmentClosePrompt(post, trace))
    : false;
  await trace.run("complete_interaction", () => editEphemeral(
    interaction,
    promptSent
      ? "모집을 마감했습니다. 마감 사유 전달 여부를 DM으로 확인해 주세요."
      : "모집을 마감했습니다.",
  ));
  trace.finish({ autoDeleteEnabled: settings.autoDeleteEnabled, closePromptSent: promptSent });
}

function createPartyActionTrace(action, postId) {
  const startedAt = performance.now();
  let finished = false;
  let activeSteps = 0;
  let hadIssues = false;
  console.info("party_action_started", { action, postId });

  return {
    async run(step, operation) {
      const parentDepth = activeSteps;
      activeSteps += 1;
      const stepStartedAt = performance.now();
      try {
        const result = await operation();
        this.record(step, performance.now() - stepStartedAt, result === false ? "failed" : "ok");
        return result;
      } catch (error) {
        this.record(step, performance.now() - stepStartedAt, "error", {
          code: error?.code || error?.name || "unknown",
          status: error?.status ?? null,
        });
        if (parentDepth === 0) this.finish({ outcome: "error", failedStep: step });
        throw error;
      } finally {
        activeSteps -= 1;
      }
    },
    record(step, durationMs, outcome = "ok", details = {}) {
      if (outcome !== "ok") hadIssues = true;
      const log = outcome === "error" ? console.error : outcome === "failed" ? console.warn : console.info;
      log("party_action_step", {
        action,
        postId,
        step,
        durationMs: Math.round(durationMs),
        elapsedMs: Math.round(performance.now() - startedAt),
        outcome,
        ...details,
      });
    },
    finish(details = {}) {
      if (finished) return;
      finished = true;
      console.info("party_action_finished", {
        action,
        postId,
        totalMs: Math.round(performance.now() - startedAt),
        outcome: details.outcome || (hadIssues ? "completed_with_issues" : "completed"),
        ...details,
      });
    },
  };
}

function runPartyActionStep(trace, step, operation) {
  return trace ? trace.run(step, operation) : operation();
}

async function submitRecruitmentCloseReason(interaction, post) {
  if (!post) {
    await replyEphemeral(interaction, "모집글을 찾을 수 없습니다.");
    return;
  }
  if (interaction.user.id !== post.authorId) {
    await replyEphemeral(interaction, "모집 작성자만 마감 사유를 전달할 수 있습니다.");
    return;
  }
  if (!["closed", "deleted"].includes(post.status)) {
    await replyEphemeral(interaction, "아직 마감되지 않은 모집입니다.");
    return;
  }

  const reason = interaction.fields.getTextInputValue("reason").trim();
  if (!reason) {
    await replyEphemeral(interaction, "마감 사유를 입력해 주세요.");
    return;
  }

  const recipients = getRecruitmentCloseRecipients(store.listParticipants(post.id), post.authorId);
  if (!recipients.length) {
    await replyEphemeral(interaction, "전달할 참가자가 없습니다.");
    return;
  }

  const settings = store.getSettings(post.guildId);
  if (!settings.dmNotificationsEnabled) {
    await replyEphemeral(interaction, "DM 알림이 꺼져 있어 마감 사유를 전달하지 않았습니다.");
    return;
  }

  await deferEphemeral(interaction);
  store.addCancellation(post.id, interaction.user.id, "recruitment_close_reason", reason);
  const delivered = await Promise.all(
    recipients.map((participant) =>
      safeDm(
        participant.userId,
        buildRecruitmentCloseReasonDmMessage(post, reason),
        { deleteAfterMs: RECRUITMENT_CLOSE_DM_DELETE_MS },
      ),
    ),
  );
  const deliveredCount = delivered.filter(Boolean).length;
  await editEphemeral(
    interaction,
    deliveredCount
      ? `마감 사유를 참가자 ${deliveredCount}명에게 전달했습니다.`
      : "참가자에게 DM을 전달하지 못했습니다.",
  );
}

function refreshPartyPresentation(postId, trace = null) {
  const queuedAt = performance.now();
  return presentationQueue.enqueue(postId, trace, () => {
    trace?.record("presentation_queue_wait", performance.now() - queuedAt);
  });
}

async function refreshPartyPresentationSafely(postId, trace = null) {
  try {
    await refreshPartyPresentation(postId, trace);
    return true;
  } catch (error) {
    logPresentationError(store.getPartyPost(postId), "refresh", error);
    return false;
  }
}

async function refreshThreadInfoSafely(postId, trace = null) {
  const snapshot = await runPartyActionStep(trace, "read_thread_info_snapshot", () =>
    store.getPartySnapshot(postId));
  if (!snapshot?.post.threadId) return true;

  try {
    await runPartyActionStep(trace, "sync_thread_info", () => synchronizeThreadInfo(snapshot, null, trace));
    return true;
  } catch (error) {
    logPresentationError(snapshot.post, "thread_info_refresh", error);
    return false;
  }
}

async function synchronizePartyPresentation(postId, trace = null) {
  const snapshot = await runPartyActionStep(trace, "read_presentation_snapshot", () =>
    store.getPartySnapshot(postId));
  if (!snapshot?.post.messageId) return;
  const { post } = snapshot;
  const needs = getPresentationSyncNeeds(post, CARD_RENDERER_VERSION);
  if (!needs.image && !needs.thread) {
    trace?.record("presentation_already_current", 0);
    store.clearSyncFailureIfComplete(post.id);
    return;
  }
  let channel;
  let message = null;
  if (needs.image) {
    try {
      channel = await runPartyActionStep(trace, "fetch_original_channel", () => client.channels.fetch(post.channelId));
      if (!channel?.messages) throw Object.assign(new Error("channel_without_messages"), { code: "channel_without_messages" });
      message = await runPartyActionStep(trace, "fetch_original_message", () => channel.messages.fetch(post.messageId));
    } catch (error) {
      if (isDiscordMissingResource(error)) {
        if (post.status === "active") store.markPostStatus(post.id, "deleted");
        store.attachMessage(post.id, null);
        store.clearSyncFailure(post.id);
        await refreshThreadInfoSafely(post.id, trace);
        return;
      }
      store.recordSyncFailure(post.id, "message_fetch", error);
      logPresentationError(post, "message_fetch", error);
      throw error;
    }
  }

  const failures = [];
  if (needs.image) {
    try {
      const card = await runPartyActionStep(trace, "build_party_card_png", () => buildPartyCard(snapshot, trace));
      const latestPost = store.getPartyPost(postId);
      if (!latestPost || latestPost.contentRevision !== post.contentRevision) {
        trace?.record("skip_outdated_card", 0);
        if (latestPost) void refreshPartyPresentationSafely(postId);
        return;
      }
      await runPartyActionStep(trace, "upload_updated_party_card", () => message.edit({
        content: buildPartyPostContent(post) || null,
        embeds: [],
        attachments: [],
        files: [{ attachment: card.png, name: cardFileName(post, post.contentRevision) }],
        components: buildPartyButtons(post),
        allowedMentions: { parse: [] },
      }));
      store.markImageRevision(post.id, post.contentRevision, CARD_RENDERER_VERSION);
    } catch (error) {
      failures.push({ stage: "image", error });
      logPresentationError(post, "image", error);
    }
  }

  const latestSnapshot = await runPartyActionStep(trace, "read_latest_thread_snapshot", () =>
    store.getPartySnapshot(postId));
  if (latestSnapshot && getPresentationSyncNeeds(latestSnapshot.post, CARD_RENDERER_VERSION).thread) {
    try {
      await runPartyActionStep(trace, "sync_thread_info", () => synchronizeThreadInfo(latestSnapshot, message, trace));
    } catch (error) {
      failures.push({ stage: "thread_info", error });
      logPresentationError(post, "thread_info", error);
    }
  }

  if (failures.length) {
    const current = store.getPartyPost(post.id);
    const keepDeleteRetry = post.status !== "active" && current?.syncLastError?.startsWith("message_delete:");
    if (!keepDeleteRetry) {
      store.recordSyncFailure(post.id, failures[0].stage, failures[0].error);
    }
    throw failures[0].error;
  }
  store.clearSyncFailureIfComplete(post.id);
}

async function buildPartyCard(snapshot, trace = null) {
  const coverImage = snapshot.post.gameThumbnailUrl
    ? await runPartyActionStep(trace, "fetch_cover_image", () =>
      loadCoverImage(snapshot.post.gameThumbnailUrl, { maxBytes: 8 * 1024 * 1024 }).catch(() => null))
    : null;
  const candidates = await runPartyActionStep(trace, "resolve_participant_data", () =>
    resolveParticipantCandidates(snapshot.post, snapshot.participants));
  await runPartyActionStep(trace, "fetch_participant_avatars", () => Promise.all(candidates.map(async (participant) => {
    if (!participant.avatarUrl) return;
    participant.avatarImage = await loadAvatarImage(participant.avatarUrl, {
      maxBytes: 2 * 1024 * 1024,
      timeoutMs: 4_000,
    }).catch(() => null);
  })));
  const model = createPartyDisplayModel(
    snapshot.post,
    snapshot.participants.length,
    Date.now(),
    snapshot.standbys.length,
  );
  return runPartyActionStep(trace, "render_party_card_png", () =>
    renderPartyCard({ model, participants: candidates, coverImage }));
}

async function syncParticipantThreadMembership(post, userId, joined) {
  const currentPost = store.getPartyPost(post.id) || post;
  try {
    const thread = await ensurePartyThread(currentPost);
    if (!thread) throw Object.assign(new Error("thread_unavailable"), { code: "thread_unavailable" });
    await setThreadMembership(thread, userId, joined);
    return true;
  } catch (error) {
    console.error("party_thread_membership_failed", {
      postId: post.id,
      guildId: post.guildId,
      channelId: post.channelId,
      threadId: currentPost.threadId,
      userId,
      action: joined ? "add" : "remove",
      code: error?.code || error?.name || "unknown",
    });
    return false;
  }
}

async function resolveParticipantCandidates(post, participants) {
  const guild = await client.guilds.fetch(post.guildId).catch(() => null);
  return Promise.all(participants.map(async (participant) => {
    const member = guild
      ? await guild.members.fetch(participant.userId).catch(() => null)
      : null;
    if (member) {
      return {
        ...participant,
        displayName: member.displayName,
        avatarUrl: member.displayAvatarURL({ extension: "png", size: 64, forceStatic: true }),
      };
    }

    const user = await client.users.fetch(participant.userId).catch(() => null);
    return {
      ...participant,
      displayName: user?.globalName || user?.username || `참가자 ${participant.userId.slice(-4)}`,
      avatarUrl: user?.displayAvatarURL({ extension: "png", size: 64, forceStatic: true }) || null,
    };
  }));
}

async function synchronizeThreadInfo(snapshot, message, trace = null) {
  const { post, participants, standbys } = snapshot;
  const thread = await runPartyActionStep(trace, "fetch_party_thread", () => ensurePartyThread(post, message));
  if (!thread) throw Object.assign(new Error("thread_unavailable"), { code: "thread_unavailable" });

  if (thread.archived) {
    await runPartyActionStep(trace, "unarchive_party_thread", () => thread.setArchived(false));
  }
  const desiredName = buildPartyThreadName(post);
  if (thread.name !== desiredName) {
    await runPartyActionStep(trace, "rename_party_thread", () => thread.setName(desiredName, "모집 주제 변경"));
  }

  let infoMessage = null;
  if (post.threadInfoMessageId) {
    try {
      infoMessage = await runPartyActionStep(trace, "fetch_thread_info_message", () =>
        thread.messages.fetch(post.threadInfoMessageId));
    } catch (error) {
      if (!isDiscordMissingResource(error)) throw error;
      store.resetThreadInfoMessage(post.id);
    }
  }

  if (!infoMessage) {
    infoMessage = await runPartyActionStep(trace, "find_existing_thread_info_message", () =>
      findExistingThreadInfoMessage(thread));
  }
  if (!infoMessage) {
    infoMessage = await runPartyActionStep(trace, "send_thread_info_message", () => thread.send({
      content: buildThreadInfo(post, participants, standbys),
      components: buildThreadInfoButtons(post),
      allowedMentions: { parse: [] },
    }));
  } else {
    await runPartyActionStep(trace, "edit_thread_info_message", () => infoMessage.edit({
      content: buildThreadInfo(post, participants, standbys),
      components: buildThreadInfoButtons(post),
      allowedMentions: { parse: [] },
    }));
  }

  await runPartyActionStep(trace, "save_thread_info_message_reference", () =>
    store.attachThreadInfoMessage(post.id, infoMessage.id, Boolean(infoMessage.pinned)));
  if (!infoMessage.pinned) {
    await runPartyActionStep(trace, "pin_thread_info_message", () => infoMessage.pin("모집 정보 고정"));
    try {
      const removed = await runPartyActionStep(trace, "remove_pin_notice", () =>
        deletePinSystemMessage(thread, infoMessage));
      if (!removed) logPresentationError(post, "pin_notice_not_found", null);
    } catch (error) {
      logPresentationError(post, "pin_notice_cleanup", error);
    }
  }
  await runPartyActionStep(trace, "save_thread_info_pin_state", () =>
    store.attachThreadInfoMessage(post.id, infoMessage.id, true));
  await runPartyActionStep(trace, "save_thread_info_revision", () =>
    store.markThreadInfoRevision(post.id, post.contentRevision, true));
}

async function deletePinSystemMessage(thread, pinnedMessage) {
  const pinnedAt = Date.now();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0) await delay(300);
    const messages = await thread.messages.fetch({ limit: 10 });
    const systemMessage = messages.find((message) => {
      if (message.type !== MessageType.ChannelPinnedMessage) return false;
      if (message.createdTimestamp < pinnedAt - 5_000) return false;
      return message.reference?.messageId === pinnedMessage.id
        || (!message.reference?.messageId && message.author.id === client.user.id);
    });
    if (!systemMessage) continue;
    await systemMessage.delete();
    return true;
  }
  return false;
}

async function findExistingThreadInfoMessage(thread) {
  const pinnedResponse = await thread.messages.fetchPins();
  const pinnedInfo = pinnedResponse.items
    .map((item) => item.message)
    .find(isThreadInfoMessage);
  if (pinnedInfo) return pinnedInfo;
  const messages = await thread.messages.fetch({ limit: 50 });
  return messages.find(isThreadInfoMessage) || null;
}

function isThreadInfoMessage(message) {
  return message.author.id === client.user.id
    && message.content.includes("**참가 인원**")
    && message.content.includes("**상태**");
}

async function reconcilePartyPresentations() {
  if (presentationReconcileRunning) return;
  presentationReconcileRunning = true;
  try {
    const posts = store.listPostsNeedingSync(Date.now(), 10, CARD_RENDERER_VERSION);
    for (const post of posts) {
      if (presentationQueue.has(post.id)) continue;
      if (post.status !== "active" && post.syncLastError?.startsWith("message_delete:")) {
        const deleted = await safeDeleteMessage(post);
        if (deleted) store.clearSyncFailure(post.id);
        continue;
      }
      await refreshPartyPresentationSafely(post.id);
    }
  } finally {
    presentationReconcileRunning = false;
  }
}

function scheduleInactivePostSweep() {
  if (shutdownPromise) return;
  if (inactivePostSweepTimer) clearTimeout(inactivePostSweepTimer);

  const delayMs = getDelayUntilNextUtcHour(new Date(), INACTIVE_POST_SWEEP_UTC_HOUR);
  inactivePostSweepTimer = setTimeout(() => {
    inactivePostSweepTimer = null;
    void (async () => {
      try {
        await closeInactivePosts();
      } catch (error) {
        console.error("inactive_post_sweep_failed", error);
      } finally {
        scheduleInactivePostSweep();
      }
    })();
  }, delayMs);
  inactivePostSweepTimer.unref?.();
}

async function closeInactivePosts() {
  const posts = store.listActivePostsWithoutExpiry();
  for (let index = 0; index < posts.length; index += INACTIVE_POST_SWEEP_BATCH_SIZE) {
    const batch = posts.slice(index, index + INACTIVE_POST_SWEEP_BATCH_SIZE);
    await Promise.allSettled(batch.map((post) => closeInactivePostIfNeeded(post)));
  }
}

async function closeInactivePostIfNeeded(post) {
  if (!post.threadId) return;

  try {
    const thread = await client.channels.fetch(post.threadId);
    if (!thread?.messages) {
      throw Object.assign(new Error("thread_without_messages"), { code: "thread_without_messages" });
    }

    const lastMessage = await fetchLatestThreadMessage(thread);
    if (!isInactiveThreadMessage(lastMessage)) {
      store.clearSyncFailureIfComplete(post.id);
      return;
    }

    const currentPost = store.getPartyPost(post.id);
    if (!currentPost || currentPost.status !== "active" || currentPost.expiryEnabled) return;

    const latestMessage = await fetchLatestThreadMessage(thread);
    if (!isInactiveThreadMessage(latestMessage)) {
      store.clearSyncFailureIfComplete(post.id);
      return;
    }
    if (!store.markInactivePostClosed(post.id)) return;

    await refreshPartyPresentationSafely(post.id);
  } catch (error) {
    store.recordSyncFailure(post.id, "inactive_probe", error);
    logPresentationError(post, "inactive_probe", error);
  }
}

async function fetchLatestThreadMessage(thread) {
  if (thread.lastMessageId) {
    try {
      return await thread.messages.fetch(thread.lastMessageId);
    } catch (error) {
      if (!isDiscordMissingResource(error)) throw error;
    }
  }

  const messages = await thread.messages.fetch({ limit: 1 });
  return messages.first() || null;
}

function cardFileName(post, revision) {
  return `recruitment-${post.id}-r${revision}.png`;
}

function isDiscordMissingResource(error) {
  return [10003, 10008].includes(Number(error?.code));
}

function logPresentationError(post, stage, error) {
  console.error("party_presentation_failed", {
    postId: post?.id,
    guildId: post?.guildId,
    channelId: post?.channelId,
    threadId: post?.threadId,
    messageId: post?.messageId,
    stage,
    revision: post?.contentRevision,
    error: error?.code || error?.status || error?.name || "unknown",
  });
}

async function updateGameThumbnail(postId) {
  const post = store.getPartyPost(postId);
  if (!post?.gameUrl) return;

  const thumbnailUrl = getYouTubeThumbnail(post.gameUrl) ?? await fetchOpenGraphImage(post.gameUrl);
  const currentPost = store.getPartyPost(postId);
  if (!thumbnailUrl || currentPost?.status !== "active" || currentPost.gameUrl !== post.gameUrl) return;

  store.updateGameThumbnail(postId, thumbnailUrl);
  await refreshPartyPresentationSafely(postId);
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

function isPostClosed(post, now = Date.now()) {
  return post.status !== "active" || (post.expiryEnabled && post.expiresAt <= now);
}

async function sendPartyThreadMessage(post, content, trace = null) {
  try {
    let currentPost = await runPartyActionStep(trace, "read_post_before_thread_announcement", () =>
      store.getPartyPost(post.id) || post);
    if (!currentPost.threadInfoMessageId || !currentPost.threadInfoPinned) {
      const repaired = await runPartyActionStep(trace, "repair_thread_info_before_announcement", () =>
        refreshPartyPresentationSafely(post.id, trace));
      if (!repaired) return false;
      currentPost = await runPartyActionStep(trace, "read_post_after_thread_repair", () =>
        store.getPartyPost(post.id) || currentPost);
    }
    const thread = await runPartyActionStep(trace, "fetch_thread_for_announcement", () =>
      ensurePartyThread(currentPost));
    if (!thread) return false;
    if (thread.archived) {
      await runPartyActionStep(trace, "unarchive_thread_for_announcement", () => thread.setArchived(false));
    }
    await runPartyActionStep(trace, "send_thread_announcement", () =>
      thread.send({ content, allowedMentions: { parse: [] } }));
    return true;
  } catch (error) {
    store.recordSyncFailure(post.id, "thread_event", error);
    logPresentationError(store.getPartyPost(post.id), "thread_event", error);
    return false;
  }
}

async function ensurePartyThread(post, knownMessage = null) {
  if (post.threadId) {
    try {
      const thread = await client.channels.fetch(post.threadId);
      if (thread) return thread;
    } catch (error) {
      if (!isDiscordMissingResource(error)) throw error;
      store.attachThread(post.id, null);
    }
  }

  if (!post.messageId) return null;

  const channel = knownMessage?.channel || await client.channels.fetch(post.channelId);
  const message = knownMessage || await channel?.messages.fetch(post.messageId);
  if (!message) return null;

  return createPartyThread(message, post);
}

async function createPartyThread(message, post) {
  const existingThread = message.thread || null;
  if (existingThread) {
    store.attachThread(post.id, existingThread.id);
    await syncParticipantThreadMembership(post, post.authorId, true);
    return existingThread;
  }

  const thread = await message.startThread({
    name: buildPartyThreadName(post),
    autoArchiveDuration: 1440,
  });

  if (thread) {
    store.attachThread(post.id, thread.id);
    await syncParticipantThreadMembership(post, post.authorId, true);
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
  await sendGameStartNotices();
  await deleteExpiredPosts();
}

async function sendGameStartNotices() {
  const now = Date.now();
  const posts = store.listActivePosts().filter((post) => {
    return (
      Number.isFinite(post.confirmedStartAt) &&
      Boolean(post.threadId) &&
      post.confirmedStartAt > now &&
      post.confirmedStartAt <= now + GAME_START_NOTICE_WINDOW_MS &&
      !isPostClosed(post, now)
    );
  });

  await Promise.allSettled(posts.map((post) => sendGameStartNotice(post, now)));
}

async function sendGameStartNotice(post, now) {
  const currentPost = store.getPartyPost(post.id) || post;
  if (
    currentPost.status !== "active" ||
    !currentPost.threadId ||
    !Number.isFinite(currentPost.confirmedStartAt) ||
    currentPost.confirmedStartAt !== post.confirmedStartAt ||
    currentPost.confirmedStartAt <= now ||
    currentPost.confirmedStartAt > now + GAME_START_NOTICE_WINDOW_MS ||
    isPostClosed(currentPost, now)
  ) {
    return;
  }

  const participantIds = store
    .listParticipants(currentPost.id, "regular")
    .map((participant) => participant.userId);
  const messages = buildGameStartNoticeMessages(
    currentPost.confirmedStartAt,
    participantIds,
    now,
  );
  if (!messages.length) return;

  try {
    const thread = await client.channels.fetch(currentPost.threadId);
    if (!thread) throw Object.assign(new Error("thread_unavailable"), { code: "thread_unavailable" });
    if (thread.archived) await thread.setArchived(false);
    for (const message of messages) {
      await thread.send(message);
    }
  } catch (error) {
    console.error("game_start_notice_failed", {
      postId: currentPost.id,
      code: error?.code || "unknown",
      error,
    });
  }
}

async function closeMissingPosts() {
  const activePosts = store.listActivePostsInExpiryEnabledGuilds();
  await Promise.allSettled(activePosts.map(async (post) => {
    try {
      const channel = await client.channels.fetch(post.channelId);
      await channel?.messages.fetch(post.messageId);
    } catch (error) {
      if (isDiscordMissingResource(error)) {
        store.markPostStatus(post.id, "deleted");
        return;
      }
      store.recordSyncFailure(post.id, "message_probe", error);
      logPresentationError(post, "message_probe", error);
    }
  }));
}

async function sendExpiryReminderDms() {
  const posts = store.listPostsExpiringSoon(EXPIRY_WARNING_WINDOW_MS);

  await Promise.allSettled(posts.map(async (post) => {
    const settings = store.getSettings(post.guildId);
    if (!settings.dmNotificationsEnabled) return;

    const sent = await safeDm(post.authorId, {
      content: buildExpiryReminderDmMessage(post),
      components: buildExpiryReminderButtons(post.id),
    });

    if (sent) {
      store.markExpiryReminderSent(post.id);
    }
  }));
}

async function deleteExpiredPosts() {
  const expiredPosts = store.listExpiredPosts();

  await Promise.allSettled(expiredPosts.map(async (post) => {
    const settings = store.getSettings(post.guildId);
    store.markPostStatus(post.id, "closed");
    let deleted = false;
    if (settings.autoDeleteEnabled) {
      deleted = await safeDeleteMessage(post);
    }
    if (deleted) {
      store.markPostStatus(post.id, "deleted");
      await refreshThreadInfoSafely(post.id);
    } else {
      await refreshPartyPresentationSafely(post.id);
    }
    if (settings.dmNotificationsEnabled) {
      await safeDm(
        post.authorId,
        buildExpiryDmMessage(post, deleted),
      );
    }
  }));
}

async function safeDeleteMessage(post, trace = null) {
  if (!post.messageId) return true;
  try {
    const channel = await runPartyActionStep(trace, "fetch_channel_for_delete", () =>
      client.channels.fetch(post.channelId));
    const message = channel
      ? await runPartyActionStep(trace, "fetch_message_for_delete", () => channel.messages.fetch(post.messageId))
      : null;
    if (!message) return true;
    await runPartyActionStep(trace, "delete_original_message_request", () => message.delete());
    return true;
  } catch (error) {
    if (isDiscordMissingResource(error)) return true;
    store.recordSyncFailure(post.id, "message_delete", error);
    logPresentationError(store.getPartyPost(post.id), "message_delete", error);
    return false;
  }
}

async function safeDeleteThread(post) {
  if (!post.threadId) return true;

  try {
    const thread = await client.channels.fetch(post.threadId);
    if (!thread) return true;
    await thread.delete("모집 스레드 삭제");
    return true;
  } catch (error) {
    if (isDiscordMissingResource(error)) return true;
    store.recordSyncFailure(post.id, "thread_delete", error);
    logPresentationError(post, "thread_delete", error);
    return false;
  }
}

async function notifyAuthor(post, content) {
  if (!store.getSettings(post.guildId).dmNotificationsEnabled) return;
  await safeDm(post.authorId, content);
}

async function sendRecruitmentClosePrompt(post, trace = null) {
  return safeDm(
    post.authorId,
    {
      content: buildRecruitmentClosePromptDmMessage(post),
      components: buildRecruitmentCloseDmComponents(post.id),
    },
    { deleteAfterMs: RECRUITMENT_CLOSE_DM_DELETE_MS },
    trace,
  );
}

async function safeDm(userId, content, options = {}, trace = null) {
  const user = await runPartyActionStep(trace, "fetch_close_dm_recipient", async () =>
    (await client.users.fetch(userId).catch(() => null)) || false);
  if (!user) return false;
  const message = await runPartyActionStep(trace, "send_close_dm_message", async () =>
    (await user.send(content).catch(() => null)) || false);
  if (message && options.deleteAfterMs) {
    scheduleDelete(() => message.delete(), options.deleteAfterMs);
  }
  return Boolean(message);
}

function buildJoinDmMessage(post, userId) {
  return `[${post.topic}] 새 참가자: <@${userId}>`;
}

function buildStandbyJoinDmMessage(post, userId) {
  return `[${post.topic}] 깍두기 참가: <@${userId}>`;
}

function buildStandbyLeaveDmMessage(post, userId) {
  return `[${post.topic}] 깍두기 참가 취소: <@${userId}>`;
}

function buildParticipantPromotionDmMessage(post, userId) {
  return `[${post.topic}] 깍두기에서 본 참가로 전환: <@${userId}>`;
}

function buildParticipantStandbyDmMessage(post, userId, reason) {
  return `[${post.topic}] 본 참가에서 깍두기로 전환: <@${userId}>\n사유: ${reason}`;
}

function buildParticipantLeaveDmMessage(post, userId, reason) {
  const message = `[${post.topic}] 참가 취소: <@${userId}>`;
  return reason ? `${message}\n사유: ${reason}` : message;
}

function buildRecruitmentClosePromptDmMessage(post) {
  return `[${post.topic}] 모집을 마감했습니다.\n마감 사유를 참가자에게 전달하려면 아래 버튼을 눌러 입력해 주세요. (5분 뒤 삭제)`;
}

function buildRecruitmentCloseReasonDmMessage(post, reason) {
  return `[${post.topic}] 모집 마감\n사유: ${reason}`;
}

function buildExpiryDmMessage(post, deleted) {
  return deleted
    ? `[${post.topic}] 유지기한 만료로 삭제됨`
    : `[${post.topic}] 유지기한 만료로 모집 종료됨`;
}

function buildExpiryReminderDmMessage(post) {
  return `[${post.topic}] 모집이 12시간 뒤 종료됩니다.`;
}

function createDraft(interaction, options = {}) {
  cleanupCreateDrafts();
  const draftId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const settings = store.getSettings(interaction.guildId);
  createDrafts.set(draftId, {
    id: draftId,
    userId: interaction.user.id,
    guildId: interaction.guildId,
    channelId: options.channelId || interaction.channelId,
    sourceChannelId: interaction.channelId,
    expiryEnabled: settings.expiryEnabled,
    retentionDays: null,
    mentionRoleId: null,
    initialValues: options.initialValues || null,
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
  if (!draft || draft.userId !== interaction.user.id || draft.sourceChannelId !== interaction.channelId) {
    return null;
  }
  return draft;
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

function renderSettings(guildId) {
  const settings = store.getSettings(guildId);
  const channels = store.listAllowedChannels(guildId);
  const roles = store.listCreatorRoles(guildId);
  const mentionRoles = store.listMentionRoles(guildId);

  return [
    `유지기한 사용: ${settings.expiryEnabled ? "켜짐" : "꺼짐"}`,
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
  try {
    await interaction.editReply(withAutoDeleteNotice(content));
  } catch (error) {
    if (!isDiscordMissingResource(error)) throw error;
    return;
  }
  scheduleDelete(() => interaction.deleteReply());
}

function withAutoDeleteNotice(content) {
  return `${content} ${AUTO_DELETE_NOTICE}`;
}

function scheduleDelete(deleteFn, delayMs = EPHEMERAL_DELETE_MS) {
  const timer = setTimeout(() => {
    deleteFn()?.catch(() => null);
  }, delayMs);
  timer.unref?.();
  return timer;
}

function requestShutdown(signal) {
  const forceExitTimer = setTimeout(() => process.exit(0), 5_000);
  void shutdown(signal).finally(() => {
    clearTimeout(forceExitTimer);
    process.exit(0);
  });
}

async function shutdown(signal) {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    if (expiryJobInterval) {
      clearInterval(expiryJobInterval);
      expiryJobInterval = null;
    }
    if (presentationReconcileInterval) {
      clearInterval(presentationReconcileInterval);
      presentationReconcileInterval = null;
    }
    if (inactivePostSweepTimer) {
      clearTimeout(inactivePostSweepTimer);
      inactivePostSweepTimer = null;
    }

    try {
      await calendarServer.close();
    } catch (error) {
      console.error("http_shutdown_failed", error);
    }

    try {
      client.destroy();
    } catch (error) {
      console.error("discord_shutdown_failed", error);
    }

    try {
      store.close();
    } catch (error) {
      console.error("database_shutdown_failed", error);
    }

    console.log(`Shutdown complete (${signal}).`);
  })();
  return shutdownPromise;
}

try {
  const address = await calendarServer.start();
  const port = typeof address === "object" && address ? address.port : config.httpPort;
  console.log(`Calendar server listening on port ${port}.`);
  await client.login(config.token);
} catch (error) {
  console.error("startup_failed", error);
  await shutdown("startup_failed");
  throw error;
}
