import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";

export function buildPartyEmbed(post, participants) {
  const participantText =
    participants.length > 0
      ? participants.map((participant) => `<@${participant.userId}>`).join("\n")
      : "아직 참가자가 없습니다.";

  const fields = [
    { name: "일시", value: post.eventTime, inline: true },
  ];
  if (post.expiryEnabled) {
    fields.push({ name: "종료", value: `<t:${Math.floor(post.expiresAt / 1000)}:R>`, inline: true });
  }
  fields.push({
    name: `참가자 ${participants.length}/${post.capacity}`,
    value: participantText.slice(0, 1024),
  });

  const embed = new EmbedBuilder()
    .setTitle(post.topic)
    .setColor(post.status === "active" ? 0x2f8f6f : 0x8b949e)
    .addFields(fields);

  if (post.gameUrl) embed.setURL(post.gameUrl);
  if (post.gameThumbnailUrl) embed.setImage(post.gameThumbnailUrl);

  if (post.description) {
    embed.setFooter({ text: post.description.slice(0, 2048) });
  }

  return embed;
}

export function buildPartyButtons(post) {
  const gameInfoButton = post.gameUrl
    ? new ButtonBuilder()
        .setLabel("게임 정보")
        .setStyle(ButtonStyle.Link)
        .setURL(post.gameUrl)
    : new ButtonBuilder()
        .setCustomId(`party:game_info:${post.id}`)
        .setLabel("게임 정보")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true);

  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`party:join:${post.id}`)
        .setLabel("참가/취소")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`party:edit:${post.id}`)
        .setLabel("수정")
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`party:cancel:${post.id}`)
        .setLabel("모집 취소")
        .setStyle(ButtonStyle.Danger),
      gameInfoButton,
    ),
  ];
}

export function buildExpiryReminderButtons(postId) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`party:expiry_delete:${postId}`)
        .setLabel("지금 삭제")
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`party:expiry_extend:${postId}:1`)
        .setLabel("1일 연장")
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`party:expiry_extend:${postId}:3`)
        .setLabel("3일 연장")
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`party:expiry_extend:${postId}:7`)
        .setLabel("7일 연장")
        .setStyle(ButtonStyle.Secondary),
    ),
  ];
}

export function buildCreateSetupComponents(draftId, roles, state = {}) {
  const retentionDays = state.retentionDays || null;
  const mentionRoleId = state.mentionRoleId || null;
  const page = state.page || 0;
  const pageSize = 22;
  const pageCount = Math.max(1, Math.ceil(roles.length / pageSize));
  const safePage = Math.min(Math.max(page, 0), pageCount - 1);
  const pageRoles = roles.slice(safePage * pageSize, (safePage + 1) * pageSize);
  const selectedRole = roles.find((role) => role.id === mentionRoleId);
  const components = [
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`party:create_mention:${draftId}:${safePage}`)
        .setPlaceholder(
          selectedRole
            ? `현재 멘션: ${selectedRole.name}`.slice(0, 150)
            : `멘션 없음 (${safePage + 1}/${pageCount})`,
        )
        .addOptions(
          {
            label: "없음",
            value: "none",
            description: "역할을 멘션하지 않습니다.",
            default: mentionRoleId === null,
          },
          ...pageRoles.map((role) => ({
            label: role.name.slice(0, 100),
            value: role.id,
            default: role.id === mentionRoleId,
          })),
          ...(safePage > 0
            ? [{ label: "← 이전 역할", value: `page:${safePage - 1}` }]
            : []),
          ...(safePage < pageCount - 1
            ? [{ label: "다음 역할 →", value: `page:${safePage + 1}` }]
            : []),
        ),
    ),
  ];

  if (state.expiryEnabled !== false) {
    components.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`party:create_retention:${draftId}`)
        .setPlaceholder("게시 유지기한 선택")
        .addOptions(
          { label: "1일", value: "1", default: retentionDays === 1 },
          { label: "3일", value: "3", default: retentionDays === 3 },
          { label: "7일", value: "7", default: retentionDays === 7 },
        ),
    ));
  }

  return components;
}

export function buildLeaveModal(postId) {
  return new ModalBuilder()
    .setCustomId(`party:leave_modal:${postId}`)
    .setTitle("참가 취소")
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("reason")
          .setLabel("취소 사유")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(500),
      ),
    );
}

export function buildCreateModal(draftId) {
  return new ModalBuilder()
    .setCustomId(`party:create_modal:${draftId}`)
    .setTitle("파티 모집 만들기")
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("topic")
          .setLabel("주제")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(100),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("capacity")
          .setLabel("인원 (작성자 포함, 숫자만)")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(3),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("event_time")
          .setLabel("일시")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(100),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("description")
          .setLabel("설명")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(1000),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("game_url")
          .setLabel("게임 소개 URL")
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(500),
      ),
    );
}

export function buildRecruitmentCancelModal(postId) {
  return new ModalBuilder()
    .setCustomId(`party:cancel_modal:${postId}`)
    .setTitle("모집 취소")
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("reason")
          .setLabel("취소 사유")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(500),
      ),
    );
}

export function buildEditModal(post) {
  return new ModalBuilder()
    .setCustomId(`party:edit_modal:${post.id}`)
    .setTitle("파티 모집 수정")
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("topic")
          .setLabel("주제")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(100)
          .setValue(post.topic),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("capacity")
          .setLabel("인원 (작성자 포함, 숫자만)")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(3)
          .setValue(String(post.capacity)),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("event_time")
          .setLabel("일시")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(100)
          .setValue(post.eventTime),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("description")
          .setLabel("설명")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(false)
          .setMaxLength(1000)
          .setValue(post.description || ""),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("game_url")
          .setLabel("게임 소개 URL")
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(500)
          .setValue(post.gameUrl || ""),
      ),
    );
}
