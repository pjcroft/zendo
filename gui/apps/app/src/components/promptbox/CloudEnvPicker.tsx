import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "@cloudroom/shared-ui/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@cloudroom/shared-ui/popover";
import { sdk } from "@/lib/sdk";

/** Optional named Cloud environment picker for new Cloud threads (ADR 20261201-163000). Hidden until user creates one. */
export function CloudEnvPicker({
  enabled,
  value,
  onChange,
  disabled = false,
}: {
  enabled: boolean;
  value: string | null;
  onChange: (envId: string | null) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const env = useQuery({
    queryKey: ["cloudroom-environment", "default"],
    queryFn: ({ signal }) => sdk.cloudroom.environment(signal),
    staleTime: 60_000,
    retry: false,
    enabled,
  });
  const environments = env.data?.environments ?? [];
  if (!enabled || !environments.length) return null;
  const active = value ? environments.find((item) => item.id === value) ?? null : null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-border/70 bg-surface-recessed px-2 text-2xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
          title="Cloud environment (Auto matches by GitHub org/repo)"
        >
          <Icon name="Layers" className="size-3 shrink-0" />
          <span className="max-w-28 truncate">{active ? active.name : "Auto env"}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-1">
        <button
          type="button"
          onClick={() => { onChange(null); setOpen(false); }}
          className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-surface-recessed"
        >
          <span className="truncate">Auto (match repo)</span>
          {value === null && <Icon name="Check" className="size-3.5 shrink-0 text-primary-text" />}
        </button>
        {environments.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => { onChange(item.id); setOpen(false); }}
            className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-surface-recessed"
          >
            <span className="truncate">{item.name}</span>
            {value === item.id && <Icon name="Check" className="size-3.5 shrink-0 text-primary-text" />}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
