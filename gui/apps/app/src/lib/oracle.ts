import { useAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import type {
  ThreadTimelineResponse,
  TimelineRow,
} from "@cloudroom/server-contract";
import type { HandoffCapsuleBlock } from "./handoff-capsule";
import { createLocalStorageSyncStorage } from "./browser-storage";
import type { ReceiptsConfig } from "./receipts";

// War Room Oracle: "Ask the Oracle" convenes a panel of models on one
// question. Everything is decided on the convening sheet (Paul's
// design, locked 2026-12-12): the panellists are a checkbox pick from
// his harnesses + his curated OpenRouter list + local Qwen, the mode
// is blind-only or blind + deliberation (default blind), and the
// judge is one of the models or none (Paul rules).
//
// Execution is plain core sessions: one thread per panellist, spawned
// through the same useCreateThread plumbing as tweak #8's handoff.
// Round-one ballots are BLIND — the sessions are independent and no
// panellist ever sees another's answer. Deliberation (when picked)
// sends each panellist the OTHER ballots anonymised (Ballot A/B/C…)
// as a follow-up in its own thread; the original ballot stays on
// record beside the revision. The judge, when picked, is a separate
// fresh session that sees the question and every final ballot and
// must call out disagreements explicitly. Nothing is ever averaged
// into a single merged answer.
//
// This lib holds the durable run record (structure only — ballot text
// is re-derived from the panellist timelines whenever the results
// view opens), the timeline ballot extraction, the prompt builders,
// the .warroom sidecar markdown, and the sidecar client (the receipts
// service writes the sidecar into the project workspace and
// force-generates a receipt for every convening session — Oracle
// sessions are chat-only, so without that push they'd never get one).

export type OracleMode = "blind" | "deliberation";

export interface OracleModelPick {
  providerId: string;
  providerLabel: string;
  model: string;
  modelLabel: string;
}

export interface OraclePanellistRun extends OracleModelPick {
  /** `${providerId}::${model}` — the sheet's checkbox key. */
  key: string;
  threadId: string | null;
  /** The deliberation follow-up was sent to this panellist. */
  deliberationSent: boolean;
}

export interface OracleJudgeRun extends OracleModelPick {
  threadId: string | null;
}

export interface OracleSidecarReceipt {
  sessionId: string;
  path: string | null;
  totalCostUsd: number | null;
}

export interface OracleSidecarInfo {
  path: string | null;
  mirrorPath: string | null;
  receipts: OracleSidecarReceipt[];
}

export interface OracleRun {
  id: string;
  sourceThreadId: string;
  projectId: string;
  question: string;
  mode: OracleMode;
  includeContext: boolean;
  createdAtMs: number;
  panellists: OraclePanellistRun[];
  /** Labels of picks whose thread creation failed at convening time. */
  droppedPicks: string[];
  /** The deliberation follow-ups have been sent (or attempted). */
  deliberationStarted: boolean;
  judge: OracleJudgeRun | null;
  sidecar: OracleSidecarInfo | null;
}

export function oraclePickKey(providerId: string, model: string): string {
  return `${providerId}::${model}`;
}

// ------------------------------------------------------------------ runs

export const ORACLE_RUNS_STORAGE_KEY = "room.oracleRuns";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parsePick(value: unknown): OracleModelPick | null {
  if (!isRecord(value)) return null;
  const { providerId, providerLabel, model, modelLabel } = value;
  if (
    typeof providerId !== "string" ||
    typeof providerLabel !== "string" ||
    typeof model !== "string" ||
    typeof modelLabel !== "string"
  ) {
    return null;
  }
  return { providerId, providerLabel, model, modelLabel };
}

function parseRun(value: unknown): OracleRun | null {
  if (!isRecord(value)) return null;
  const {
    id,
    sourceThreadId,
    projectId,
    question,
    mode,
    includeContext,
    createdAtMs,
    panellists,
    droppedPicks,
    deliberationStarted,
    judge,
    sidecar,
  } = value;
  if (
    typeof id !== "string" ||
    typeof sourceThreadId !== "string" ||
    typeof projectId !== "string" ||
    typeof question !== "string" ||
    (mode !== "blind" && mode !== "deliberation") ||
    typeof createdAtMs !== "number" ||
    !Array.isArray(panellists)
  ) {
    return null;
  }
  const parsedPanellists: OraclePanellistRun[] = [];
  for (const entry of panellists) {
    const pick = parsePick(entry);
    if (!pick || !isRecord(entry)) return null;
    parsedPanellists.push({
      ...pick,
      key: oraclePickKey(pick.providerId, pick.model),
      threadId: typeof entry.threadId === "string" ? entry.threadId : null,
      deliberationSent: entry.deliberationSent === true,
    });
  }
  let parsedJudge: OracleJudgeRun | null = null;
  if (judge !== null && judge !== undefined) {
    const pick = parsePick(judge);
    if (!pick || !isRecord(judge)) return null;
    parsedJudge = {
      ...pick,
      threadId: typeof judge.threadId === "string" ? judge.threadId : null,
    };
  }
  let parsedSidecar: OracleSidecarInfo | null = null;
  if (isRecord(sidecar)) {
    const receipts: OracleSidecarReceipt[] = [];
    if (Array.isArray(sidecar.receipts)) {
      for (const entry of sidecar.receipts) {
        if (!isRecord(entry) || typeof entry.sessionId !== "string") {
          continue;
        }
        receipts.push({
          sessionId: entry.sessionId,
          path: typeof entry.path === "string" ? entry.path : null,
          totalCostUsd:
            typeof entry.totalCostUsd === "number"
              ? entry.totalCostUsd
              : null,
        });
      }
    }
    parsedSidecar = {
      path: typeof sidecar.path === "string" ? sidecar.path : null,
      mirrorPath:
        typeof sidecar.mirrorPath === "string" ? sidecar.mirrorPath : null,
      receipts,
    };
  }
  return {
    id,
    sourceThreadId,
    projectId,
    question,
    mode,
    includeContext: includeContext === true,
    createdAtMs,
    panellists: parsedPanellists,
    droppedPicks: Array.isArray(droppedPicks)
      ? droppedPicks.filter(
          (entry): entry is string => typeof entry === "string",
        )
      : [],
    deliberationStarted: deliberationStarted === true,
    judge: parsedJudge,
    sidecar: parsedSidecar,
  };
}

export function parseOracleRuns(
  storedValue: string | null,
  initialValue: Record<string, OracleRun>,
): Record<string, OracleRun> {
  if (storedValue === null) {
    return initialValue;
  }
  try {
    const parsed: unknown = JSON.parse(storedValue);
    if (!isRecord(parsed) || Array.isArray(parsed)) {
      return initialValue;
    }
    const runs: Record<string, OracleRun> = {};
    for (const [threadId, value] of Object.entries(parsed)) {
      const run = parseRun(value);
      if (run) runs[threadId] = run;
    }
    return runs;
  } catch {
    return initialValue;
  }
}

const oracleRunsStorage = createLocalStorageSyncStorage<
  Record<string, OracleRun>
>({
  parse: parseOracleRuns,
  serialize: (value) => JSON.stringify(value),
});

const oracleRunsAtom = atomWithStorage<Record<string, OracleRun>>(
  ORACLE_RUNS_STORAGE_KEY,
  {},
  oracleRunsStorage,
  { getOnInit: true },
);

/** The latest Oracle run per source thread, keyed by source thread id. */
export function useOracleRuns() {
  return useAtom(oracleRunsAtom);
}

// ------------------------------------------------------- ballot extraction

export interface OracleTurn {
  userText: string;
  assistantText: string;
  status: "pending" | "completed" | "error" | "interrupted" | null;
}

interface TurnAccumulator {
  userTexts: string[];
  assistantTexts: string[];
  status: OracleTurn["status"];
}

function walkOracleRows(
  rows: readonly TimelineRow[],
  turns: TurnAccumulator[],
  inherited: TurnAccumulator | null,
): void {
  let current = inherited;
  for (const row of rows) {
    if (row.kind === "turn") {
      if (inherited) {
        // A nested turn row flattens into the turn that contains it.
        if (row.children) walkOracleRows(row.children, turns, inherited);
      } else {
        const acc: TurnAccumulator = {
          userTexts: [],
          assistantTexts: [],
          status: row.status,
        };
        turns.push(acc);
        current = acc;
        if (row.children) walkOracleRows(row.children, turns, acc);
      }
    } else if (row.kind === "conversation") {
      // `initiator` exists only on user rows; system-initiated user
      // rows (probes, injections) are not part of the ballot.
      if (row.role === "user" && row.initiator === "system") continue;
      const text = row.text.trim();
      if (row.role === "assistant") {
        if (!current) {
          current = { userTexts: [], assistantTexts: [], status: null };
          turns.push(current);
        }
        if (text.length > 0) current.assistantTexts.push(text);
      } else if (inherited) {
        if (text.length > 0) inherited.userTexts.push(text);
      } else {
        current = {
          userTexts: text.length > 0 ? [text] : [],
          assistantTexts: [],
          status: null,
        };
        turns.push(current);
      }
    }
  }
}

/**
 * `select` for `useThreadTimeline`: the thread's turns in order, with
 * each turn's assistant text joined — turn 1 is the ballot, turn 2
 * (after the deliberation follow-up) is the revision.
 */
export function selectOracleTurns(
  data: ThreadTimelineResponse,
): OracleTurn[] {
  const turns: TurnAccumulator[] = [];
  walkOracleRows(data.rows, turns, null);
  return turns.map((turn) => ({
    userText: turn.userTexts.join("\n\n"),
    assistantText: turn.assistantTexts.join("\n\n"),
    status: turn.status,
  }));
}

// ------------------------------------------------------------ context block

const ORACLE_CONTEXT_BUDGET_CHARS = 40_000;
const ORACLE_CONTEXT_BLOCK_CHARS = 8_000;

/**
 * Renders the source thread's already-loaded conversation (the
 * tweak #8 capsule blocks) as plain context for a ballot prompt,
 * trimmed to a character budget. Returns null when there's nothing
 * worth carrying.
 */
export function buildOracleContextBlock(
  blocks: readonly HandoffCapsuleBlock[],
  hasOlderRows: boolean,
): string | null {
  const rendered: string[] = [];
  let used = 0;
  for (const block of blocks) {
    const label =
      block.kind === "user"
        ? "User"
        : block.kind === "assistant"
          ? "Assistant"
          : null;
    if (label === null) continue;
    const text =
      block.text.length > ORACLE_CONTEXT_BLOCK_CHARS
        ? `${block.text.slice(0, ORACLE_CONTEXT_BLOCK_CHARS)}…`
        : block.text;
    const segment = `${label}:\n${text}`;
    if (used + segment.length > ORACLE_CONTEXT_BUDGET_CHARS) break;
    rendered.push(segment);
    used += segment.length + 2;
  }
  if (rendered.length === 0) return null;
  const lines: string[] = [];
  if (hasOlderRows) {
    lines.push(
      "(The thread has older history that isn't included here — this is its most recently loaded part.)",
      "",
    );
  }
  lines.push(...rendered);
  return lines.join("\n\n");
}

// ------------------------------------------------------------ prompt builders

export function buildOracleBallotPrompt(args: {
  question: string;
  contextBlock: string | null;
}): string {
  const lines: string[] = [
    "You are a panellist in an Oracle convening in Zendo. Several AI models are being asked the same question independently: you will not see their answers, and they will not see yours. Answer on your own work alone — do not speculate about what the others might say.",
    "",
    "Answer the question directly and completely. Where you rely on a source, cite it. If part of the question can't be settled, say so plainly rather than guessing. Your answer is your ballot: it will be shown to the user in full, alongside the other ballots, with disagreements left visible.",
  ];
  if (args.contextBlock) {
    lines.push(
      "",
      "The question was asked from an ongoing thread. Its conversation so far, for context:",
      "",
      "--- Thread context ---",
      args.contextBlock,
      "--- End of thread context ---",
    );
  }
  lines.push("", "Question:", args.question.trim());
  return lines.join("\n");
}

export function buildOracleDeliberationPrompt(
  ballots: readonly { label: string; text: string }[],
): string {
  const lines: string[] = [
    "The other panellists in this Oracle convening have now answered the same question. Their ballots are below, anonymised — you don't know which models wrote them, and your own ballot is not shown back to you.",
    "",
  ];
  for (const ballot of ballots) {
    lines.push(`--- ${ballot.label} ---`, ballot.text, "");
  }
  lines.push(
    "Read them, then reply with your final position: revise your answer where another ballot convinced you, and hold where it didn't. Say explicitly what you changed (or that you hold) and why. Your reply becomes your final ballot; your original stays on record beside it.",
  );
  return lines.join("\n");
}

export function buildOracleJudgePrompt(args: {
  question: string;
  ballots: readonly {
    modelLabel: string;
    providerLabel: string;
    text: string;
  }[];
}): string {
  const lines: string[] = [
    "You are the judge of an Oracle convening in Zendo. Several AI panellists answered the question below independently (blind); some may then have revised after seeing each other's ballots. The final ballots follow, labelled by model — judging is not blind.",
    "",
    "Give a verdict: state the answer you find best supported, call out every material disagreement between the ballots explicitly (say who said what), and flag anything no ballot established. Do not average the positions into a mush — rule, and show the splits.",
    "",
    "Question:",
    args.question.trim(),
    "",
  ];
  for (const ballot of args.ballots) {
    lines.push(
      `--- Ballot — ${ballot.modelLabel} (${ballot.providerLabel}) ---`,
      ballot.text,
      "",
    );
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- sidecar

export function oracleSidecarFilename(
  question: string,
  now: Date,
): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
    now.getDate(),
  )}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const slug =
    question
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .split("-")
      .slice(0, 8)
      .join("-")
      .slice(0, 48)
      .replace(/-+$/g, "") || "convening";
  return `${stamp}-${slug}.md`;
}

