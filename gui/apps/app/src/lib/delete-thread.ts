import { withUserMutationPriority } from "./request-policy";
import { retryTransient } from "./retry-transient";

// Build 56: a delete that fails honestly or not at all.
//
// Paul saw the failure toast three or four times before a thread would
// delete. The core logs showed every delete that reached it succeeded
// once; the toast was a raw "Failed to fetch" to the Mac's own local
// server, and this mutation was the one neighbour with no retry. Worse,
// the route wasn't idempotent, so a delete that worked but lost its
// response answered the next click with "not found".
//
// The server keeps a deleted-IDs ledger now, which makes retries safe.
// This side pauses new background work, retries transport failures six
// times (each attempt has the policy's ten-second deadline), and before
// it reports failure it asks the server whether the thread is actually
// still there. Gone is success, whatever the transport said.

export interface DeleteThreadDeps {
  remove: () => Promise<unknown>;
  /** Resolves when the thread still exists; rejects with the read's error. */
  read: () => Promise<unknown>;
}

function statusOf(error: unknown): number | null {
  const record = error as { status?: unknown } | null;
  return record && typeof record.status === "number" ? record.status : null;
}

export async function deleteThreadWithVerification(deps: DeleteThreadDeps): Promise<void> {
  await withUserMutationPriority(async () => {
    try {
      await retryTransient(deps.remove, 3, undefined, { transportAttempts: 6, timeoutRetries: 2 });
      return;
    } catch (error) {
      // A refusal the server meant (children unconfirmed, say) isn't a
      // transport mystery; only verify when we don't know what landed.
      const status = statusOf(error);
      if (status !== null && status !== 404 && status < 500) throw error;
      if (status === 404) return; // ledger or not, it isn't there
      try {
        await deps.read();
      } catch (readError) {
        if (statusOf(readError) === 404) return;
        throw error;
      }
      // The thread is still there: a real failure, reported as one.
      throw error;
    }
  });
}
