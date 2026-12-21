import type {
  ThreadTimelineResponse,
  TimelineRow,
} from "@cloudroom/server-contract";

// War Room tweak #8: the "Continue in another harness" capsule.
//
// A live thread is bound to its harness — its agent session can't be
// re-homed — so picking a different harness in an existing thread's
// composer used to be a dead pick on Paul's Core. The honest version of
// that gesture: a new thread in the picked harness whose first message
// is this capsule — a plain-text carry-over of the conversation so far,
// built entirely from the timeline rows the GUI already has loaded for
// the open thread (no core changes, no extra fetches).
//
// Limits, by design: only the rows currently loaded in the client are
// carried (the timeline's older pages are not fetched, and turns whose
// children were never expanded contribute nothing), and the
// conversation is trimmed to a character budget — first user message
// plus the most recent turns, with the elision stated in the capsule.

export type HandoffCapsuleBlock =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "note"; text: string };

export interface HandoffCapsuleSource {
  blocks: HandoffCapsuleBlock[];
  /** The thread has older timeline rows the client hasn't loaded. */
  hasOlderRows: boolean;
}

const CAPSULE_BUDGET_CHARS = 60_000;
const MAX_BLOCK_CHARS = 12_000;
const MAX_COMMAND_NOTE_CHARS = 160;
const MAX_SYSTEM_NOTE_CHARS = 300;

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}…`;
}

function pushBlock(
  blocks: HandoffCapsuleBlock[],
  block: HandoffCapsuleBlock,
): void {
  // Collapse runs of identical notes (the same command re-run, the same
  // file saved twice in a row) — they add bulk, not context.
  const last = blocks[blocks.length - 1];
  if (last && last.kind === "note" && block.kind === "note" && last.text === block.text) {
    return;
  }
  blocks.push(block);
}

function collectBlocks(
  rows: readonly TimelineRow[],
  blocks: HandoffCapsuleBlock[],
): void {
  for (const row of rows) {
    if (row.kind === "conversation") {
      const text = row.text.trim();
      if (text.length === 0) continue;
      if (row.role === "assistant") {
        pushBlock(blocks, {
          kind: "assistant",
          text: truncate(text, MAX_BLOCK_CHARS),
        });
      } else if (row.initiator === "system") {
        pushBlock(blocks, {
          kind: "note",
          text: `[system note: ${truncate(text, MAX_SYSTEM_NOTE_CHARS)}]`,
        });
      } else {
        pushBlock(blocks, {
          kind: "user",
          text: truncate(text, MAX_BLOCK_CHARS),
        });
      }
    } else if (row.kind === "work") {
      // Tool noise is trimmed to brief notes; everything else about a
      // work row (outputs, diffs, args) stays behind in the old thread.
      if (row.workKind === "command") {
        const command = row.command.trim().split("\n")[0] ?? "";
        if (command.length > 0) {
          pushBlock(blocks, {
            kind: "note",
            text: `[ran: ${truncate(command, MAX_COMMAND_NOTE_CHARS)}]`,
          });
        }
      } else if (row.workKind === "file-change") {
        pushBlock(blocks, {
          kind: "note",
          text: `[edited: ${row.change.path}]`,
        });
      }
    } else if (row.kind === "turn") {
      // A turn whose children were never loaded (summarised history)
      // contributes nothing — see the limits note at the top.
      if (row.children) collectBlocks(row.children, blocks);
    }
  }
}

/** `select` for `useThreadTimeline`: the capsule source for a thread. */
export function selectHandoffCapsuleSource(
  data: ThreadTimelineResponse,
): HandoffCapsuleSource {
  const blocks: HandoffCapsuleBlock[] = [];
  collectBlocks(data.rows, blocks);
  return { blocks, hasOlderRows: data.timelinePage.hasOlderRows };
}

function renderBlock(block: HandoffCapsuleBlock): string {
  switch (block.kind) {
    case "user":
      return `User:\n${block.text}`;
    case "assistant":
      return `Assistant:\n${block.text}`;
    case "note":
      return block.text;
  }
}

/**
 * Applies the character budget: every block when it fits; otherwise the
 * first user block plus the longest fitting tail of most-recent blocks,
 * with an elision line where blocks were dropped.
 */
function budgetSegments(blocks: readonly HandoffCapsuleBlock[]): string[] {
  const segments = blocks.map(renderBlock);
  const total = segments.reduce((sum, segment) => sum + segment.length + 2, 0);
  if (total <= CAPSULE_BUDGET_CHARS) return segments;

  const firstUserIndex = blocks.findIndex((block) => block.kind === "user");
  const anchorIndex = firstUserIndex >= 0 ? firstUserIndex : 0;
  const kept = new Set<number>([anchorIndex]);
  let remaining =
    CAPSULE_BUDGET_CHARS - (segments[anchorIndex]?.length ?? 0) - 64;
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    if (index === anchorIndex) continue;
    const segment = segments[index];
    if (segment === undefined || segment.length + 2 > remaining) break;
    kept.add(index);
    remaining -= segment.length + 2;
  }

  const ordered = [...kept].sort((a, b) => a - b);
  const result: string[] = [];
  let previous = -1;
  for (const index of ordered) {
    const segment = segments[index];
    if (segment === undefined) continue;
    const gap = previous < 0 ? index : index - previous - 1;
    if (gap > 0) {
      result.push(
        `[… ${gap} earlier message${gap === 1 ? "" : "s"} elided to fit the handoff …]`,
      );
    }
    result.push(segment);
    previous = index;
  }
  return result;
}

export interface BuildHandoffCapsuleArgs {
  /** Display name of the harness the conversation started in. */
  sourceProviderName: string;
  /** The model the source thread is running, when known. */
  sourceModel: string | null;
  /** The source thread's working folder, when known. */
  workspacePath?: string | null;
  blocks: readonly HandoffCapsuleBlock[];
  /** True when the source thread has older rows that weren't loaded. */
  hasOlderRows: boolean;
  /** Whatever Paul had typed in the composer, carried as his next message. */
  typedText: string;
}

export function buildHandoffCapsule(args: BuildHandoffCapsuleArgs): string {
  const lines: string[] = [
    `You are continuing a conversation that started in ${args.sourceProviderName}${
      args.sourceModel ? ` (model ${args.sourceModel})` : ""
    }. The user switched harnesses; pick up where it left off.${
      args.workspacePath ? ` Working folder: ${args.workspacePath}.` : ""
    }`,
  ];
  if (args.hasOlderRows) {
    lines.push(
      "Note: the original thread has older history that isn't included below — this carry-over covers the most recently loaded part of it.",
    );
  }
  lines.push("", "--- Conversation carried over ---", "");
  lines.push(...budgetSegments(args.blocks));
  lines.push(
    "",
    "--- End of carried-over conversation ---",
    "",
    "The user's next message follows.",
  );
  const typed = args.typedText.trim();
  if (typed.length > 0) {
    lines.push("", typed);
  }
  return lines.join("\n");
}
