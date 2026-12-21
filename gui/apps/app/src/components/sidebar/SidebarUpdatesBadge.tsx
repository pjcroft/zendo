import { useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@cloudroom/shared-ui/button";
import { Icon } from "@cloudroom/shared-ui/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@cloudroom/shared-ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@cloudroom/shared-ui/tooltip";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import {
  checkErrorDescription,
  getAppUpdateCheckSnapshot,
  runAppUpdateCheck,
  subscribeAppUpdateCheck,
} from "@/components/settings/app-update-check-store";
import { getSettingsSectionRoutePath } from "@/components/settings/settings-sections";
import { appToast } from "@/components/ui/app-toast";
import { RoomLogo } from "@/components/ui/cloudroom-logo";
import { SidebarMenuItem } from "@/components/ui/sidebar.js";
import { useRetryHostUpdate } from "@/hooks/mutations/host-mutations";
import { useHostDesktopUpdate } from "@/hooks/queries/cloudroom-queries";
import { useUpdateInventory } from "@/hooks/useUpdateInventory";
import { formatBuildVersion } from "@/lib/build-version";
import { copyToClipboardWithToast } from "@/lib/clipboard";
import { getRoomDesktopInfo } from "@/lib/room-desktop";
import { getSettingsRoutePath, SETTINGS_ROUTE_PATH } from "@/lib/route-paths";

interface SidebarUpdatesBadgeProps {
  onNavigate?: () => void;
}

const CHIP_CLASS = cn(
  "flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-sidebar-border px-2",
  "text-xs font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent",
);

function formatCloudroomVersion(version: string): string {
  const short = /^v?\d+(?:\.\d+)*/.exec(version)?.[0] ?? version;
  return formatBuildVersion(short);
}

export function SidebarUpdatesBadge({ onNavigate }: SidebarUpdatesBadgeProps) {
  const queryClient = useQueryClient();
  const inventory = useUpdateInventory();
  const retryHostUpdate = useRetryHostUpdate();
  const navigate = useNavigate();
  const [roomOpen, setRoomOpen] = useState(false);
  const [isRelaunching, setIsRelaunching] = useState(false);
  const [retryingHostIds, setRetryingHostIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const isCheckingAppUpdate = useSyncExternalStore(
    subscribeAppUpdateCheck,
    getAppUpdateCheckSnapshot,
  );
  const desktopApi = getRoomDesktopInfo();
  const isDesktop = desktopApi !== null;
  const hostUpdate = useHostDesktopUpdate(!isDesktop && roomOpen);

  const stuckDaemons = inventory.machines.filter(
    (machine) => machine.canRetryDaemonUpdate,
  );
  const stuckDaemonCount = stuckDaemons.length;
  // War Room tweak #2: the sidebar "⬇ Cloudroom" pill advertised stock
  // app/desktop updates (its download path leads to cloudroom.dev and would
  // replace War Room with the stock app). War Room updates are rebuilt from
  // source, so app/desktop update counts no longer raise the pill; only a
  // stuck host daemon (a recovery control) still surfaces here.
  // War Room (Tweak #34): the provider-CLI update chip is gone entirely —
  // its Update button ran the stock host-daemon CLI installer, which only
  // errors in this build; provider CLIs are updated outside the app.
  const roomUpdateCount = stuckDaemonCount;

  if (roomUpdateCount === 0) {
    return null;
  }

  const desktopInfo = inventory.desktopInfo;
  const appUpdatePending =
    inventory.appUpdateAvailable ||
    inventory.desktopUpdateReady ||
    desktopInfo?.updateAvailable === true;
  const roomUpdateTo = appUpdatePending
    ? SETTINGS_ROUTE_PATH
    : getSettingsRoutePath("machines");
  const roomUpdateState = appUpdatePending
    ? { settingsTarget: "About" }
    : undefined;
  const roomTitle =
    roomUpdateCount === 1 ? "Zendo update" : "Zendo updates";
  const roomLabel =
    roomUpdateCount === 1 ? "Zendo update available" : "Zendo updates available";
  const canRelaunchDesktop =
    (inventory.desktopUpdateReady || desktopInfo?.updateDownloaded === true) &&
    desktopApi !== null;
  const canRestart = canRelaunchDesktop || hostUpdate !== null;
  const restarting = isRelaunching || hostUpdate?.restarting === true;
  const isDownloading = desktopInfo?.downloadState === "downloading";
  const downloadFailed = desktopInfo?.downloadState === "failed";
  const canSelfDownload =
    desktopInfo?.autoUpdateEnabled === true &&
    desktopApi !== null &&
    !desktopInfo.installNeedsMove &&
    !desktopInfo.installFailed;
  const roomUpdateRunning =
    restarting || isDownloading || retryingHostIds.size > 0;
  const currentVersion =
    desktopInfo?.version ??
    inventory.systemVersion?.desktopVersion ??
    inventory.systemVersion?.currentVersion ??
    null;
  const pendingVersion =
    desktopInfo?.updateAvailable || inventory.desktopUpdateReady
      ? (desktopInfo?.pendingVersion ?? desktopInfo?.latestVersion ?? null)
      : hostUpdate !== null
        ? hostUpdate.version
        : inventory.appUpdateAvailable
          ? (inventory.systemVersion?.latestVersion ?? null)
          : null;
  const shownCurrent = currentVersion
    ? formatCloudroomVersion(currentVersion)
    : null;
  const shownNext = pendingVersion
    ? formatCloudroomVersion(pendingVersion)
    : null;
  const showUpgrade = shownNext !== null && shownNext !== shownCurrent;

  function handleRelaunch(): void {
    if (hostUpdate !== null) {
      hostUpdate.restart();
      return;
    }
    if (desktopApi === null) return;
    setIsRelaunching(true);
    void desktopApi
      .installUpdate()
      .catch((error: unknown) => {
        appToast.error("Relaunch failed", {
          description: checkErrorDescription(error),
        });
      })
      .finally(() => setIsRelaunching(false));
  }

  function handleRetryDownload(): void {
    runAppUpdateCheck({ desktopApi, queryClient, notifyResult: true });
  }

  function handleOpenDownload(): void {
    handleRetryDownload();
  }

  function handleCopyUpgradeCommand(): void {
    const command = inventory.systemVersion?.upgradeCommand;
    if (!command) return;
    void copyToClipboardWithToast(command, {
      successMessage: "Upgrade command copied",
      errorMessage: "Couldn't copy upgrade command",
    });
  }

  function handleRetryDaemon(hostId: string): void {
    setRetryingHostIds((current) => new Set(current).add(hostId));
    // mutateAsync, not mutate: a second Retry must not drop the first one's cleanup. The query client already toasts errors.
    void retryHostUpdate
      .mutateAsync(hostId)
      .catch(() => {})
      .finally(() => {
        setRetryingHostIds((current) => {
          const next = new Set(current);
          next.delete(hostId);
          return next;
        });
      });
  }

  function openRoomSettings(): void {
    setRoomOpen(false);
    onNavigate?.();
    void navigate(
      roomUpdateTo,
      roomUpdateState ? { state: roomUpdateState } : undefined,
    );
  }

  function openChangelog(): void {
    setRoomOpen(false);
    onNavigate?.();
    void navigate(getSettingsSectionRoutePath("changelog"));
  }

  const roomNote = restarting ? (
    desktopInfo?.installNeedsPassword ? (
      "Waiting for your Mac password…"
    ) : (
      "Restarting Zendo…"
    )
  ) : canRestart ? (
    desktopInfo?.installFailed ? (
      <>
        Previous restart didn&apos;t install. Try again, or{" "}
        <button
          type="button"
          className="underline underline-offset-2 hover:text-foreground"
          onClick={handleOpenDownload}
        >
          download it
        </button>
        .
      </>
    ) : desktopInfo?.installNeedsPassword ? (
      "Enter your Mac password once, then updates install by themselves."
    ) : (
      "Running agents resume automatically."
    )
  ) : isDownloading ? (
    "Downloading update in the background…"
  ) : downloadFailed ? (
    <>
      Download failed. Retry or{" "}
      <button
        type="button"
        className="underline underline-offset-2 hover:text-foreground"
        onClick={handleOpenDownload}
      >
        download from the website
      </button>
      .
    </>
  ) : desktopInfo?.installNeedsMove ? (
    "Move Zendo to Applications, then reopen it there."
  ) : !isDesktop && inventory.appUpdateAvailable ? (
    "Copy the upgrade command to update this server."
  ) : null;

  return (
    <SidebarMenuItem className="flex min-w-0 items-center gap-1">
      {roomUpdateCount > 0 ? (
        <Popover open={roomOpen} onOpenChange={setRoomOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={roomLabel}
                  data-testid="sidebar-updates-badge-bb"
                  className={cn(CHIP_CLASS, "data-[state=open]:bg-sidebar-accent")}
                >
                  <Icon
                    name={roomUpdateRunning ? "Loading" : "Download"}
                    className={cn(
                      "size-3 text-muted-foreground",
                      roomUpdateRunning && "animate-spin",
                    )}
                  />
                  Zendo
                </button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent side="top">{roomLabel}</TooltipContent>
          </Tooltip>
          <PopoverContent
            side="top"
            align="start"
            sideOffset={6}
            mobileTitle={roomTitle}
            aria-label={roomTitle}
            className="w-72 p-0"
          >
            <p className="px-3 pt-3 pb-1 text-sm font-medium">{roomTitle}</p>
            <ul className="px-1 pb-1">
              {appUpdatePending ? (
                <li
                  data-testid="sidebar-cloudroom-update-row"
                  className="flex flex-col gap-1 rounded-md px-2 py-2"
                >
                  <div className="flex items-center gap-2.5">
                    <RoomLogo className="size-4 shrink-0" aria-hidden />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm">Zendo</span>
                      <span className="truncate text-2xs text-muted-foreground">
                        {shownCurrent && showUpgrade ? (
                          <>
                            {shownCurrent}
                            <span className="px-1">→</span>
                            <span className="font-semibold text-version-upgrade">
                              {shownNext}
                            </span>
                          </>
                        ) : shownNext ? (
                          <span className="font-semibold text-version-upgrade">
                            {shownNext}
                          </span>
                        ) : downloadFailed ? (
                          <span className="text-destructive">
                            Download failed
                          </span>
                        ) : (
                          shownCurrent ?? "Update available"
                        )}
                      </span>
                    </span>
                    {restarting ? (
                      <Icon
                        name="Loading"
                        aria-label="Restarting Zendo"
                        className="size-4 animate-spin text-muted-foreground"
                      />
                    ) : canRestart ? (
                      <Button
                        size="sm"
                        className="h-6 px-2 text-xs"
                        onClick={handleRelaunch}
                      >
                        Restart now
                      </Button>
                    ) : isDownloading ? (
                      <Icon
                        name="Loading"
                        aria-label="Downloading Zendo update"
                        className="size-4 animate-spin text-muted-foreground"
                      />
                    ) : downloadFailed ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-xs"
                        disabled={isCheckingAppUpdate}
                        onClick={handleRetryDownload}
                      >
                        Retry
                      </Button>
                    ) : desktopInfo?.updateAvailable ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-xs"
                        disabled={canSelfDownload && isCheckingAppUpdate}
                        onClick={
                          canSelfDownload
                            ? handleRetryDownload
                            : handleOpenDownload
                        }
                      >
                        Download
                      </Button>
                    ) : !isDesktop && inventory.appUpdateAvailable ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-xs"
                        onClick={handleCopyUpgradeCommand}
                      >
                        Copy command
                      </Button>
                    ) : null}
                  </div>
                  {roomNote !== null ? (
                    <p className="pl-6.5 text-2xs text-muted-foreground">
                      {roomNote}
                    </p>
                  ) : null}
                </li>
              ) : null}
              {stuckDaemons.map((machine) => {
                const retrying = retryingHostIds.has(machine.host.id);
                return (
                  <li
                    key={machine.host.id}
                    data-testid="sidebar-daemon-update-row"
                    className="flex items-center gap-2.5 rounded-md px-2 py-2"
                  >
                    <Icon
                      name="Laptop"
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm">
                        {machine.host.name}
                      </span>
                      <span className="truncate text-2xs text-muted-foreground">
                        Daemon update failed
                      </span>
                    </span>
                    {retrying ? (
                      <Icon
                        name="Loading"
                        aria-label={`Retrying ${machine.host.name} daemon update`}
                        className="size-4 animate-spin text-muted-foreground"
                      />
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-xs"
                        onClick={() => handleRetryDaemon(machine.host.id)}
                      >
                        Retry
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="flex items-center justify-between border-t px-2 py-2">
              <Button
                size="sm"
                variant="ghost"
                className="h-7 gap-1.5 px-2 text-xs text-muted-foreground"
                onClick={openRoomSettings}
              >
                <Icon name="Settings" className="size-3.5" />
                Settings
              </Button>
              {appUpdatePending ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-muted-foreground"
                  onClick={openChangelog}
                >
                  Changelog
                </Button>
              ) : null}
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
    </SidebarMenuItem>
  );
}
