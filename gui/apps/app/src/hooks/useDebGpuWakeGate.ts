import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchDebGpuStatus,
  getDebGpuWakeConfig,
  isDebGpuModel,
  requestDebGpuWake,
} from "@/lib/deb-gpu-wake";

// War Room tweak #7: the composer's wake gate for deb-gpu models.
//
// When the selected model runs on deb-gpu (see isDebGpuModel) the box
// may be asleep. The gate checks the wake service once; if Qwen isn't
// answering it sends the wake packet and polls until it is. Picking the
// model is never blocked — the gate only reports a state the composer
// folds into its send-blocking reason:
//
//   idle     the pick isn't a deb-gpu model (or the gate is off)
//   checking the first status read is in flight
//   waking   the packet is sent; Qwen hasn't answered yet
//   up       Qwen answers — sending is fine
//   error    the wake window (150 s) passed, or the wake service
//            itself is unreachable; `retry` runs the cycle again
//
// With no wake service configured (URL cleared in Settings) the gate
// stays out of the way entirely.

export type DebGpuWakeGateState =
  | "idle"
  | "checking"
  | "waking"
  | "up"
  | "error";

const WAKE_TIMEOUT_MS = 150_000;
const POLL_MS = 3_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function useDebGpuWakeGate(args: {
  providerId: string;
  model: string | null | undefined;
  enabled: boolean;
}): { state: DebGpuWakeGateState; retry: () => void } {
  const { providerId, model, enabled } = args;
  const active = enabled && isDebGpuModel(providerId, model);
  const [state, setState] = useState<DebGpuWakeGateState>("idle");
  const [retryNonce, setRetryNonce] = useState(0);
  const runRef = useRef(0);

  const retry = useCallback(() => {
    setRetryNonce((nonce) => nonce + 1);
  }, []);

  useEffect(() => {
    if (!active) {
      setState("idle");
      return;
    }
    const config = getDebGpuWakeConfig();
    if (config === null) {
      // Wake-on-pick disabled in Settings: never block on it.
      setState("up");
      return;
    }
    const run = ++runRef.current;
    let cancelled = false;
    const isCurrent = () => !cancelled && runRef.current === run;
    setState("checking");
    void (async () => {
      const first = await fetchDebGpuStatus(config);
      if (!isCurrent()) return;
      if (first?.qwen) {
        setState("up");
        return;
      }
      const wakeResult = await requestDebGpuWake(config);
      if (!isCurrent()) return;
      if (wakeResult?.qwen) {
        setState("up");
        return;
      }
      if (wakeResult === null && first === null) {
        // Neither the status read nor the wake call reached the
        // service: there is nothing to poll. Fail fast so Paul gets
        // the Retry banner instead of a 150 s spinner.
        setState("error");
        return;
      }
      setState("waking");
      const deadline = Date.now() + WAKE_TIMEOUT_MS;
      while (Date.now() < deadline) {
        await sleep(POLL_MS);
        if (!isCurrent()) return;
        const status = await fetchDebGpuStatus(config);
        if (!isCurrent()) return;
        if (status?.qwen) {
          setState("up");
          return;
        }
      }
      setState("error");
    })();
    return () => {
      cancelled = true;
    };
  }, [active, providerId, model, retryNonce]);

  return { state, retry };
}
