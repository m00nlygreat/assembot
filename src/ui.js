import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";

export function buildPartyButtons(post, now = Date.now()) {
  const closed = post.status !== "active" || (post.expiryEnabled && post.expiresAt <= now);
  const gameUrl = typeof post.gameUrl === "string" ? post.gameUrl.trim() : "";
  const buttons = [];
  if (gameUrl) {
    buttons.push(
      new ButtonBuilder()
        .setLabel("게임 정보")
        .setStyle(ButtonStyle.Link)
        .setURL(gameUrl),
    );
  }

  if (closed) {
    return buttons.length ? [new ActionRowBuilder().addComponents(...buttons)] : [];
  }

  buttons.unshift(
    new ButtonBuilder()
      .setCustomId(`party:join:${post.id}`)
      .setLabel("참가/취소")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`party:standby:${post.id}`)
      .setLabel("깍두기 참가/취소")
      .setStyle(ButtonStyle.Success),
  );
  return [new ActionRowBuilder().addComponents(...buttons)];
}

export function buildThreadInfoButtons(post, now = Date.now()) {
  const closed = post.status !== "active" || (post.expiryEnabled && post.expiresAt <= now);
  if (post.status === "deleted") {
    return [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`party:repost:${post.id}`)
          .setLabel("그대로 다시 모집")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`party:thread_delete:${post.id}`)
          .setLabel("스레드 삭제")
          .setStyle(ButtonStyle.Danger),
      ),
    ];
  }

  if (closed) {
    return [
      new ActionRowBuilder().addComponents(
        ...(post.status === "closed"
          ? [new ButtonBuilder()
            .setCustomId(`party:revive:${post.id}`)
            .setLabel("살리기")
            .setStyle(ButtonStyle.Success)]
          : []),
        new ButtonBuilder()
          .setCustomId(`party:repost:${post.id}`)
          .setLabel("그대로 다시 모집")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`party:delete:${post.id}`)
          .setLabel("모집 삭제")
          .setStyle(ButtonStyle.Danger),
      ),
    ];
  }

  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`party:repost:${post.id}`)
        .setLabel("그대로 다시 모집")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`party:edit:${post.id}`)
        .setLabel("수정")
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`party:close:${post.id}`)
        .setLabel("마감")
        .setStyle(ButtonStyle.Danger),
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

export function buildReviveRetentionComponents(postId) {
  return [
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`party:revive_retention:${postId}`)
        .setPlaceholder("새 게시 유지기한 선택")
        .addOptions(
          { label: "1일", value: "1" },
          { label: "3일", value: "3" },
          { label: "7일", value: "7" },
        ),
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

export function buildStandbyModal(postId) {
  return new ModalBuilder()
    .setCustomId(`party:standby_modal:${postId}`)
    .setTitle("깍두기로 전환")
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("reason")
          .setLabel("참가 취소 사유")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(500),
      ),
    );
}

export function buildCreateModal(draftId, initialValues = {}) {
  const values = initialValues || {};
  const modal = new ModalBuilder()
    .setCustomId(`party:create_modal:${draftId}`)
    .setTitle("파티 모집 만들기")
    .addComponents(
      new ActionRowBuilder().addComponents(
        withInitialValue(new TextInputBuilder()
          .setCustomId("topic")
          .setLabel("주제")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(100), values.topic),
      ),
      new ActionRowBuilder().addComponents(
        withInitialValue(new TextInputBuilder()
          .setCustomId("capacity")
          .setLabel("인원 (작성자 포함, 숫자만)")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(3), values.capacity),
      ),
      new ActionRowBuilder().addComponents(
        withInitialValue(new TextInputBuilder()
          .setCustomId("event_time")
          .setLabel("일시")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(100), values.eventTime),
      ),
      new ActionRowBuilder().addComponents(
        withInitialValue(new TextInputBuilder()
          .setCustomId("description")
          .setLabel("설명")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(1000), values.description),
      ),
      new ActionRowBuilder().addComponents(
        withInitialValue(new TextInputBuilder()
          .setCustomId("game_url")
          .setLabel("게임 소개 URL (선택사항)")
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(500), values.gameUrl),
      ),
    );

  return modal;
}

function withInitialValue(input, value) {
  if (value === null || value === undefined || String(value) === "") return input;
  return input.setValue(String(value));
}

export function buildRecruitmentCloseDmComponents(postId) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`party:close_reason:${postId}`)
        .setLabel("사유 전달하기")
        .setStyle(ButtonStyle.Primary),
    ),
  ];
}

export function buildRecruitmentCloseReasonModal(postId) {
  return new ModalBuilder()
    .setCustomId(`party:close_reason_modal:${postId}`)
    .setTitle("마감 사유 전달")
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("reason")
          .setLabel("마감 사유")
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
          .setLabel("게임 소개 URL (선택사항)")
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(500)
          .setValue(post.gameUrl || ""),
      ),
    );
}
