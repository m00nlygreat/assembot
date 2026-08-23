const UNKNOWN_MEMBER_ERROR_CODE = 10_007;

async function addThreadMemberWithoutSystemMessage(thread, userId) {
  // Discord's RECIPIENT_ADD system message cannot be deleted. A user mention
  // adds the user to the thread automatically, so remove the temporary message instead.
  const message = await thread.send({
    content: `<@${userId}>`,
    allowedMentions: { users: [userId] },
  });
  if (message) await message.delete().catch(() => null);
  return userId;
}

export async function setThreadMembership(thread, userId, joined) {
  if (!thread?.members) {
    throw Object.assign(new Error("thread_members_unavailable"), {
      code: "thread_members_unavailable",
    });
  }

  if (thread.archived) await thread.setArchived(false);

  try {
    return joined
      ? await addThreadMemberWithoutSystemMessage(thread, userId)
      : await thread.members.remove(userId);
  } catch (error) {
    if (!joined && Number(error?.code) === UNKNOWN_MEMBER_ERROR_CODE) return userId;
    throw error;
  }
}
