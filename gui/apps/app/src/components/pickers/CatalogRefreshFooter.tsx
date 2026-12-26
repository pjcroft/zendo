import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Icon } from "@cloudroom/shared-ui/icon";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import {
  catalogRefreshLine,
  refreshModelCatalogs,
  type CatalogRefreshReport,
} from "@/lib/catalog-refresh";
import { SYSTEM_EXECUTION_OPTIONS_QUERY_KEY } from "@/hooks/queries/query-keys";

// Build 77: the model picker's footer. Before a refresh it is one
// always-visible button, "Refresh model lists" (Paul, 2026-12-21:
// "definitely need an update button or something"). While the Core
// re-probes every harness the button disables and spins; when the
// answer lands the button is replaced by the report — one line per
// harness — and the popover stays open. The picker's own lists are
// never blanked: a failed harness keeps its old list, and the fresh
// lists arrive through the invalidated queries below, not by clearing
// anything here.

export function CatalogRefreshReportView({
  report,
  now = Date.now(),
}: {
  report: CatalogRefreshReport;
  now?: number;
}) {
  if (report.harnesses.length === 0) {
    return (
      <p className="px-3 py-2 text-xs text-muted-foreground">
        The refresh answered, but it named no harnesses.
      </p>
    );
  }
  return (
    <ul aria-label="Model list refresh report" className="px-3 py-2">
      {report.harnesses.map((harness) => (
        <li
          key={harness.id}
          className={cn(
            "py-0.5 text-xs leading-snug",
            harness.error ? "text-destructive-text" : "text-muted-foreground",
          )}
        >
          {catalogRefreshLine(harness, now)}
        </li>
      ))}
    </ul>
  );
}

export function CatalogRefreshFooter() {
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const [report, setReport] = useState<CatalogRefreshReport | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  const refresh = () => {
    if (refreshing) return;
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    setRefreshing(true);
    setFailed(null);
    void refreshModelCatalogs(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setReport(result);
        // The lists on screen come from these queries; refetching them
        // is how the refreshed catalogues arrive. Nothing is cleared
        // first, so a slow or failed refetch leaves the old list up.
        void queryClient.invalidateQueries({
          queryKey: [SYSTEM_EXECUTION_OPTIONS_QUERY_KEY],
        });
        void queryClient.invalidateQueries({
          queryKey: ["cloudroom-connection"],
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setReport(null);
        setFailed(
          error instanceof Error
            ? error.message
            : "The refresh didn't answer.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setRefreshing(false);
      });
  };

  return (
    <div className="shrink-0 border-t border-foreground/[0.07]">
      {report ? (
        <CatalogRefreshReportView report={report} />
      ) : (
        <button
          type="button"
          onClick={refresh}
          disabled={refreshing}
          aria-busy={refreshing || undefined}
          className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground disabled:cursor-default disabled:opacity-70"
        >
          <Icon
            name={refreshing ? "Spinner" : "RefreshCw"}
            className={cn("size-3.5 shrink-0", refreshing && "animate-spin")}
            aria-hidden
          />
          <span>{refreshing ? "Refreshing model lists…" : "Refresh model lists"}</span>
        </button>
      )}
      {failed ? (
        <p className="px-3 pb-2 text-xs text-destructive-text">
          Couldn&apos;t refresh the model lists: {failed}. The list above is
          the one you already had.
        </p>
      ) : null}
    </div>
  );
}