export interface OracleBallotResult extends OracleModelPick {
  key: string;
  threadId: string | null;
  sessionId: string | null;
  ballot: string | null;
  revision: string | null;
  error: string | null;
}

export function buildOracleSidecarMarkdown(args: {
  run: OracleRun;
  ballots: readonly OracleBallotResult[];
  verdict: string | null;
  judgeError: string | null;
}): string {
  const { run } = args;
  const lines: string[] = [
    `# Oracle convening — ${run.question}`,
    "",
    `- **Convened:** ${new Date(run.createdAtMs).toLocaleString("en-US", {
      timeZone: "America/Chicago",
    })} CT`,
    `- **Asked from thread:** ${run.sourceThreadId}`,
    `- **Mode:** ${
      run.mode === "deliberation" ? "Blind + deliberation" : "Blind only"
    }`,
    `- **Judge:** ${
      run.judge
        ? `${run.judge.modelLabel} (${run.judge.providerLabel}) — a separate session`
        : "None — Paul rules"
    }`,
    `- **Thread context included:** ${run.includeContext ? "yes" : "no"}`,
    `- **Panellists:** ${run.panellists
      .map((p) => `${p.modelLabel} (${p.providerLabel})`)
      .join(", ")}`,
  ];
  if (run.droppedPicks.length > 0) {
    lines.push(
      `- **Picks that failed to start:** ${run.droppedPicks.join(", ")}`,
    );
  }
  if (run.judge) {
    lines.push("", "## Verdict", "");
    if (args.verdict) {
      lines.push(args.verdict);
    } else if (args.judgeError) {
      lines.push(`The judge's session failed: ${args.judgeError}`);
    } else {
      lines.push("The judge's session produced no verdict.");
    }
  }
  lines.push("", "## Ballots", "");
  for (const ballot of args.ballots) {
    lines.push(
      `### ${ballot.modelLabel} (${ballot.providerLabel})`,
      "",
      `- Thread: ${ballot.threadId ?? "—"}`,
      `- Session: ${ballot.sessionId ?? "—"}`,
      "",
    );
    if (ballot.error) {
      lines.push(`This panellist's session failed: ${ballot.error}`, "");
      continue;
    }
    lines.push(ballot.ballot ?? "(no answer recorded)", "");
    if (ballot.revision !== null) {
      lines.push("#### Revised ballot (after deliberation)", "");
      lines.push(ballot.revision, "");
    }
  }
  lines.push(
    "---",
    "_Saved by Zendo's Oracle. Ballots were cast blind; disagreements are shown, never averaged away. Costs for this convening are on each session's receipt (generated by warroom-receipts)._",
    "",
  );
  return lines.join("\n");
}

