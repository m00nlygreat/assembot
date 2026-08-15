import {
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";

export const commands = [
  new SlashCommandBuilder()
    .setName("모집")
    .setDescription("현재 채널에 파티 모집글을 게시합니다."),

  new SlashCommandBuilder()
    .setName("일정")
    .setDescription("모집 스레드의 자연어 일정을 확정합니다.")
    .addStringOption((option) =>
      option
        .setName("문장")
        .setDescription("예: 이번 주 토요일 오후 8시부터 10시")
        .setRequired(false)
        .setMaxLength(500),
    ),

  new SlashCommandBuilder()
    .setName("모집설정")
    .setDescription("서버별 파티 모집 설정을 관리합니다.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((subcommand) =>
      subcommand.setName("보기").setDescription("현재 설정을 확인합니다."),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("허용채널추가")
        .setDescription("파티 모집을 만들 수 있는 채널을 추가합니다.")
        .addChannelOption((option) =>
          option
            .setName("채널")
            .setDescription("허용할 채널")
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("허용채널제거")
        .setDescription("파티 모집 허용 채널에서 제거합니다.")
        .addChannelOption((option) =>
          option
            .setName("채널")
            .setDescription("제거할 채널")
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("생성역할추가")
        .setDescription("파티 모집을 만들 수 있는 역할을 추가합니다.")
        .addRoleOption((option) => option.setName("역할").setDescription("허용할 역할").setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("생성역할제거")
        .setDescription("파티 모집 생성 가능 역할에서 제거합니다.")
        .addRoleOption((option) => option.setName("역할").setDescription("제거할 역할").setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("멘션역할추가")
        .setDescription("모집글에서 멘션할 수 있는 역할을 추가합니다.")
        .addRoleOption((option) => option.setName("역할").setDescription("허용할 역할").setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("멘션역할제거")
        .setDescription("모집글 멘션 가능 역할에서 제거합니다.")
        .addRoleOption((option) => option.setName("역할").setDescription("제거할 역할").setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("유지기한")
        .setDescription("새 모집에서 게시 유지기한을 사용할지 설정합니다.")
        .addBooleanOption((option) => option.setName("사용").setDescription("사용 여부").setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("자동삭제")
        .setDescription("유지기한이 지난 모집글의 자동 삭제를 설정합니다.")
        .addBooleanOption((option) => option.setName("사용").setDescription("사용 여부").setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("dm알림")
        .setDescription("작성자와 참가자 DM 알림을 켜거나 끕니다.")
        .addBooleanOption((option) => option.setName("사용").setDescription("사용 여부").setRequired(true)),
    ),
].map((command) => command.toJSON());
