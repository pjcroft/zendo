import { useRef, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { emptyPromptDraftState } from "@cloudroom/client-core";
import { Button } from "@cloudroom/shared-ui/button";
import { Icon } from "@cloudroom/shared-ui/icon";
import { usePortalScopeProps } from "@cloudroom/shared-ui/lib/portal-scope";
import { useRouteNavigate } from "@/components/ui/app-route-anchor";
import { useBrowserDimmingModal } from "@/hooks/useBrowserDimmingModal";
import { useThisComputer } from "@/hooks/useHostDaemon";
import { useThread } from "@/hooks/queries/thread-queries";
import { getPromptDraftAccessor } from "@/hooks/usePromptDraftStorage";
import { useLocalHandoff, usePopupSlot, useStrikeWarning, type LocalHandoff } from "@/lib/popups";
import { useSetRootComposeProjectId } from "@/lib/root-compose-selection";
import { getRootComposeRoutePath, getThreadRoutePath } from "@/lib/route-paths";
import { sdk } from "@/lib/sdk";

const TERMS_URL = "https://www.cloudroom.dev/terms";

// What a ban takes away (hard strike).
const LOSSES: [ReactNode, string, string][] = [
  [<Icon key="cloud" name="Cloud" className="size-[18px]" aria-hidden />, "Cloud", "every thread stops"],
  [<Icon key="money" name="CreditCard" className="size-[18px]" aria-hidden />, "Your money", "no refund"],
];

const when = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const stay = (event: Event) => event.preventDefault();

async function lastUserPrompt(threadId: string): Promise<string> {
  const timeline = await sdk.threads.timeline({ threadId }).catch(() => null);
  const rows = timeline?.rows ?? [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row?.kind === "conversation" && row.role === "user" && row.text.trim()) return row.text.trim();
  }
  return "";
}

