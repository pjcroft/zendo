import { useId, useState } from "react";
import { Icon } from "@cloudroom/shared-ui/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@cloudroom/shared-ui/popover";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import { useSkillsState, type SkillsState } from "@/hooks/queries/skills-query";
import { MACOS_WINDOW_NO_DRAG_CLASS } from "@/lib/room-desktop";

const groups = [
  ["tierA", "Tier A — always on"],
  ["tierB", "Tier B — off by default"],
  ["extras", "Also active"],
  ["parked", "Parked cuts"],
] as const satisfies readonly (readonly [keyof SkillsState, string])[];

export function SkillsHeaderButton() {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const skills = useSkillsState(open);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "pointer-events-auto inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-subtle-foreground hover:bg-state-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-state-hover data-[state=open]:text-foreground",
            MACOS_WINDOW_NO_DRAG_CLASS,
          )}
        >
          Skills <Icon name="ChevronDown" className="size-3" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        aria-labelledby={titleId}
        className="max-h-[min(34rem,var(--radix-popover-content-available-height,75vh))] w-[min(25rem,calc(100vw-1rem))] overflow-y-auto overscroll-contain p-3"
      >
        <h2 id={titleId} className="mb-2 text-sm font-semibold">Skills</h2>
        {skills.isError ? (
          <p role="alert" className="text-sm">Couldn’t load skills from the server.</p>
        ) : skills.data === undefined ? (
          <p role="status" className="text-sm text-subtle-foreground">Loading skills…</p>
        ) : (
          <div className="space-y-3">
            {groups.map(([key, label]) => {
              const rows = skills.data?.[key] ?? [];
              return (
                <section key={key} aria-label={label} className="border-t border-border pt-2">
                  <h3 className="text-xs font-medium">{label}</h3>
                  {rows.length === 0 ? (
                    <p className="py-1 text-xs text-subtle-foreground">None</p>
                  ) : (
                    <ul className="space-y-1.5 pt-1.5">
                      {rows.map((skill) => (
                        <li key={skill.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 text-xs">
                          <div className="min-w-0 break-words">
                            <span className="font-medium">{skill.name}</span>
                            {skill.info ? <p className="text-subtle-foreground">{skill.info}</p> : null}
                            {key === "tierB" && !skill.on ? (
                              <code className="text-subtle-foreground">skill-on {skill.name}</code>
                            ) : null}
                          </div>
                          <span className={cn("rounded border border-border px-1.5", !skill.on && "text-subtle-foreground")}>
                            {skill.on ? "On" : "Off"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
