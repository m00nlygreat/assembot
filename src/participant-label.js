export function getParticipantLabel(interaction) {
  const label = interaction.member?.displayName
    || interaction.user?.globalName
    || interaction.user?.username
    || "알 수 없는 사용자";

  return String(label).replace(/[\r\n]+/g, " ").trim() || "알 수 없는 사용자";
}
