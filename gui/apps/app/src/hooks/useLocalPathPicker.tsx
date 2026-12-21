import { useCallback } from "react";
import { normalizeProjectPathInput } from "@cloudroom/domain";
import type { HostPlatform } from "@cloudroom/host-daemon-contract";
import { useDialogState } from "@/hooks/useDialogState";
import { useHostDaemon } from "@/hooks/useHostDaemon";
import {
  selectHosts,
  useHosts,
  usePrimaryHost,
} from "@/hooks/queries/host-queries";
import { sdk } from "@/lib/sdk";
import type {
  ProjectPathDialogSubmitHandler,
  ProjectPathDialogTarget,
} from "@/components/dialogs/ProjectPathDialog";
import {
  checkMountedDrive,
  isVolumesPath,
  type GrantMatch,
  type MountedDriveInfo,
} from "@/components/dialogs/MountedDriveGuard";

export interface LocalPathSubmitParams {
  path: string;
  hostId: string;
  target: ProjectPathDialogTarget;
  closeDialog: () => void;
}

export interface LocalPathGrantParams extends LocalPathSubmitParams {
  drive: MountedDriveInfo;
  match: GrantMatch;
}

export interface LocalPathServerProjectParams extends LocalPathSubmitParams {
  project: { id: string; name: string };
  folder: string;
  pickedFolder: string;
}

interface UseLocalPathPickerOptions {
  isPending: boolean;
  submit: (params: LocalPathSubmitParams) => void;
  /**
   * Taking the server grant instead, where this picker can do something
   * real with one. Creating a project can: a small server project. Adding
   * a source to a project that already lives on the server can't, so that
   * dialog gives Paul the boundary-pill steps and no button that pretends.
   */
  onGrant?: (params: LocalPathGrantParams) => void;
  /** A project Paul already has, picked from the Zendo share itself. */
  onServerProject?: (params: LocalPathServerProjectParams) => void;
}

interface LocalPathPickerController {
  isAvailable: boolean;
  hostId: string | null;
  hostName: string | null;
  openPathEntry: (target: ProjectPathDialogTarget) => void;
  openPicker: (target: ProjectPathDialogTarget) => void;
  platform: HostPlatform | null;
  projectPathDialog: ReturnType<typeof useDialogState<ProjectPathDialogTarget>>;
  submitProjectPath: ProjectPathDialogSubmitHandler;
}

interface PathPickerHost {
  canUseNativeFolderPicker: boolean;
  clientHostId: string | null;
  hostId: string | null;
  hostName: string | null;
}

export function usePathPickerHost(): PathPickerHost {
  const { localDaemonHostId, supportsNativeFolderPicker } = useHostDaemon();
  const primaryHost = usePrimaryHost();

  const connectedPrimaryHostId =
    primaryHost?.status === "connected" ? primaryHost.id : null;
  const hostId = connectedPrimaryHostId ?? localDaemonHostId;
  const hostName =
    primaryHost && primaryHost.id === hostId ? primaryHost.name : null;
  const canUseNativeFolderPicker =
    supportsNativeFolderPicker &&
    localDaemonHostId !== null &&
    hostId === localDaemonHostId;

  return {
    canUseNativeFolderPicker,
    clientHostId: localDaemonHostId,
    hostId,
    hostName,
  };
}

export function useLocalPathPicker({
  isPending,
  submit,
  onGrant,
  onServerProject,
}: UseLocalPathPickerOptions): LocalPathPickerController {
  const { platform } = useHostDaemon();
  const { canUseNativeFolderPicker, clientHostId, hostId, hostName } =
    usePathPickerHost();
  const hostsQuery = useHosts();
  const isLoadingHosts = hostsQuery.isPending;
  const connectedHostCount = selectHosts(hostsQuery.data, "all").filter(
    (host) => host.status === "connected",
  ).length;
  const projectPathDialog = useDialogState<ProjectPathDialogTarget>();
  const closeDialog = projectPathDialog.onClose;

  const submitPath = useCallback(
    (
      path: string,
      target: ProjectPathDialogTarget,
      targetHostId: string | null,
    ) => {
      if (isPending || !targetHostId) return;
      const params = { path, hostId: targetHostId, target, closeDialog };
      // An ordinary folder submits exactly as it always did, in the same
      // breath. Only /Volumes waits for an answer, because only /Volumes
      // can be a network share wearing a Mac folder's clothes.
      if (!isVolumesPath(path)) return submit(params);
      void checkMountedDrive(path, onGrant && target.kind === "create"
        ? {
            // Creating a project can take the server's own folder as
            // it is, with no dialog. A share the server merely has a
            // grant for still gets the warning and this button.
            serverFolder: "accept" as const,
            grantLabel: "Make a server project instead",
            grantNote: "Zendo can make a small project on the server for this instead of linking the share, and it will remember the grant folder — every thread in it starts with that folder in its boundary.",
          }
        : {
            steps: (match) => `This project already lives on the server, so it doesn't need the share linked to it. In one of its threads, open the boundary pill in the composer and allow ${match.folder}.`,
          }).then((decision) => {
        if (decision.action === "proceed") submit(params);
        else if (decision.action === "grant" && onGrant) {
          closeDialog();
          onGrant({ ...params, drive: decision.drive, match: decision.match });
        } else if (decision.action === "server-project" && onServerProject) {
          closeDialog();
          onServerProject({ ...params, project: decision.project, folder: decision.folder, pickedFolder: decision.pickedFolder });
        }
        // Choosing another folder leaves the typed-path dialog open
        // where it was, with nothing created.
      });
    },
    [closeDialog, isPending, onGrant, onServerProject, submit],
  );

  const openPicker = useCallback(
    (target: ProjectPathDialogTarget) => {
      if (isPending || !hostId) return;

      if (canUseNativeFolderPicker && clientHostId !== null) {
        void (async () => {
          let selectedPath: string | null;
          try {
            selectedPath = (
              await sdk.hosts.pickFolder({ hostId, clientHostId })
            ).path;
          } catch {
            projectPathDialog.onOpen(target);
            return;
          }
          if (!selectedPath) return;
          submitPath(normalizeProjectPathInput(selectedPath), target, hostId);
        })();
        return;
      }

      projectPathDialog.onOpen(target);
    },
    [
      canUseNativeFolderPicker,
      clientHostId,
      hostId,
      isPending,
      projectPathDialog,
      submitPath,
    ],
  );

  const submitProjectPath = useCallback<ProjectPathDialogSubmitHandler>(
    (target, path, selectedHostId) => {
      submitPath(path, target, selectedHostId);
    },
    [submitPath],
  );

  const openPathEntry = useCallback(
    (target: ProjectPathDialogTarget) => {
      if (isLoadingHosts || connectedHostCount > 1) {
        projectPathDialog.onOpen(target);
        return;
      }
      openPicker(target);
    },
    [connectedHostCount, isLoadingHosts, openPicker, projectPathDialog],
  );

  return {
    isAvailable: hostId != null,
    hostId,
    hostName,
    openPathEntry,
    openPicker,
    platform,
    projectPathDialog,
    submitProjectPath,
  };
}
