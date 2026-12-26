import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router";
import { Button } from "@cloudroom/shared-ui/button";
import { Checkbox } from "@cloudroom/shared-ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cloudroom/shared-ui/dialog";
import { Icon } from "@cloudroom/shared-ui/icon";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import { RadioGroup, RadioGroupItem } from "@cloudroom/shared-ui/radio-group";
import { Textarea } from "@cloudroom/shared-ui/textarea";
import { MarkdownPreview } from "@/components/ui/markdown-preview.js";
import {
  useCreateThread,
  useSendThreadMessage,
} from "@/hooks/mutations/thread-runtime-mutations";
import {
  cloudHarness,
  cloudHarnessOption,
  useCloudroomConnection,
  useCloudroomThread,
} from "@/hooks/queries/cloudroom-queries";
import { useThread, useThreadTimeline } from "@/hooks/queries/thread-queries";
import { selectHandoffCapsuleSource } from "@/lib/handoff-capsule";
import {
  buildOracleBallotPrompt,
  buildOracleContextBlock,
  buildOracleDeliberationPrompt,
  buildOracleJudgePrompt,
  buildOracleSidecarMarkdown,
  oraclePickKey,
  oracleSidecarFilename,
  postOracleSidecar,
  selectOracleTurns,
  useOracleRuns,
  type OracleBallotResult,
  type OracleMode,
  type OracleModelPick,
  type OraclePanellistRun,
  type OracleRun,
  type OracleTurn,
} from "@/lib/oracle";
import {
  openRouterModelDisplayName,
  openRouterPiModelId,
  useOpenRouterCatalogNamesValue,
  useOpenRouterModelSelectionValue,
} from "@/lib/openrouter-models";
import { getReceiptsConfig } from "@/lib/receipts";
import { getThreadRoutePath } from "@/lib/route-paths";

// "Ask the Oracle" — see lib/oracle.ts for the design. The button
// lives in the thread header beside Receipt; the dialog is first the
// convening sheet (question, panellist checkboxes, mode, judge —
// everything decided there, per Paul's locked design) and then the
// results view, which watches the panellist threads, runs the
// deliberation and judge steps when their turn comes, and saves the
// .warroom sidecar + receipts when the convening settles.

export interface OraclePoolModel {
  model: string;
  modelLabel: string;
}

export interface OraclePoolGroup {
  providerId: string;
  providerLabel: string;
  note: string | null;
  models: OraclePoolModel[];
}

const HARNESS_CORE_IDS = ["claude-code", "opencode", "antigravity"];

/**
 * The panellist pool: Paul's harness models from the cloud core's own
 * profiles, plus his curated OpenRouter list (run through Pi) and
 * the Core's Pi default. Codex is deliberately absent — it is
 * dormant (no ChatGPT sign-in, Paul's ruling 2026-12-12). Local Qwen
 * rides in the OpenCode group under its deb-gpu model id.
 *
 * Exported for the app thread panel, which picks its four roles from
 * this same pool rather than growing a second one that could drift.
 */
export function useOraclePool() {
  const connection = useCloudroomConnection(true);
  const curated = useOpenRouterModelSelectionValue();
  const catalogNames = useOpenRouterCatalogNamesValue();
  const groups = useMemo<OraclePoolGroup[]>(() => {
    const status = connection.data;
    if (!status) return [];
    const out: OraclePoolGroup[] = [];
    for (const coreId of HARNESS_CORE_IDS) {
      const option = cloudHarnessOption(coreId);
      if (!option) continue;
      const profile = cloudHarness(status, option.id);
      const models = (profile?.models ?? []).map((entry) => ({
        model: entry.model,
        modelLabel: entry.model.startsWith("deb-gpu")
          ? `${entry.model} · local (deb-gpu)`
          : entry.model,
      }));
      if (models.length === 0) continue;
      out.push({
        providerId: option.id,
        providerLabel: option.label === "opencode" ? "OpenCode" : option.label,
        note:
          coreId === "opencode"
            ? "Local models live here — Qwen runs on deb-gpu."
            : null,
        models,
      });
    }
    const piProfile = cloudHarness(status, "pi");
    const piModels: OraclePoolModel[] = [];
    const seen = new Set<string>();
    for (const bare of curated) {
      const full = openRouterPiModelId(bare);
      if (seen.has(full)) continue;
      seen.add(full);
      piModels.push({
        model: full,
        modelLabel: openRouterModelDisplayName(full, catalogNames),
      });
    }
    if (piProfile?.provider && piProfile?.model) {
      const full = `${piProfile.provider}/${piProfile.model}`;
      if (!seen.has(full)) {
        piModels.push({
          model: full,
          modelLabel: openRouterModelDisplayName(full, catalogNames),
        });
      }
    }
    if (piModels.length > 0) {
      out.push({
        providerId: "pi",
        providerLabel: "Pi · OpenRouter",
        note: "Your curated OpenRouter list, run through Pi.",
        models: piModels,
      });
    }
    return out;
  }, [connection.data, curated, catalogNames]);
  return { groups, isPending: connection.isPending };
}

