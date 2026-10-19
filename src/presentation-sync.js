// Keep one running refresh and one pending refresh per post. Pending callers
// share a fresh snapshot instead of queuing another complete Discord update.
export class CoalescingTaskQueue {
  #entries = new Map();
  #run;

  constructor(run) {
    this.#run = run;
  }

  has(key) {
    return this.#entries.has(key);
  }

  enqueue(key, context = null, onStart = null) {
    let resolve;
    let reject;
    const promise = new Promise((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    const request = { resolve, reject, onStart };
    let entry = this.#entries.get(key);
    if (entry) {
      if (entry.pending) {
        entry.pending.context = context ?? entry.pending.context;
        entry.pending.requests.push(request);
      } else {
        entry.pending = { context, requests: [request] };
      }
    } else {
      entry = { pending: { context, requests: [request] } };
      this.#entries.set(key, entry);
      void this.#drain(key, entry);
    }
    return promise;
  }

  async #drain(key, entry) {
    while (entry.pending) {
      const batch = entry.pending;
      entry.pending = null;
      try {
        for (const request of batch.requests) request.onStart?.();
        const result = await this.#run(key, batch.context);
        for (const request of batch.requests) request.resolve(result);
      } catch (error) {
        for (const request of batch.requests) request.reject(error);
      }
    }
    this.#entries.delete(key);
  }
}

export function getPresentationSyncNeeds(post, rendererVersion, now = Date.now()) {
  const expiredActivePost = post.status === "active" && post.expiryEnabled && post.expiresAt <= now;
  const canUpdateImage = post.status !== "deleted" || post.syncLastError?.startsWith("message_delete:");
  return {
    image: Boolean(canUpdateImage && (
      post.imageRevision < post.contentRevision
      || (post.status === "active" && post.imageRendererVersion !== rendererVersion)
      || expiredActivePost
    )),
    thread: (post.status !== "deleted" || Boolean(post.threadId)) && (
      post.threadInfoRevision < post.contentRevision
      || !post.threadId
      || !post.threadInfoMessageId
      || !post.threadInfoPinned
    ),
  };
}
