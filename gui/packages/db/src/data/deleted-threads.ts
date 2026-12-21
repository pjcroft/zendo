import { eq, lt } from "drizzle-orm";
import type { DbConnection } from "../connection.js";
import { deletedThreadLedger } from "../schema.js";

/** Retries and lost responses resolve in minutes; ninety days is generous. */
export const DELETED_LEDGER_KEEP_MS = 90 * 24 * 60 * 60_000;

export function recordDeletedThread(db: DbConnection, threadId: string, deletedAt = Date.now()): void {
  db.insert(deletedThreadLedger).values({ threadId, deletedAt })
    .onConflictDoNothing().run();
  // IDs and times only, but no reason to keep them forever (blind review).
  db.delete(deletedThreadLedger)
    .where(lt(deletedThreadLedger.deletedAt, deletedAt - DELETED_LEDGER_KEEP_MS)).run();
}

export function deletedThreadAt(db: DbConnection, threadId: string): number | null {
  return db.select({ deletedAt: deletedThreadLedger.deletedAt }).from(deletedThreadLedger)
    .where(eq(deletedThreadLedger.threadId, threadId)).get()?.deletedAt ?? null;
}
