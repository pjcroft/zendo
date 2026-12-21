import { memo } from "react";
import { OptionDisplay } from "@cloudroom/shared-ui/option-display";
import { Icon, type IconName } from "@cloudroom/shared-ui/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@cloudroom/shared-ui/tooltip";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import { CHROME_SUBTLE_ICON_BUTTON_FOREGROUND_CLASS } from "@cloudroom/shared-ui/chrome-style-tokens";
import type { WorkspaceCheckoutDisplay } from "@/lib/workspace-checkout-display";
import {
  MachineLabel,
  type MachineLabelHost,
} from "@/components/machines/MachineLabel";
import type { MachineProviderPresentation } from "@/components/plugin/MachineProviderIcon";
import { ProviderIconMark } from "@/components/settings/ProviderIconMark";
import { useSystemProviders } from "@/hooks/queries/system-queries";
import { getProviderIconInfo } from "@/lib/provider-icon";
import { useAddFolder } from "@/components/thread/add-folder";


interface ThreadEnvironmentSummaryProps {
  projectName?: string;
  environmentLabel?: string;
  environmentCompactLabel?: string;
  environmentIcon?: IconName;
  environmentProviderName?: string;
  environmentHost?: MachineLabelHost;
  environmentMachineProvider?: MachineProviderPresentation | null;
  environmentCheckout?: WorkspaceCheckoutDisplay;
  onCreateNewThreadInEnvironment?: () => void;
  onTeleportToCloud?: () => void;
  onTeleportToLocal?: () => void;
}

export const ThreadEnvironmentSummary = memo(function ThreadEnvironmentSummary({
  projectName,
  environmentLabel,
  environmentCompactLabel,
  environmentIcon,
  environmentProviderName,
  environmentHost,
  environmentMachineProvider,
  environmentCheckout,
  onCreateNewThreadInEnvironment,
  onTeleportToCloud,
  onTeleportToLocal,
}: ThreadEnvironmentSummaryProps) {
  const addFolder = useAddFolder();
  if (
    !projectName &&
    !environmentLabel &&
    !environmentHost &&
    !environmentCheckout &&
    !onCreateNewThreadInEnvironment &&
    !addFolder?.available
  ) {
    return null;
  }

  const environmentNode = environmentHost ? (
    <MachineLabel
      host={environmentHost}
      machineProvider={environmentMachineProvider}
      className="h-6 w-fit max-w-full shrink px-1 text-xs leading-tight text-muted-foreground"
      iconClassName="size-4"
    />
  ) : environmentLabel ? (
    <div className="inline-flex h-6 w-fit max-w-full min-w-0 shrink items-center justify-start gap-1.5 px-1 text-xs leading-tight text-muted-foreground">
      {environmentIcon &&
      environmentProviderName &&
      environmentProviderName !== environmentLabel ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              role="img"
              tabIndex={0}
              aria-label={environmentProviderName}
              className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <Icon name={environmentIcon} className="size-4" />
            </span>
          </TooltipTrigger>
          <TooltipContent>{environmentProviderName}</TooltipContent>
        </Tooltip>
      ) : environmentIcon ? (
        <Icon
          name={environmentIcon}
          className={cn(
            "size-4 shrink-0",
            environmentIcon === "Loading" && "animate-spin",
          )}
        />
      ) : null}
      <OptionDisplay
        label="Environment"
        value={environmentLabel}
        compactValue={environmentCompactLabel}
        className="h-6 min-w-0 shrink px-0"
      />
    </div>
  ) : null;
  return (
    <div className="flex min-w-0 max-w-full items-center gap-2 pr-1.5">
      {projectName && addFolder?.available && addFolder.mode === "change" ? (
        // The chip Paul was staring at when he couldn't leave the
        // empty Storage project. It was a label; now it's the control
        // it looked like, with a chevron so it doesn't have to be
        // discovered by hovering.
        <button
          type="button"
          onClick={() => addFolder.open()}
          title={`Change this thread's folder — it's in ${projectName} now`}
          aria-label={`Change this thread's folder, currently ${projectName}`}
          className="inline-flex h-6 min-w-0 max-w-[11rem] shrink items-center gap-1 rounded-md px-1 text-xs leading-tight text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground"
        >
          <Icon name="Folder" className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">{projectName}</span>
          <Icon name="ChevronDown" className="size-3 shrink-0 opacity-70" aria-hidden />
        </button>
      ) : projectName ? (
        <OptionDisplay
          label="Project"
          value={projectName}
          compactValue={projectName}
          leading={<Icon name="Folder" className="size-4 shrink-0" />}
          className="h-6 min-w-0 max-w-[10rem] shrink"
        />
      ) : addFolder?.available ? (
        <button
          type="button"
          onClick={() => addFolder.open()}
          title="Give this thread a project folder"
          className="inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-primary/60 bg-primary/[0.07] px-2.5 text-xs text-primary transition-colors hover:bg-primary/[0.12]"
        >
          <Icon name="Plus" className="size-3.5" aria-hidden />
          Add a folder
        </button>
      ) : null}
      {environmentNode}
      {onCreateNewThreadInEnvironment ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="New thread in this environment"
              onClick={onCreateNewThreadInEnvironment}
              className={cn(
                "-ml-1 inline-flex cursor-pointer shrink-0 items-center justify-center rounded-md px-1 py-0.5 transition-colors hover:bg-state-hover",
                CHROME_SUBTLE_ICON_BUTTON_FOREGROUND_CLASS,
              )}
            >
              <Icon name="MessageSquarePlus" className="size-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent>New thread in this environment</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
});

/** A thread's harness as plain text, for threads with no composer to show it. */
export function ThreadHarnessSummary({ providerId }: { providerId: string }) {
  const provider =
    useSystemProviders().data?.find((entry) => entry.id === providerId) ?? null;
  const { icon: Mark, ariaLabel } = getProviderIconInfo(
    "agent",
    providerId,
    provider,
  );
  return (
    <OptionDisplay
      label="Agent"
      value={provider?.displayName ?? ariaLabel}
      leading={
        provider === null ? (
          <Mark className="size-4 shrink-0" />
        ) : (
          <ProviderIconMark
            provider={provider}
            icon={Mark}
            className="size-4 shrink-0"
          />
        )
      }
      className="h-6 shrink-0"
    />
  );
}
