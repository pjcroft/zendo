import { useEffect, useState } from "react";
import type { RoomDesktopApi, RoomDesktopInfo } from "@cloudroom/desktop-contract";
import { getRoomDesktopInfo } from "@/lib/room-desktop";

interface DesktopUpdateInfo {
  desktopApi: RoomDesktopApi | null;
  desktopInfo: RoomDesktopInfo | null;
  isDesktop: boolean;
}

// Zendo build 65: the renderer no longer polls the upstream website for its
// latest release. That query ran every 15 minutes and could only ever tell
// Paul that somebody else's app had a newer version -- Zendo is rebuilt from
// source, and its auto-updater already points at a dead loopback feed. The
// info below is scrubbed as well as unpolled, so no banner, badge or About
// row can claim an upstream update even if a stale shell reports one.
export function withoutUpstreamUpdate(info: RoomDesktopInfo | null): RoomDesktopInfo | null {
  if (info === null) return null;
  return {
    ...info,
    latestVersion: null,
    pendingVersion: null,
    updateAvailable: false,
    updateDownloaded: false,
    downloadState: undefined,
    installFailed: undefined,
  };
}

export function useDesktopUpdateInfo(): DesktopUpdateInfo {
  const [desktopApi] = useState<RoomDesktopApi | null>(() => getRoomDesktopInfo());
  const [desktopInfo, setDesktopInfo] = useState<RoomDesktopInfo | null>(null);
  useEffect(() => {
    const api = getRoomDesktopInfo();
    if (api === null) {
      return;
    }

    let mounted = true;
    void api
      .getInfo()
      .then((info) => {
        if (mounted) {
          setDesktopInfo(info);
        }
      })
      .catch(() => undefined);
    const unsubscribe = api.onChange((info) => {
      setDesktopInfo(info);
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  return {
    desktopApi,
    desktopInfo: withoutUpstreamUpdate(desktopInfo),
    isDesktop: desktopApi !== null,
  };
}

export function useOpenAtLoginSetting() {
  const { desktopApi, desktopInfo } = useDesktopUpdateInfo();
  const [pending, setPending] = useState<boolean | null>(null);
  const available =
    desktopInfo?.openAtLogin !== undefined &&
    desktopApi?.setOpenAtLogin !== undefined;
  const enabled = pending ?? desktopInfo?.openAtLogin ?? false;

  const setEnabled = async (next: boolean): Promise<boolean> => {
    if (!desktopApi?.setOpenAtLogin) return false;
    setPending(next);
    try {
      return await desktopApi.setOpenAtLogin(next);
    } finally {
      setPending(null);
    }
  };

  return { available, enabled, isPending: pending !== null, setEnabled };
}
