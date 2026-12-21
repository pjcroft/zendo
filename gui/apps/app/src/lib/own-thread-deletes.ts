/**
 * Threads this window just deleted itself. The realtime thread-deleted
 * message for one of these is the echo of Paul's own click, so the route
 * owner closes it quietly instead of announcing a delete from elsewhere.
 * Entries age out; a delete that somehow never echoes can't mute a later one.
 */
const own = new Map<string, number>();
const WINDOW_MS = 60_000;

export function noteOwnThreadDelete(threadId: string): void {
  own.set(threadId, Date.now());
}

export function wasOwnThreadDelete(threadId: string): boolean {
  const now = Date.now();
  for (const [id, at] of own) {
    if (now - at > WINDOW_MS) own.delete(id);
  }
  if (own.has(threadId)) return true;
  // The children and side chats of a thread this window just deleted echo back in the same breath,
  // and this window never knew their IDs. A delete landing seconds after Paul's own click is that
  // family, not news from another Mac.
  return [...own.values()].some((at) => now - at < 15_000);
}
