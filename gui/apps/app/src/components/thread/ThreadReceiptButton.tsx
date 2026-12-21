import { useEffect, useRef, useState } from "react";
import { Button } from "@cloudroom/shared-ui/button";
import { Icon } from "@cloudroom/shared-ui/icon";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cloudroom/shared-ui/dialog";
import { useCloudroomThread } from "@/hooks/queries/cloudroom-queries";
import { copyToClipboardWithToast } from "@/lib/clipboard";
import { MarkdownPreview } from "@/components/ui/markdown-preview.js";
import {
  fetchThreadReceipt,
  generateThreadReceipt,
  getReceiptsConfig,
  type ThreadReceipt,
} from "@/lib/receipts";

// War Room Receipts: the header "Receipt" button. Receipts are
// generated on the War Room server by the warroom-receipts service —
// automatically whenever a thread changes a file, or on demand from
// this dialog ("Generate anyway"). The dialog renders the receipt
// markdown and offers Copy / Download. See lib/receipts.ts.

type ReceiptViewState =
  | { kind: "resolving" }
  | { kind: "no-session" }
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "error"; message: string }
  | { kind: "ready"; receipt: ThreadReceipt };

export function ThreadReceiptButton({ threadId }: { threadId: string }) {
  const [open, setOpen] = useState(false);
  // The Core session id is only needed while the dialog is open.
  const cloudThread = useCloudroomThread(threadId, open);
  const sessionId = cloudThread.data?.sessionId ?? null;
  const [state, setState] = useState<ReceiptViewState>({ kind: "resolving" });
  const [generating, setGenerating] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }
    if (cloudThread.isPending) {
      setState({ kind: "resolving" });
      return;
    }
    if (!sessionId) {
      setState({ kind: "no-session" });
      return;
    }
    const config = getReceiptsConfig();
    if (!config) {
      setState({
        kind: "error",
        message:
          "Receipts are switched off — the receipts service URL in Settings → General → Receipts is blank.",
      });
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ kind: "loading" });
    void fetchThreadReceipt(config, sessionId, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        if (result.status === "ok") {
          setState({ kind: "ready", receipt: result.receipt });
        } else if (result.status === "none") {
          setState({ kind: "none" });
        } else {
          setState({ kind: "error", message: result.message });
        }
      },
    );
    return () => controller.abort();
  }, [open, cloudThread.isPending, sessionId]);

  const generate = async () => {
    const config = getReceiptsConfig();
    if (!config || !sessionId || generating) return;
    setGenerating(true);
    const result = await generateThreadReceipt(config, sessionId);
    setGenerating(false);
    if (result.status === "ok") {
      setState({ kind: "ready", receipt: result.receipt });
    } else if (result.status === "error") {
      setState({ kind: "error", message: result.message });
    }
  };

  const copy = () => {
    if (state.kind !== "ready") return;
    void copyToClipboardWithToast(state.receipt.markdown, {
      successMessage: "Receipt copied",
    });
  };

  const download = () => {
    if (state.kind !== "ready") return;
    const name =
      state.receipt.path?.split("/").pop() ?? `receipt-${threadId}.md`;
    const blob = new Blob([state.receipt.markdown], {
      type: "text/markdown",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
        aria-label="Thread receipt"
        onClick={() => setOpen(true)}
      >
        <Icon name="FileText" className="size-3.5" />
        Receipt
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Thread receipt</DialogTitle>
            <DialogDescription>
              What this thread ran, what it changed, and what it cost —
              from the server's own records.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[65vh] overflow-y-auto pr-1">
            {state.kind === "resolving" || state.kind === "loading" ? (
              <p className="py-6 text-sm text-muted-foreground">
                {state.kind === "resolving"
                  ? "Looking up this thread's server session…"
                  : "Loading the receipt…"}
              </p>
            ) : state.kind === "no-session" ? (
              <p className="py-6 text-sm text-muted-foreground">
                Receipts are kept for threads that run on your Zendo
                server. This thread doesn't have a server session, so
                there's no receipt for it.
              </p>
            ) : state.kind === "none" ? (
              <div className="py-6">
                <p className="text-sm text-muted-foreground">
                  This thread hasn't changed any files, so there's no
                  receipt yet. Receipts are written automatically when a
                  thread changes a file — or you can make one now.
                </p>
                <Button
                  type="button"
                  size="sm"
                  className="mt-4"
                  disabled={generating}
                  onClick={() => void generate()}
                >
                  {generating ? "Generating…" : "Generate anyway"}
                </Button>
              </div>
            ) : state.kind === "error" ? (
              <div className="py-6">
                <p className="text-sm text-destructive">{state.message}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-4"
                  onClick={() => setOpen(false)}
                >
                  Close
                </Button>
              </div>
            ) : (
              <MarkdownPreview content={state.receipt.markdown} />
            )}
          </div>
          {state.kind === "ready" ? (
            <DialogFooter className="sm:items-center">
              <span className="mr-auto hidden text-xs text-muted-foreground sm:block">
                {state.receipt.path
                  ? `Saved on the server at ${state.receipt.path}`
                  : "Saved on the server."}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={generating}
                onClick={() => void generate()}
              >
                {generating ? "Regenerating…" : "Regenerate"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={copy}
              >
                Copy
              </Button>
              <Button type="button" size="sm" onClick={download}>
                Download .md
              </Button>
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
