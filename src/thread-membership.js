const UNKNOWN_MEMBER_ERROR_CODE = 10_007;

export async function setThreadMembership(thread, userId, joined) {
  if (!thread?.members) {
    throw Object.assign(new Error("thread_members_unavailable"), {
      code: "thread_members_unavailable",
    });
  }

  if (thread.archived) await thread.setArchived(false);

  try {
    return joined
      ? await thread.members.add(userId)
      : await thread.members.remove(userId);
  } catch (error) {
    if (!joined && Number(error?.code) === UNKNOWN_MEMBER_ERROR_CODE) return userId;
    throw error;
  }
}