function LocalHandoffBand({ handoff, dismiss }: { handoff: LocalHandoff; dismiss: () => void }) {
  const scope = usePortalScopeProps();
  const navigate = useRouteNavigate();
  const setRootComposeProjectId = useSetRootComposeProjectId();
  const computer = useThisComputer();
  const machine = computer.replace(/^this\s+/i, "");
  const threadQuery = useThread(handoff.threadId ?? "", { enabled: Boolean(handoff.threadId) });
  const thread = threadQuery.data ?? null;
  const canTeleport = false;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const switchToLocal = async () => {
    if (!thread) { dismiss(); return; }
    if (thread.executionTarget === "local") {
      dismiss();
      navigate(getThreadRoutePath({ projectId: thread.projectId, threadId: thread.id }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
        const text = await lastUserPrompt(thread.id);
        if (text) getPromptDraftAccessor({ kind: "new-thread" }).setDraft({ ...emptyPromptDraftState(), text });
        setRootComposeProjectId(thread.projectId);
        dismiss();
        navigate(getRootComposeRoutePath());
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Could not switch this thread to Local.");
    } finally {
      setBusy(false);
    }
  };

  const title = `This network task needs to run on your ${machine}.`;
  const detail = `Cloudroom's firewall paused this sandbox after repeated blocked network attempts (${handoff.reason}). Your account isn't banned or limited — move this thread to Local and keep going.`;

  return (
    <DialogPrimitive.Root open onOpenChange={(next) => { if (!next && !busy) dismiss(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay {...scope} className="fixed inset-0 z-[70] bg-black/45 backdrop-blur-[7px] duration-200 animate-in fade-in-0" />
        <DialogPrimitive.Content {...scope} role="dialog" data-testid="local-handoff-band"
          className="fixed inset-x-0 top-1/2 z-[70] max-h-full -translate-y-1/2 overflow-y-auto bg-composer shadow-[0_40px_120px_rgba(0,0,0,.75)] outline-none duration-200 animate-in fade-in-0">
          <div className="h-[3px] bg-amber-400" />
          <div className="mx-auto grid max-w-[1160px] items-center gap-10 px-6 py-10 md:grid-cols-[1.3fr_1fr] md:gap-20 md:px-12 md:py-[60px]">
            <div>
              <p className="text-[12.5px] font-semibold tracking-[0.16em] text-amber-400 uppercase">Run locally instead</p>
              <DialogPrimitive.Title className="mt-4 text-[34px] leading-[1.03] font-semibold tracking-[-0.03em] text-foreground md:text-[54px]">{title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-6 max-w-[540px] text-[17px] leading-[1.55] text-muted-foreground">{detail}</DialogPrimitive.Description>
            </div>
            <div>
              <p className="text-[17px] leading-snug font-medium text-foreground">
                {canTeleport ? "Switch in one click — nothing is lost." : `Continue on your ${machine} in one click.`}
              </p>
              <ul className="mt-5 flex flex-col gap-2">
                <li className="flex h-[52px] items-center gap-3.5 rounded-xl bg-surface-recessed px-4 text-[15px]">
                  <span className="text-muted-foreground"><Icon name="Cloud" className="size-[18px]" aria-hidden /></span>
                  <span className="font-medium text-foreground">Cloud sandbox</span>
                  <span className="ml-auto text-[13px] text-muted-foreground">paused cleanly</span>
                </li>
                <li className="flex h-[52px] items-center gap-3.5 rounded-xl bg-surface-recessed px-4 text-[15px]">
                  <span className="text-amber-400"><Icon name="Laptop" className="size-[18px]" aria-hidden /></span>
                  <span className="font-medium text-foreground">This {machine}</span>
                  <span className="ml-auto text-[13px] text-muted-foreground">{canTeleport ? "keeps chat & files" : "new Local thread"}</span>
                </li>
              </ul>
              {error && <p className="mt-4 text-[13px] text-destructive-text">{error}</p>}
              <div className="mt-7 flex items-center gap-6">
                <Button type="button" className="h-11 gap-2 px-6 text-[15px] font-semibold" disabled={busy || (Boolean(handoff.threadId) && threadQuery.isLoading)} onClick={() => void switchToLocal()}>
                  <Icon name="Laptop" className="size-4" aria-hidden />
                  {busy ? "Switching..." : "Switch to Local"}
                </Button>
                <button type="button" disabled={busy} onClick={dismiss} className="text-[14px] text-muted-foreground hover:text-foreground disabled:opacity-50">
                  Stay in Cloud
                </button>
              </div>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// The strike warning banner and calm Cloud-to-Local handoff band: full-width band over a
// blurred app. Priority: hard strike > handoff band.
export function StrikeWarning() {
  const { strike, confirm } = useStrikeWarning();
  const { handoff, dismiss } = useLocalHandoff();
  const active = strike;
  const open = active !== null || handoff !== null;
  const banner = useRef<HTMLDivElement>(null);
  const scope = usePortalScopeProps();
  // Takes the one pop-up slot so nothing else opens while it shows. It never waits for the slot itself.
  usePopupSlot("strike", open);
  useBrowserDimmingModal(open);
  if (!active) return handoff ? <LocalHandoffBand handoff={handoff} dismiss={dismiss} /> : null;
  const items = LOSSES;
  return (
    <DialogPrimitive.Root open>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay {...scope} className="fixed inset-0 z-[70] bg-black/45 backdrop-blur-[7px] duration-200 animate-in fade-in-0" />
        {/* Focus lands on the banner, not the button: Enter from someone mid-typing must not confirm it unread. */}
        <DialogPrimitive.Content {...scope} ref={banner} role="alertdialog" data-testid="strike-warning"
          onEscapeKeyDown={stay} onPointerDownOutside={stay} onInteractOutside={stay}
          onOpenAutoFocus={(event) => { event.preventDefault(); banner.current?.focus(); }}
          className="fixed inset-x-0 top-1/2 z-[70] max-h-full -translate-y-1/2 overflow-y-auto bg-composer shadow-[0_40px_120px_rgba(0,0,0,.75)] outline-none duration-200 animate-in fade-in-0">
          <div className="h-[3px] bg-destructive" />
          <div className="mx-auto grid max-w-[1160px] items-center gap-10 px-6 py-10 md:grid-cols-[1.3fr_1fr] md:gap-20 md:px-12 md:py-[60px]">
            <div>
              <p className="text-[12.5px] font-semibold tracking-[0.16em] uppercase text-destructive-text">
                Strike 1 of 2
              </p>
              <DialogPrimitive.Title className="mt-4 text-[34px] leading-[1.03] font-semibold tracking-[-0.03em] text-foreground md:text-[54px]">
                This broke our Terms of Service.
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-6 max-w-[540px] text-[17px] leading-[1.55] text-muted-foreground">
                <span className="font-medium text-foreground">{active.label}.</span> On {when(active.at)} {active.detail}.
              </DialogPrimitive.Description>
            </div>
            <div>
              <p className="text-[17px] leading-snug font-medium text-foreground">
                Do it again and this account is banned.
              </p>
              <ul className="mt-5 flex flex-col gap-2">
                {items.map(([icon, label, note]) => (
                  <li key={label} className="flex h-[52px] items-center gap-3.5 rounded-xl bg-surface-recessed px-4 text-[15px]">
                    <span className="text-destructive-text">{icon}</span>
                    <span className="font-medium text-foreground">{label}</span>
                    <span className="ml-auto text-[13px] text-muted-foreground">{note}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-7 flex items-center gap-6">
                <Button type="button" variant="destructive" className="h-11 px-6 text-[15px] font-semibold" onClick={confirm}>I understand</Button>
                <a href={TERMS_URL} target="_blank" rel="noreferrer" className="text-[13px] text-muted-foreground underline underline-offset-4 hover:text-foreground">Read the Terms</a>
              </div>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
