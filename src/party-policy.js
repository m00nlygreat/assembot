export function getRecruitmentCloseRecipients(participants, authorId) {
  return participants.filter((participant) => participant.userId !== authorId);
}
