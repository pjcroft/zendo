import type { QueryClient } from "@tanstack/react-query";
import type { RoomDesktopApi } from "@cloudroom/desktop-contract";
import { appToast } from "@/components/ui/app-toast";
import { hydrateSystemVersionCache } from "@/hooks/cache-owners/system-version-cache-owner";
import { sdk } from "@/lib/sdk";

let isChecking = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeAppUpdateCheck(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAppUpdateCheckSnapshot(): boolean {
  return isChecking;
}

export function checkErrorDescription(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return "The update check did not complete.";
}

export function startAppUpdateCheck(check: () => Promise<void>): void {
  if (isChecking) {
    return;
  }
  isChecking = true;
  notify();

  void check()
    .catch((error: unknown) => {
      appToast.error("Update check failed", {
        description: checkErrorDescription(error),
      });
    })
    .finally(() => {
      isChecking = false;
      notify();
    });
}

export function runAppUpdateCheck({
  desktopApi,
  queryClient,
  notifyResult = false,
}: {
  desktopApi: RoomDesktopApi | null;
  queryClient: QueryClient;
  notifyResult?: boolean;
}): void {
  startAppUpdateCheck(async () => {
    if (desktopApi !== null) {
      // Zendo build 65: a manual check doesn't ask the upstream website
      // either. Zendo is rebuilt from source, so the installed build is the
      // current one by definition until Paul installs the next.
      const info = await desktopApi.getInfo().catch(() => null);
      if (!notifyResult) return;
      appToast.success("Zendo is up to date", {
        description: info?.version,
      });
      return;
    }

    const version = await sdk.system.version({ force: true });
    hydrateSystemVersionCache({ queryClient, version });
    if (!notifyResult) return;
    if (version.updateAvailable) {
      appToast.message(`Zendo ${version.latestVersion} is available`);
    } else {
      appToast.success("Zendo is up to date", {
        description: version.desktopVersion ?? version.currentVersion,
      });
    }
  });
}

export function resetAppUpdateCheckStoreForTests(): void {
  isChecking = false;
  listeners.clear();
}
