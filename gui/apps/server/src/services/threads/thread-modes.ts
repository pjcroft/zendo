// Short and Lean, Zendo's two native thread modes. Short governs how much the agent says; Lean governs
// how much it builds. This module is the one place either mode's words live, so every harness hears the
// same sentences whether they arrive in the system prompt a thread starts with or in the block a later
// message carries when Paul flips a toggle.
//
// The two channels exist because neither is enough alone. A starting prompt is what a new session — and
// a child the Core spawns from it — actually begins with, but nothing can edit it afterwards. A message
// block can, and it follows the custom instructions' rules: it goes out on the first message, after a
// change, after a compaction or a clear, after the copy the agent had may be lost, and every 20 messages.
// It keeps its own table and its own hash, so modes never spend Paul's custom-instructions budget and a
// change to one never resends the other.
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  getThread,
  latestContextResetSequence,
  threadModeInstructions as sent,
  type DbQueryConnection,
} from "@cloudroom/db";
import { LEAN_MODE_TEXT, SHORT_MODE_TEXT } from "./thread-mode-texts.js";

export { LEAN_MODE_TEXT, SHORT_MODE_TEXT };

export interface ThreadModes {
  short: boolean;
  lean: boolean;
}

/** A thread row's modes. Null is a thread from before the toggles, and it's off until Paul flips it. */
export function modesOf(
  thread:
    | { shortMode?: boolean | null; leanMode?: boolean | null }
    | null
    | undefined,
): ThreadModes {
  return { short: thread?.shortMode === true, lean: thread?.leanMode === true };
}

const OFF = {
  short:
    "Short mode is off. Earlier Short mode instructions no longer apply, so answer at the length the work needs.",
  lean: "Lean mode is off. Earlier Lean mode instructions no longer apply.",
} as const;

/**
 * The modes section of a starting prompt, or undefined when both modes are off. Only the modes that are on
 * appear: a fresh session has nothing earlier to retract, and saying so would just be noise it carries for
 * the whole thread. The caller appends this beside the shared system prompt, never inside it, so turning
 * that prompt off in Settings doesn't take the modes with it.
 */
export function modesSection(modes: ThreadModes): string | undefined {
  const parts = [
    ...(modes.short ? [SHORT_MODE_TEXT] : []),
    ...(modes.lean ? [LEAN_MODE_TEXT] : []),
  ];
  return parts.length ? `## Thread modes\n\n${parts.join("\n\n")}` : undefined;
}

/**
 * What a message block says. Unlike a starting prompt, a block always states both modes, because the agent
 * may be holding an earlier copy of either one — in its starting prompt, in an earlier block, or, for the
 * harnesses the Core re-instructs every turn, in the prompt prepended to this very message. Silence about a
 * mode Paul just turned off would leave that copy standing.
 */
export function modesBlockText(modes: ThreadModes): string {
  return [
    "This thread's modes, as Paul has them set now. They replace any earlier mode instructions in this thread, including any in the prompt this session started with:",
    modes.short ? SHORT_MODE_TEXT : OFF.short,
    modes.lean ? LEAN_MODE_TEXT : OFF.lean,
  ].join("\n\n");
}

const RESEND_AFTER_MESSAGES = 20;
const hashOf = (modes: ThreadModes) =>
  createHash("sha256").update(modesBlockText(modes)).digest("hex").slice(0, 16);

/**
 * The harnesses whose Core driver prepends the session's starting prompt to every turn (cursor.rs
 * `instructions`/`prompt`), because an ACP session keeps no system prompt of its own. For those, a block
 * sent once isn't enough: the next message would arrive with the starting modes in front of it and nothing
 * behind them saying otherwise. They get the block with every message, where it lands last and wins.
 */
export function reinstructedEveryTurn(thread: {
  executionTarget?: string | null;
  providerId?: string | null;
}): boolean {
  return (
    thread.executionTarget === "cloud" &&
    (thread.providerId ?? "").startsWith("acp-")
  );
}

/**
 * The modes block this message must carry, or "" while the thread's agent still has the current one.
 * `fresh`: earlier messages may be gone (a new agent session, a rewind, an edited message), so send it again.
 * A thread that never had a mode on gets nothing at all — that's every thread from before the toggles, and
 * it stays exactly as it was until Paul flips one.
 */
export function dueModeInstructions(
  db: DbQueryConnection,
  threadId: string,
  fresh = false,
): string {
  const thread = getThread(db, threadId);
  if (!thread) return "";
  const modes = modesOf(thread);
  const anyOn = modes.short || modes.lean;
  const last = db.select().from(sent).where(eq(sent.threadId, threadId)).get();
  if (!anyOn && !last) return "";
  const hash = hashOf(modes);
  const resetAt = latestContextResetSequence(db, threadId);
  const has =
    last &&
    !fresh &&
    !last.resend &&
    last.resetAt === resetAt &&
    last.hash === hash;
  // Both modes off isn't worth repeating every 20 messages to a harness that keeps its own instructions;
  // a re-instructed one still needs it, because its starting prompt keeps saying the opposite.
  if (
    has &&
    !reinstructedEveryTurn(thread) &&
    (!anyOn || last.messages < RESEND_AFTER_MESSAGES)
  ) {
    db.update(sent)
      .set({ messages: last.messages + 1 })
      .where(eq(sent.threadId, threadId))
      .run();
    return "";
  }
  const row = { hash, resetAt, messages: 1, resend: false };
  db.insert(sent)
    .values({ threadId, ...row })
    .onConflictDoUpdate({ target: sent.threadId, set: row })
    .run();
  console.info(
    `Zendo modes: thread ${threadId} short=${modes.short} lean=${modes.lean} hash=${hash} block sent`,
  );
  return modesBlockText(modes);
}

/** The thread's copy may be gone: its message was cancelled or failed, or its agent got a new session. */
export function markModeInstructionsLost(
  db: DbQueryConnection,
  threadId: string,
): void {
  db.update(sent)
    .set({ resend: true })
    .where(eq(sent.threadId, threadId))
    .run();
}
