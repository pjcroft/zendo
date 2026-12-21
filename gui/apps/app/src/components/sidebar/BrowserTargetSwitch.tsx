import { cn } from "@cloudroom/shared-ui/lib/utils";
import {
  useBrowserTarget,
  useCloudroomConnection,
  useSetBrowserTarget,
  type BrowserTarget,
} from "@/hooks/queries/cloudroom-queries";

const BROWSER_TARGET_OPTIONS: {
  id: BrowserTarget;
  label: string;
  ariaLabel: string;
}[] = [
  { id: "server", label: "Server", ariaLabel: "Server browser" },
  { id: "mac", label: "Mac", ariaLabel: "My Mac browser" },
];

export const BROWSER_TARGET_TITLE =
  "Agent browser: the browser on your core server, or this Mac's browser";

/** War Room fork (Tweak #23): the sidebar switch for the core-side
 *  warroom.browserTarget preference. Agents check the mirrored value
 *  before any browser task. Only meaningful with a self-hosted core
 *  connected — it renders nothing otherwise. The pick flips at once and
 *  rolls back if the core write fails (useSetBrowserTarget). */
export function BrowserTargetSwitch() {
  const status = useCloudroomConnection();
  const selfHosted =
    status.data?.ready === true && status.data?.selfHosted === true;
  const query = useBrowserTarget(selfHosted);
  const setTarget = useSetBrowserTarget();
  if (!selfHosted) return null;
  const current: BrowserTarget = query.data?.target ?? "server";
  const select = (target: BrowserTarget) => {
    if (target !== current && !setTarget.isPending) setTarget.mutate(target);
  };
  return (
    <div
      className="flex items-center justify-between gap-2 px-2 pb-1"
      data-testid="browser-target-switch"
      title={BROWSER_TARGET_TITLE}
    >
      <span className="text-xs text-muted-foreground">Agent browser</span>
      <div
        className="inline-flex items-center gap-0.5 rounded-md border border-border p-0.5"
        role="group"
        aria-label={BROWSER_TARGET_TITLE}
      >
        {BROWSER_TARGET_OPTIONS.map((option) => {
          const selected = option.id === current;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={selected}
              aria-label={option.ariaLabel}
              disabled={setTarget.isPending}
              onClick={() => select(option.id)}
              className={cn(
                "inline-flex h-6 items-center rounded-[4px] px-2.5 text-xs font-normal text-muted-foreground hover:bg-state-hover hover:text-foreground disabled:opacity-60",
                selected &&
                  "bg-state-active text-foreground hover:bg-state-active",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
