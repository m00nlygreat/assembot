export function requiresRecruitmentCancelReason(participants, authorId) {
  return participants.some((participant) => participant.userId !== authorId);
}
