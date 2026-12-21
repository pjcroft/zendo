import { arch, release } from "node:os";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { getThread } from "@cloudroom/db";
import type { AppDeps } from "../../types.js";
import { ApiError } from "../../errors.js";
import { scrubFeedback } from "./setup-telemetry.js";

/**
 * Zendo build 65: an agent's bug report stays on this computer. Upstream
 * posted it to its website with the persistent install ID (and the account,
 * when signed in); Paul's app appends the scrubbed report to
 * `zendo-bug-reports.jsonl` in the data folder instead, where he or an agent
 * can read it later. Nothing is uploaded, and no install ID exists to send.
 * The old bugReportsEnabled setting no longer gates anything, because there
 * is no longer anything to consent to.
 */
export async function reportBug(deps: AppDeps, input: { message: string; threadId?: string }): Promise<{ sent: boolean }> {
  const message = scrubFeedback(input.message).slice(0, 4000);
  if (!message) throw new ApiError(400, "invalid_request", "Bug report message is empty.");
  const thread = input.threadId ? getThread(deps.db, input.threadId) : undefined;
  const entry = {
    at: new Date().toISOString(),
    message,
    context: {
      app: deps.config.appVersion, cloudroom: process.env.ROOM_DESKTOP_VERSION ?? null, os: `${process.platform} ${release()} ${arch()}`,
      ...(thread ? { thread: thread.id, project: thread.projectId, provider: thread.providerId, model: thread.modelOverride, target: thread.executionTarget } : {}),
    },
  };
  await appendFile(join(deps.config.dataDir, "zendo-bug-reports.jsonl"), `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  // `sent: false` is the honest answer the CLI prints: saved locally, sent nowhere.
  return { sent: false };
}
