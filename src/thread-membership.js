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
  if (!thread) {
    throw Object.assign(new Error("thread_members_unavailable"), {
      code: "thread_members_unavailable",
    });
  }

  // Cancelling participation only changes the stored participant state. Keeping
  // the Discord thread membership avoids the undeletable RECIPIENT_REMOVE message.
  if (!joined) return userId;

  if (!thread.members) {
    throw Object.assign(new Error("thread_members_unavailable"), {
      code: "thread_members_unavailable",
    });
  }

  if (thread.archived) await thread.setArchived(false);

  return addThreadMemberWithoutSystemMessage(thread, userId);
}