// ------------------------------------------------------------ sidecar client

export interface OracleSidecarResult {
  path: string | null;
  mirrorPath: string | null;
  receipts: OracleSidecarReceipt[];
}

export type PostOracleSidecarOutcome =
  | { status: "ok"; result: OracleSidecarResult }
  | { status: "error"; message: string };

const SIDECAR_TIMEOUT_MS = 120_000;

/**
 * Hands the convening's sidecar markdown to the receipts service,
 * which writes it into the project workspace (.warroom/oracle/) with
 * a backup-covered mirror, and force-generates a receipt for every
 * convening session (the convening's cost record).
 */
export async function postOracleSidecar(
  config: ReceiptsConfig,
  body: {
    sessionId: string;
    filename: string;
    content: string;
    receiptSessionIds: string[];
  },
): Promise<PostOracleSidecarOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SIDECAR_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${config.serviceUrl}/oracle-sidecar`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        session_id: body.sessionId,
        filename: body.filename,
        content: body.content,
        receipt_session_ids: body.receiptSessionIds,
      }),
      signal: controller.signal,
    });
  } catch {
    return {
      status: "error",
      message:
        "Couldn't reach the receipts service on your server, so the sidecar wasn't saved. The ballots are still in their threads.",
    };
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    return {
      status: "error",
      message: `The receipts service answered with an error (HTTP ${response.status}), so the sidecar wasn't saved.`,
    };
  }
  const parsed: unknown = await response.json().catch(() => null);
  if (!isRecord(parsed)) {
    return {
      status: "error",
      message: "The receipts service sent back something unreadable.",
    };
  }
  const receipts: OracleSidecarReceipt[] = [];
  if (Array.isArray(parsed.receipts)) {
    for (const entry of parsed.receipts) {
      if (!isRecord(entry) || typeof entry.session_id !== "string") {
        continue;
      }
      receipts.push({
        sessionId: entry.session_id,
        path: typeof entry.path === "string" ? entry.path : null,
        totalCostUsd:
          typeof entry.total_cost_usd === "number"
            ? entry.total_cost_usd
            : null,
      });
    }
  }
  return {
    status: "ok",
    result: {
      path: typeof parsed.path === "string" ? parsed.path : null,
      mirrorPath:
        typeof parsed.mirror_path === "string" ? parsed.mirror_path : null,
      receipts,
    },
  };
}
