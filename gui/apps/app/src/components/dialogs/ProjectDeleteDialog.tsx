import { useEffect, useState } from "react";
import { fetchWithAppSurface } from "@/lib/app-surface";
import {
  ConfirmDeleteDialog,
  ConfirmDeleteDialogContent,
} from "./ConfirmDeleteDialog";

export interface ProjectDeleteDialogTarget {
  id: string;
  name: string;
}

interface ProjectDeleteDialogProps {
  target: ProjectDeleteDialogTarget | null;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: (projectId: string) => void;
}

export function ProjectDeleteDialog({
  target,
  pending,
  onOpenChange,
  onDelete,
}: ProjectDeleteDialogProps) {
  return (
    <ConfirmDeleteDialog open={target !== null} onOpenChange={onOpenChange}>
      {target ? (
        <ProjectDeleteDialogContent
          target={target}
          pending={pending}
          onDelete={onDelete}
          onCancel={() => onOpenChange(false)}
        />
      ) : null}
    </ConfirmDeleteDialog>
  );
}

interface ProjectDeleteDialogContentProps {
  target: ProjectDeleteDialogTarget;
  pending: boolean;
  onDelete: (projectId: string) => void;
  onCancel?: () => void;
}

interface DeletePreview {
  server: { folder: string; folderName: string; folderOnDisk: boolean; serverThreads: number } | null;
  blocked: string | null;
  serverThreads: number;
  sandboxThreads: number;
}

export function ProjectDeleteDialogContent({
  target,
  pending,
  onDelete,
  onCancel,
}: ProjectDeleteDialogContentProps) {
  // The confirmation names the server's real folder, so it asks before it offers the
  // button. A same-named project can live at test-bb_proj_… on the server, and a
  // confirmation that guessed the name from the project would be naming the wrong
  // folder on the one screen where that matters most.
  const [preview, setPreview] = useState<DeletePreview | "loading" | "failed">("loading");
  useEffect(() => {
    let live = true;
    fetchWithAppSurface(`/api/v1/projects/${encodeURIComponent(target.id)}/delete-preview`)
      .then(async (response) => (response.ok ? ((await response.json()) as DeletePreview) : "failed" as const))
      .catch(() => "failed" as const)
      .then((answer) => { if (live) setPreview(answer); });
    return () => { live = false; };
  }, [target.id]);

  let description: string;
  let confirmDisabled = false;
  if (preview === "loading") {
    description = `Checking what "${target.name}" holds on your server…`;
    confirmDisabled = true;
  } else if (preview === "failed") {
    description = `This Mac couldn't check what "${target.name}" holds on your server, so it won't delete the project blind. Nothing was deleted. Close this and try again in a moment.`;
    confirmDisabled = true;
  } else if (preview.blocked) {
    description = preview.blocked;
    confirmDisabled = true;
  } else if (preview.server) {
    const threads = Math.max(preview.server.serverThreads, preview.serverThreads);
    const threadText = threads
      ? `its ${threads} server thread${threads === 1 ? "" : "s"} (archived ones included, on every computer)`
      : "any server threads in it";
    const folderText = preview.server.folderOnDisk
      ? `the server folder ${preview.server.folder} and everything in it`
      : `its server record (the folder ${preview.server.folder} is already gone from the server)`;
    description = `Delete "${target.name}"? This permanently deletes ${threadText} and ${folderText}. That's gone forever, not archived, and it can't be undone. The folder on this Mac is not touched.`;
  } else {
    const sandbox = preview.sandboxThreads
      ? ` Its ${preview.sandboxThreads} Cloud thread${preview.sandboxThreads === 1 ? " is" : "s are"} archived on every computer, and their running work stops.`
      : "";
    description = `Delete "${target.name}" and all of its threads, including archived ones? This project only lives on this Mac, so there's no server folder to remove, and the folder on this Mac is not touched.${sandbox} This cannot be undone.`;
  }
  return (
    <ConfirmDeleteDialogContent
      title="Delete project?"
      description={description}
      confirmLabel="Delete project"
      pending={pending}
      confirmDisabled={confirmDisabled}
      onConfirm={() => onDelete(target.id)}
      onCancel={onCancel}
    />
  );
}

interface ProjectHideDialogProps {
  target: ProjectDeleteDialogTarget | null;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onHide: (projectId: string) => void;
}

export function ProjectHideDialog({
  target,
  pending,
  onOpenChange,
  onHide,
}: ProjectHideDialogProps) {
  return (
    <ConfirmDeleteDialog open={target !== null} onOpenChange={onOpenChange}>
      {target ? (
        <ConfirmDeleteDialogContent
          title="Hide project?"
          description={`Hide "${target.name}" from the sidebar? Its threads and loops keep running. To bring it back, add its folder again or use Settings → Projects.`}
          confirmLabel="Hide project"
          confirmVariant="default"
          pending={pending}
          onConfirm={() => onHide(target.id)}
        />
      ) : null}
    </ConfirmDeleteDialog>
  );
}
