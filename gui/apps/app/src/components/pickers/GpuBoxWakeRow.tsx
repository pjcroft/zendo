import { useEffect, useRef, useState } from "react";
import { Icon } from "@cloudroom/shared-ui/icon";
import {
  fetchGpuBoxStatus,
  requestGpuBoxWake,
  useGpuBoxWakeConfigValue,
  type GpuBoxWakeConfig,
} from "@/lib/gpu-box-wake";

// War Room tweak #7: a manual "Wake gpu-box" row at the foot of the
// OpenCode model list. Fires the wake service's POST /wake without
// selecting anything, then polls until Qwen answers so Paul can warm
// the box up before he picks. The automatic path (wake-on-pick) lives
// in hooks/useGpuBoxWakeGate.ts; this row is the manual override.

type WakeRowState = "checking" | "up" | "down" | "waking" | "error";

const WAKE_TIMEOUT_MS = 150_000;
const POLL_MS = 3_000;

const ROW_LABELS: Record<WakeRowState, string> = {
  checking: "Checking gpu-box…",
  up: "gpu-box is awake",
  down: "Wake gpu-box",
  waking: "Waking gpu-box…",
  error: "Couldn't wake gpu-box — try again",
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function GpuBoxWakeRow() {
  const storedConfig = useGpuBoxWakeConfigValue();
  const [state, setState] = useState<WakeRowState>("checking");
  const runRef = useRef(0);

  const serviceUrl = storedConfig.serviceUrl.trim().replace(/\/+$/, "");
  const config: GpuBoxWakeConfig | null =
    serviceUrl.length > 0
      ? { serviceUrl, token: storedConfig.token.trim() }
      : null;
  const configRef = useRef(config);
  configRef.current = config;

  useEffect(() => {
    const current = configRef.current;
    if (current === null) {
      return;
    }
    const run = ++runRef.current;
    let cancelled = false;
    void (async () => {
      const status = await fetchGpuBoxStatus(current);
      if (cancelled || runRef.current !== run) return;
      setState(status?.qwen ? "up" : "down");
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (config === null) {
    return null;
  }

  const handleClick = () => {
    if (state === "checking" || state === "waking") {
      return;
    }
    const current = configRef.current;
    if (current === null) {
      return;
    }
    if (state === "up") {
      // A click on "awake" re-checks, in case the box dozed again.
      setState("checking");
      void (async () => {
        const status = await fetchGpuBoxStatus(current);
        setState(status?.qwen ? "up" : "down");
      })();
      return;
    }
    const run = ++runRef.current;
    let cancelled = false;
    void (async () => {
      const wakeResult = await requestGpuBoxWake(current);
      if (cancelled || runRef.current !== run) return;
      if (wakeResult?.qwen) {
        setState("up");
        return;
      }
      if (wakeResult === null) {
        setState("error");
        return;
      }
      setState("waking");
      const deadline = Date.now() + WAKE_TIMEOUT_MS;
      while (Date.now() < deadline) {
        await sleep(POLL_MS);
        if (cancelled || runRef.current !== run) return;
        const status = await fetchGpuBoxStatus(current);
        if (cancelled || runRef.current !== run) return;
        if (status?.qwen) {
          setState("up");
          return;
        }
      }
      setState("error");
    })();
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={state === "checking" || state === "waking"}
      className="flex shrink-0 items-center gap-1.5 border-t border-foreground/[0.07] px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground disabled:opacity-70"
    >
      <Icon
        name={state === "up" ? "CircleCheck" : "Zap"}
        className="size-3.5 shrink-0"
        aria-hidden
      />
      <span>{ROW_LABELS[state]}</span>
    </button>
  );
}
