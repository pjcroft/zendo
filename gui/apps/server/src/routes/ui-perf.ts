import type { Hono } from "hono";
import { z } from "zod";
import { browserRequestProblem } from "../browser-request-guard.js";
import { resolveRequestAppSurface } from "../request-context.js";
import type { AppDeps } from "../types.js";
import { reportAppReady } from "../services/cloudroom/setup-telemetry.js";
import type { UiHealthSample } from "../services/system/telemetry.js";

const boundedInt = (max: number) => z.number().int().nonnegative().max(max);

const uiPerfBatchSchema = z
  .object({
    entries: z
      .array(
        z
          .object({
            metric: z.enum([
              "app_ready",
              "thread_open",
              "new_thread_open",
              "ui_freeze",
              "ui_health",
              "sidebar_reveal",
              "sidebar_window_churn",
              "sidebar_scroll_jank",
              "panel_toggle_noop",
              "top_right_window_drag",
              "thread_scroll_jump",
              "thread_scroll_event",
              "plugin_frontend_reconcile",
              "plugin_frontend_reconcile_start",
              "plugin_frontend_load",
              "plugin_frontend_watchdog",
            ]),
            ms: boundedInt(3_600_000),
            threadId: z.string().max(64).optional(),
            fromThreadId: z.string().max(64).optional(),
            detail: z.string().max(600).optional(),
            heapMb: boundedInt(65_536).optional(),
            domNodes: boundedInt(5_000_000).optional(),
            queries: boundedInt(1_000_000).optional(),
            panes: boundedInt(64).optional(),
            kept: boundedInt(64).optional(),
            panel: z.string().max(48).optional(),
            wsMsgs: boundedInt(1_000_000).optional(),
            // Build 56: a proper field, not a detail string, so the log
            // stays queryable. Keys are capped the same way the renderer
            // caps them (64 types plus an overflow bucket).
            wsByType: z
              .record(z.string().min(1).max(160), boundedInt(1_000_000))
              .refine((value) => Object.keys(value).length <= 65)
              .optional(),
            uptimeMin: boundedInt(1_000_000).optional(),
            freezeCount: boundedInt(100_000).optional(),
            maxFreezeMs: boundedInt(3_600_000).optional(),
            forcedStyleMs: boundedInt(3_600_000).optional(),
            jankMs: boundedInt(3_600_000).optional(),
            pluginCss: boundedInt(256).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

/** What one report adds to the hourly `ui_health` usage event: numbers only, never thread IDs or `detail`. */
function uiHealthSample(entry: z.infer<typeof uiPerfBatchSchema>["entries"][number]): UiHealthSample | null {
  switch (entry.metric) {
    case "ui_health":
      return {
        minutes: 1,
        freezes: entry.freezeCount ?? 0,
        freeze_ms: entry.ms,
        max_freeze_ms: entry.maxFreezeMs ?? 0,
        jank_ms: entry.jankMs ?? 0,
        heap_mb: entry.heapMb ?? 0,
        dom_nodes: entry.domNodes ?? 0,
      };
    case "ui_freeze":
      return entry.ms >= 1_000 ? { freezes_1s: 1 } : null;
    case "app_ready":
      return { page_loads: 1 };
    case "thread_open":
      return { thread_opens: 1, thread_open_ms: entry.ms, thread_open_max_ms: entry.ms };
    default:
      return null;
  }
}

export function registerUiPerfRoutes(app: Hono, deps: AppDeps): void {
  app.post("/api/v1/perf", async (context) => {
    const problem = browserRequestProblem(context, deps, {
      requireJsonForMutation: true,
    });
    if (problem)
      return context.json({ message: problem.error }, problem.status);
    const batch = uiPerfBatchSchema.safeParse(
      await context.req.json().catch(() => null),
    );
    if (!batch.success)
      return context.json({ message: "Invalid perf batch" }, 400);
    const surface = resolveRequestAppSurface(context);
    for (const entry of batch.data.entries) {
      deps.logger.info({ ...entry, surface }, "UI perf");
      if (entry.metric === "ui_health") {
        // The hub's own per-type counts beside the renderer's: received
        // names the loud emitter, sent proves what coalescing kept off
        // the socket.
        const hubBroadcasts = deps.hub.takeBroadcastCounts();
        if (Object.keys(hubBroadcasts).length > 0)
          deps.logger.info({ hubBroadcasts }, "Hub broadcasts");
      }
      if (entry.metric === "app_ready") reportAppReady();
      const sample = uiHealthSample(entry);
      if (sample) deps.telemetry.recordUiHealth(sample);
    }
    return context.body(null, 204);
  });
}