// ------------------------------------------------------------ convening sheet

function OracleConveningSheet(props: {
  threadId: string;
  projectId: string;
  hasExistingRun: boolean;
  onConvened: (run: OracleRun) => void;
  onShowResults: () => void;
}) {
  const { groups, isPending } = useOraclePool();
  const createThread = useCreateThread();
  const timeline = useThreadTimeline(props.threadId, {
    select: selectHandoffCapsuleSource,
  });
  const lastUserText = useMemo(() => {
    const blocks = timeline.data?.blocks ?? [];
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      const block = blocks[i];
      if (block && block.kind === "user") return block.text;
    }
    return "";
  }, [timeline.data]);

  const [questionDraft, setQuestionDraft] = useState<string | null>(null);
  const question = questionDraft ?? lastUserText;
  const [includeContext, setIncludeContext] = useState(true);
  const [picks, setPicks] = useState<ReadonlySet<string>>(new Set());
  const [mode, setMode] = useState<OracleMode>("blind");
  const [judgeKey, setJudgeKey] = useState("none");
  const [convening, setConvening] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pickByKey = useMemo(() => {
    const map = new Map<string, OracleModelPick>();
    for (const group of groups) {
      for (const entry of group.models) {
        map.set(oraclePickKey(group.providerId, entry.model), {
          providerId: group.providerId,
          providerLabel: group.providerLabel,
          model: entry.model,
          modelLabel: entry.modelLabel,
        });
      }
    }
    return map;
  }, [groups]);

  const effectiveJudgeKey =
    judgeKey !== "none" && picks.has(judgeKey) ? judgeKey : "none";
  const canConvene =
    !convening && question.trim().length > 0 && picks.size >= 2;

  const togglePick = (key: string, checked: boolean) => {
    setPicks((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  };

  const convene = async () => {
    const picked = [...picks]
      .map((key) => pickByKey.get(key))
      .filter((pick): pick is OracleModelPick => pick !== undefined);
    if (picked.length < 2 || convening) return;
    setConvening(true);
    setError(null);
    const contextBlock = includeContext
      ? buildOracleContextBlock(
          timeline.data?.blocks ?? [],
          timeline.data?.hasOlderRows ?? false,
        )
      : null;
    const prompt = buildOracleBallotPrompt({
      question: question.trim(),
      contextBlock,
    });
    const title = `Oracle: ${question.trim().replace(/\s+/g, " ")}`.slice(
      0,
      80,
    );
    const panellists: OraclePanellistRun[] = [];
    const dropped: string[] = [];
    for (const pick of picked) {
      setProgress(
        `Starting ${pick.modelLabel}… (${panellists.length + dropped.length + 1} of ${picked.length})`,
      );
      try {
        const created = await createThread.mutateAsync({
          projectId: props.projectId,
          providerId: pick.providerId,
          model: pick.model,
          title,
          permissionMode: "full",
          executionInputSources: {
            providerId: "explicit",
            model: "explicit",
            permissionMode: "explicit",
          },
          environment: { type: "project-default" },
          executionTarget: "cloud",
          input: [{ type: "text", text: prompt, mentions: [] }],
        });
        panellists.push({
          ...pick,
          key: oraclePickKey(pick.providerId, pick.model),
          threadId: created.id,
          deliberationSent: false,
        });
      } catch {
        dropped.push(`${pick.modelLabel} (${pick.providerLabel})`);
      }
    }
    setConvening(false);
    setProgress(null);
    if (panellists.length === 0) {
      setError(
        "None of the panellist threads could be started — nothing was convened. Try again in a moment.",
      );
      return;
    }
    const judgePick =
      effectiveJudgeKey !== "none"
        ? (pickByKey.get(effectiveJudgeKey) ?? null)
        : null;
    props.onConvened({
      id: `oracle-${Date.now()}`,
      sourceThreadId: props.threadId,
      projectId: props.projectId,
      question: question.trim(),
      mode,
      includeContext,
      createdAtMs: Date.now(),
      panellists,
      droppedPicks: dropped,
      deliberationStarted: false,
      judge: judgePick ? { ...judgePick, threadId: null } : null,
      sidecar: null,
    });
  };

  return (
    <>
      <DialogHeader className="shrink-0">
        <DialogTitle>Ask the Oracle</DialogTitle>
        <DialogDescription>
          Convene a panel of your models on one question. Round-one
          ballots are blind — no panellist sees another's answer — and
          disagreements are shown, never averaged away. Everything is
          decided on this sheet.
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pr-1">
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Question</span>
          <Textarea
            rows={3}
            value={question}
            onChange={(event) => setQuestionDraft(event.target.value)}
            placeholder="What do you want the panel to rule on?"
          />
          <label className="flex cursor-pointer items-center gap-2.5 text-sm">
            <Checkbox
              checked={includeContext}
              onCheckedChange={(checked) =>
                setIncludeContext(checked === true)
              }
            />
            <span>
              Include this thread's conversation as context
              <span className="block text-xs text-muted-foreground">
                The panellists get the thread so far, the way a
                cross-harness handoff would carry it.
              </span>
            </span>
          </label>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">
            Panellists{" "}
            <span className="font-normal text-muted-foreground">
              — tick as many as you want (at least two)
            </span>
          </span>
          {isPending ? (
            <p className="text-sm text-muted-foreground">
              Loading your models from the cloud core…
            </p>
          ) : groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No models came back from the cloud core. Check the
              connection and try again.
            </p>
          ) : (
            groups.map((group) => (
              <div key={group.providerId} className="flex flex-col gap-1.5">
                <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  {group.providerLabel}
                  {group.note ? (
                    <span className="ml-2 font-normal normal-case">
                      {group.note}
                    </span>
                  ) : null}
                </span>
                <div className="divide-y divide-border overflow-hidden rounded-xl bg-surface-recessed">
                  {group.models.map((entry) => {
                    const key = oraclePickKey(group.providerId, entry.model);
                    return (
                      <label
                        key={key}
                        className="flex cursor-pointer items-center gap-2.5 px-3 py-2"
                      >
                        <Checkbox
                          checked={picks.has(key)}
                          onCheckedChange={(checked) =>
                            togglePick(key, checked === true)
                          }
                        />
                        <span className="min-w-0 flex-1 truncate text-sm">
                          {entry.modelLabel}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {entry.model}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Mode</span>
          <RadioGroup
            value={mode}
            onValueChange={(value) => setMode(value as OracleMode)}
            className="gap-2"
          >
            <label className="flex cursor-pointer items-start gap-2.5">
              <RadioGroupItem value="blind" className="mt-0.5" />
              <span>
                <span className="block text-sm">Blind only</span>
                <span className="block text-xs text-muted-foreground">
                  One independent ballot from each panellist. Fastest,
                  and the disagreements stay raw.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5">
              <RadioGroupItem value="deliberation" className="mt-0.5" />
              <span>
                <span className="block text-sm">
                  Blind + deliberation
                </span>
                <span className="block text-xs text-muted-foreground">
                  After round one, each panellist sees the others'
                  ballots (anonymised) and may revise or hold. The
                  originals stay on record beside the revisions.
                </span>
              </span>
            </label>
          </RadioGroup>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Judge</span>
          <RadioGroup
            value={effectiveJudgeKey}
            onValueChange={setJudgeKey}
            className="gap-2"
          >
            <label className="flex cursor-pointer items-start gap-2.5">
              <RadioGroupItem value="none" className="mt-0.5" />
              <span>
                <span className="block text-sm">None — I rule</span>
                <span className="block text-xs text-muted-foreground">
                  The ballots side by side are the summary.
                </span>
              </span>
            </label>
            {[...picks].map((key) => {
              const pick = pickByKey.get(key);
              if (!pick) return null;
              return (
                <label
                  key={key}
                  className="flex cursor-pointer items-start gap-2.5"
                >
                  <RadioGroupItem value={key} className="mt-0.5" />
                  <span>
                    <span className="block text-sm">
                      {pick.modelLabel}{" "}
                      <span className="text-muted-foreground">
                        ({pick.providerLabel})
                      </span>
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      Judges from a separate session, with every final
                      ballot in front of it.
                    </span>
                  </span>
                </label>
              );
            })}
          </RadioGroup>
          {picks.size === 0 ? (
            <p className="text-xs text-muted-foreground">
              Tick panellists above to offer one of them as judge.
            </p>
          ) : null}
        </div>

        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : null}
        {progress ? (
          <p className="text-sm text-muted-foreground">{progress}</p>
        ) : null}
      </div>
      <DialogFooter className="shrink-0">
        {props.hasExistingRun ? (
          <Button
            type="button"
            variant="ghost"
            onClick={props.onShowResults}
            disabled={convening}
          >
            Latest convening
          </Button>
        ) : null}
        <Button
          type="button"
          onClick={() => void convene()}
          disabled={!canConvene}
        >
          {convening
            ? "Convening…"
            : `Convene ${picks.size > 0 ? `(${picks.size})` : ""}`}
        </Button>
      </DialogFooter>
    </>
  );
}

// --------------------------------------------------------------- results view

interface BallotSnapshot {
  sessionId: string | null;
  turns: OracleTurn[];
  threadStatus: string | null;
}

function OracleThreadWatcher(props: {
  threadId: string;
  onSnapshot: (snapshot: BallotSnapshot) => void;
}) {
  const timeline = useThreadTimeline(props.threadId, {
    select: selectOracleTurns,
  });
  const thread = useThread(props.threadId);
  const cloudThread = useCloudroomThread(props.threadId, true);
  const snapshot = useMemo<BallotSnapshot>(
    () => ({
      sessionId: cloudThread.data?.sessionId ?? null,
      turns: timeline.data ?? [],
      threadStatus: thread.data?.status ?? null,
    }),
    [cloudThread.data, thread.data, timeline.data],
  );
  const signature = JSON.stringify(snapshot);
  const lastSentRef = useRef("");
  useEffect(() => {
    if (signature !== lastSentRef.current) {
      lastSentRef.current = signature;
      props.onSnapshot(snapshot);
    }
  }, [props, signature, snapshot]);
  return null;
}

type BallotPhase = "waiting" | "running" | "done" | "error";

function turnPhase(
  turn: OracleTurn | undefined,
  threadStatus: string | null,
): BallotPhase {
  if (!turn) return "waiting";
  if (turn.status === "error" || turn.status === "interrupted") {
    return "error";
  }
  if (threadStatus === "error") return "error";
  if (turn.assistantText.trim().length === 0) {
    return turn.status === "completed" ? "error" : "running";
  }
  if (turn.status === "pending") return "running";
  if (turn.status === "completed") return "done";
  return threadStatus === "idle" ? "done" : "running";
}

interface PanellistState {
  panellist: OraclePanellistRun;
  sessionId: string | null;
  ballotText: string | null;
  ballotPhase: BallotPhase;
  revisionText: string | null;
  revisionPhase: BallotPhase;
  finalText: string | null;
  isFinal: boolean;
  error: string | null;
}

function OracleResults(props: {
  run: OracleRun;
  onUpdateRun: (run: OracleRun) => void;
  onNewConvening: () => void;
  onClose: () => void;
}) {
  const { run } = props;
  const navigate = useNavigate();
  const createThread = useCreateThread();
  const sendMessage = useSendThreadMessage();
  const [snapshots, setSnapshots] = useState<
    Record<string, BallotSnapshot>
  >({});
  const [sidecarError, setSidecarError] = useState<string | null>(null);
  const [sidecarRetryNonce, setSidecarRetryNonce] = useState(0);
  const deliberationInFlightRef = useRef(false);
  const judgeInFlightRef = useRef(false);
  const sidecarInFlightRef = useRef(false);

  const handleSnapshot = useCallback(
    (key: string) => (snapshot: BallotSnapshot) => {
      setSnapshots((prev) => ({ ...prev, [key]: snapshot }));
    },
    [],
  );

  const states = useMemo<PanellistState[]>(
    () =>
      run.panellists.map((panellist) => {
        const snapshot = panellist.threadId
          ? snapshots[panellist.key]
          : undefined;
        const threadStatus = snapshot?.threadStatus ?? null;
        const ballotTurn = snapshot?.turns[0];
        const ballotPhase = panellist.threadId
          ? turnPhase(ballotTurn, threadStatus)
          : "error";
        const ballotText =
          ballotPhase === "done" ? (ballotTurn?.assistantText ?? null) : null;
        const revisionTurn = snapshot?.turns[1];
        const revisionPhase = panellist.deliberationSent
          ? turnPhase(revisionTurn, threadStatus)
          : "waiting";
        const revisionText =
          revisionPhase === "done"
            ? (revisionTurn?.assistantText ?? null)
            : null;
        const roundOneSettled =
          ballotPhase === "done" || ballotPhase === "error";
        const revisionSettled =
          run.mode === "blind" ||
          !run.deliberationStarted ||
          !panellist.deliberationSent ||
          revisionPhase === "done" ||
          revisionPhase === "error";
        const error =
          panellist.threadId === null
            ? "This panellist's thread couldn't be started."
            : ballotPhase === "error"
              ? "The session ended without a ballot."
              : panellist.deliberationSent && revisionPhase === "error"
                ? "The deliberation round failed — the round-one ballot stands."
                : null;
        return {
          panellist,
          sessionId: snapshot?.sessionId ?? null,
          ballotText,
          ballotPhase,
          revisionText,
          revisionPhase,
          finalText: revisionText ?? ballotText,
          isFinal: roundOneSettled && revisionSettled,
          error,
        };
      }),
    [run, snapshots],
  );

  const judgeSnapshot = run.judge?.threadId
    ? snapshots["__judge"]
    : undefined;
  const judgeTurn = judgeSnapshot?.turns[0];
  const judgePhase: BallotPhase = !run.judge
    ? "done"
    : !run.judge.threadId
      ? "waiting"
      : turnPhase(judgeTurn, judgeSnapshot?.threadStatus ?? null);
  const verdict =
    judgePhase === "done" ? (judgeTurn?.assistantText ?? null) : null;

  const allBallotsSettled = states.every(
    (state) =>
      state.ballotPhase === "done" || state.ballotPhase === "error",
  );
  const doneCount = states.filter(
    (state) => state.ballotPhase === "done",
  ).length;
  const allFinal = states.every((state) => state.isFinal);
  const conveningSettled =
    allFinal && (!run.judge || judgePhase === "done" || judgePhase === "error");

  // Deliberation: once every round-one ballot is in, each panellist
  // that answered gets the OTHERS' ballots, anonymised and rotated
  // per recipient, as a follow-up in its own thread.
  useEffect(() => {
    if (
      run.mode !== "deliberation" ||
      run.deliberationStarted ||
      !allBallotsSettled ||
      doneCount < 2 ||
      deliberationInFlightRef.current
    ) {
      return;
    }
    deliberationInFlightRef.current = true;
    const answered = states.filter(
      (state) => state.ballotPhase === "done" && state.panellist.threadId,
    );
    props.onUpdateRun({ ...run, deliberationStarted: true });
    void (async () => {
      let latest = { ...run, deliberationStarted: true };
      for (let index = 0; index < answered.length; index += 1) {
        const target = answered[index];
        if (!target) continue;
        const others = answered
          .filter((state) => state.panellist.key !== target.panellist.key)
          .map((state) => state.ballotText ?? "");
        if (others.length === 0) continue;
        const start = others.length > 0 ? index % others.length : 0;
        const rotated = [
          ...others.slice(start),
          ...others.slice(0, start),
        ].map((text, offset) => ({
          label: `Ballot ${String.fromCharCode(65 + offset)}`,
          text,
        }));
        try {
          await sendMessage.mutateAsync({
            id: target.panellist.threadId as string,
            input: [
              {
                type: "text",
                text: buildOracleDeliberationPrompt(rotated),
                mentions: [],
              },
            ],
            mode: "queue-if-active",
          });
          latest = {
            ...latest,
            panellists: latest.panellists.map((entry) =>
              entry.key === target.panellist.key
                ? { ...entry, deliberationSent: true }
                : entry,
            ),
          };
          props.onUpdateRun(latest);
        } catch {
          // The send mutation surfaces its own error; this panellist
          // simply keeps its round-one ballot as final.
        }
      }
    })();
  }, [allBallotsSettled, doneCount, props, run, sendMessage, states]);

  // Judge: once the final ballots are in, a fresh session in the
  // judge's harness/model rules on them.
  useEffect(() => {
    if (
      !run.judge ||
      run.judge.threadId ||
      !allFinal ||
      judgeInFlightRef.current
    ) {
      return;
    }
    judgeInFlightRef.current = true;
    const judge = run.judge;
    const ballots = states
      .filter((state) => state.finalText !== null)
      .map((state) => ({
        modelLabel: state.panellist.modelLabel,
        providerLabel: state.panellist.providerLabel,
        text: state.finalText as string,
      }));
    void (async () => {
      try {
        const created = await createThread.mutateAsync({
          projectId: run.projectId,
          providerId: judge.providerId,
          model: judge.model,
          title: `Oracle judge: ${run.question.replace(/\s+/g, " ")}`.slice(
            0,
            80,
          ),
          permissionMode: "full",
          executionInputSources: {
            providerId: "explicit",
            model: "explicit",
            permissionMode: "explicit",
          },
          environment: { type: "project-default" },
          executionTarget: "cloud",
          input: [
            {
              type: "text",
              text: buildOracleJudgePrompt({
                question: run.question,
                ballots,
              }),
              mentions: [],
            },
          ],
        });
        props.onUpdateRun({
          ...run,
          judge: { ...judge, threadId: created.id },
        });
      } catch {
        judgeInFlightRef.current = false;
      }
    })();
  }, [allFinal, createThread, props, run, states]);

  // Sidecar + receipts: when the convening settles, hand the
  // markdown to the receipts service, which writes it into the
  // project workspace and generates a receipt per session.
  useEffect(() => {
    if (!conveningSettled || run.sidecar || sidecarInFlightRef.current) {
      return;
    }
    // Wait until the judge's core session id has resolved too, so
    // its receipt is part of the convening's cost record.
    if (run.judge && !judgeSnapshot?.sessionId) return;
    const anchorState =
      states.find((state) => state.sessionId) ??
      (judgeSnapshot?.sessionId
        ? { sessionId: judgeSnapshot.sessionId }
        : undefined);
    if (!anchorState?.sessionId) return;
    const config = getReceiptsConfig();
    if (!config) {
      setSidecarError(
        "Receipts are switched off, so the sidecar couldn't be saved. The ballots live in their threads.",
      );
      return;
    }
    sidecarInFlightRef.current = true;
    const ballotResults: OracleBallotResult[] = states.map((state) => ({
      providerId: state.panellist.providerId,
      providerLabel: state.panellist.providerLabel,
      model: state.panellist.model,
      modelLabel: state.panellist.modelLabel,
      key: state.panellist.key,
      threadId: state.panellist.threadId,
      sessionId: state.sessionId,
      ballot: state.ballotText,
      revision: state.revisionText,
      error: state.error,
    }));
    const receiptSessionIds = [
      ...states
        .map((state) => state.sessionId)
        .filter((id): id is string => id !== null),
      ...(judgeSnapshot?.sessionId ? [judgeSnapshot.sessionId] : []),
    ];
    void (async () => {
      const outcome = await postOracleSidecar(config, {
        sessionId: anchorState.sessionId as string,
        filename: oracleSidecarFilename(
          run.question,
          new Date(run.createdAtMs),
        ),
        content: buildOracleSidecarMarkdown({
          run,
          ballots: ballotResults,
          verdict,
          judgeError:
            run.judge && judgePhase === "error"
              ? "The judge's session ended without a verdict."
              : null,
        }),
        receiptSessionIds,
      });
      sidecarInFlightRef.current = false;
      if (outcome.status === "ok") {
        setSidecarError(null);
        props.onUpdateRun({ ...run, sidecar: outcome.result });
      } else {
        setSidecarError(outcome.message);
      }
    })();
  }, [
    conveningSettled,
    judgePhase,
    judgeSnapshot,
    props,
    run,
    sidecarRetryNonce,
    states,
    verdict,
  ]);

  const receiptBySession = useMemo(() => {
    const map = new Map<
      string,
      { path: string | null; totalCostUsd: number | null }
    >();
    for (const receipt of run.sidecar?.receipts ?? []) {
      map.set(receipt.sessionId, {
        path: receipt.path,
        totalCostUsd: receipt.totalCostUsd,
      });
    }
    return map;
  }, [run.sidecar]);

  const openThread = (threadId: string) => {
    props.onClose();
    navigate(getThreadRoutePath({ projectId: run.projectId, threadId }));
  };

  const phaseLine = (phase: BallotPhase, deliberation: boolean) => {
    switch (phase) {
      case "done":
        return deliberation ? "Revised ballot in." : "Ballot in.";
      case "error":
        return "Failed — see the note on this card.";
      case "waiting":
        return "Waiting…";
      default:
        return "Thinking…";
    }
  };

  return (
    <>
      {run.panellists.map((panellist) =>
        panellist.threadId ? (
          <OracleThreadWatcher
            key={panellist.key}
            threadId={panellist.threadId}
            onSnapshot={handleSnapshot(panellist.key)}
          />
        ) : null,
      )}
      {run.judge?.threadId ? (
        <OracleThreadWatcher
          threadId={run.judge.threadId}
          onSnapshot={handleSnapshot("__judge")}
        />
      ) : null}
      <DialogHeader className="shrink-0">
        <DialogTitle>Oracle — the ballots</DialogTitle>
        <DialogDescription className="line-clamp-3">
          {run.question}
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
        <div className="rounded-xl bg-surface-recessed p-4">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Question
          </span>
          <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap break-words">
            {run.question}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          Convened{" "}
          {new Date(run.createdAtMs).toLocaleString("en-US", {
            timeZone: "America/Chicago",
          })}{" "}
          ·{" "}
          {run.mode === "deliberation"
            ? "Blind + deliberation"
            : "Blind only"}{" "}
          · Judge:{" "}
          {run.judge
            ? `${run.judge.modelLabel} (${run.judge.providerLabel})`
            : "none — you rule"}
          {run.includeContext ? " · thread context included" : ""}
        </p>
        {run.droppedPicks.length > 0 ? (
          <p className="text-sm text-destructive">
            Couldn't start: {run.droppedPicks.join(", ")}.
          </p>
        ) : null}

        {run.judge ? (
          <div className="rounded-xl border border-border bg-surface-recessed p-4">
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <span className="text-sm font-medium">
                Verdict — {run.judge.modelLabel}{" "}
                <span className="font-normal text-muted-foreground">
                  ({run.judge.providerLabel})
                </span>
              </span>
              <span className="text-xs text-muted-foreground">
                {!run.judge.threadId
                  ? "Starts once the final ballots are in."
                  : judgePhase === "done"
                    ? "Verdict in."
                    : judgePhase === "error"
                      ? "The judge's session failed."
                      : "Judging…"}
              </span>
            </div>
            {verdict ? (
              <MarkdownPreview
                content={verdict}
                className="text-sm leading-relaxed"
              />
            ) : judgePhase === "error" ? (
              <p className="text-sm text-muted-foreground">
                No verdict — the ballots below are the record.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                The judge sees the question and every final ballot,
                labelled by model, and must call out disagreements
                explicitly.
              </p>
            )}
            {run.judge.threadId ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-2"
                onClick={() => openThread(run.judge?.threadId as string)}
              >
                Open the judge's thread
              </Button>
            ) : null}
          </div>
        ) : null}

        {states.map((state) => {
          const receipt = state.sessionId
            ? receiptBySession.get(state.sessionId)
            : undefined;
          return (
            <div
              key={state.panellist.key}
              className="rounded-xl border border-border p-4"
            >
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <span className="text-sm font-medium">
                  {state.panellist.modelLabel}{" "}
                  <span className="font-normal text-muted-foreground">
                    ({state.panellist.providerLabel})
                  </span>
                </span>
                <span className="text-xs text-muted-foreground">
                  {phaseLine(state.ballotPhase, false)}
                </span>
              </div>
              {state.error && state.ballotPhase === "error" ? (
                <p className="text-sm text-destructive">{state.error}</p>
              ) : state.ballotText ? (
                <MarkdownPreview
                  content={state.ballotText}
                  className="text-sm leading-relaxed"
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Waiting for this panellist's ballot…
                </p>
              )}
              {run.mode === "deliberation" &&
              state.panellist.deliberationSent ? (
                <div className="mt-3 border-t border-border pt-3">
                  <div className="mb-2 flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium">
                      Revised ballot{" "}
                      <span className="font-normal text-muted-foreground">
                        (after deliberation)
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {phaseLine(state.revisionPhase, true)}
                    </span>
                  </div>
                  {state.revisionText ? (
                    <MarkdownPreview
                      content={state.revisionText}
                      className="text-sm leading-relaxed"
                    />
                  ) : state.revisionPhase === "error" ? (
                    <p className="text-sm text-muted-foreground">
                      {state.error ??
                        "The deliberation round failed — the round-one ballot stands."}
                    </p>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Deliberating over the other ballots…
                    </p>
                  )}
                </div>
              ) : null}
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                {state.panellist.threadId ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      openThread(state.panellist.threadId as string)
                    }
                  >
                    Open thread
                  </Button>
                ) : null}
                {receipt ? (
                  <span className="text-xs text-muted-foreground">
                    Receipt:{" "}
                    {receipt.totalCostUsd !== null
                      ? `$${receipt.totalCostUsd.toFixed(2)}`
                      : "cost not reported"}
                    {receipt.path ? ` — ${receipt.path}` : ""}
                  </span>
                ) : null}
              </div>
            </div>
          );
        })}

        {!run.judge && conveningSettled ? (
          <p className="text-sm text-muted-foreground">
            No judge was picked — these ballots, side by side, are the
            summary. You rule.
          </p>
        ) : null}

        <div className="rounded-xl bg-surface-recessed p-4 text-sm">
          {run.sidecar ? (
            <div className="flex flex-col gap-1">
              <span className="font-medium">Sidecar saved</span>
              <span className="text-muted-foreground">
                {run.sidecar.path ??
                  run.sidecar.mirrorPath ??
                  "Saved on the server."}
              </span>
              {run.sidecar.path && run.sidecar.mirrorPath ? (
                <span className="text-xs text-muted-foreground">
                  Backup mirror: {run.sidecar.mirrorPath}
                </span>
              ) : null}
              <span className="text-xs text-muted-foreground">
                A receipt was generated for every convening session —
                each thread's own Receipt button shows its full record.
              </span>
            </div>
          ) : sidecarError ? (
            <div className="flex flex-col gap-2">
              <span className="text-destructive">{sidecarError}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => {
                  setSidecarError(null);
                  setSidecarRetryNonce((nonce) => nonce + 1);
                }}
              >
                Retry saving the sidecar
              </Button>
            </div>
          ) : (
            <span className="text-muted-foreground">
              {conveningSettled
                ? "Saving the sidecar and generating the receipts…"
                : "When the convening settles, the ballots are saved to .warroom/oracle/ in this project and a receipt is generated for every session."}
            </span>
          )}
        </div>
      </div>
      <DialogFooter className="shrink-0">
        <Button type="button" variant="ghost" onClick={props.onNewConvening}>
          New convening
        </Button>
        <Button type="button" onClick={props.onClose}>
          Done
        </Button>
      </DialogFooter>
    </>
  );
}

// ------------------------------------------------------------------- button

export function ThreadOracleButton(props: {
  threadId: string;
  projectId: string;
  isCloud: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useOracleRuns();
  const [view, setView] = useState<"sheet" | "results">("sheet");
  if (!props.isCloud) {
    return null;
  }
  const run = runs[props.threadId] ?? null;
  const updateRun = (next: OracleRun) => {
    setRuns((prev) => ({ ...prev, [props.threadId]: next }));
  };
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={cn("shrink-0 text-muted-foreground hover:text-foreground")}
        aria-label="Ask the Oracle"
        onClick={() => {
          setView(run ? "results" : "sheet");
          setOpen(true);
        }}
      >
        <Icon name="Eye" />
        Oracle
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-3xl">
          {view === "results" && run ? (
            <OracleResults
              run={run}
              onUpdateRun={updateRun}
              onNewConvening={() => setView("sheet")}
              onClose={() => setOpen(false)}
            />
          ) : (
            <OracleConveningSheet
              threadId={props.threadId}
              projectId={props.projectId}
              hasExistingRun={run !== null}
              onConvened={(next) => {
                updateRun(next);
                setView("results");
              }}
              onShowResults={() => setView("results")}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
