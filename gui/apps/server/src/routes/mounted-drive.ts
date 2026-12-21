// The /Volumes guard's routes. Deliberately not thread routes: the
// check belongs to a folder Paul just picked, wherever he picked it,
// and the cloud-thread guard has eaten enough features that were filed
// under a thread because that's where the button happened to be.
// See services/linked-folder/mounted-drive.ts for what a match means.
import type { Hono } from "hono";
import { setProjectHidden } from "@cloudroom/db";
import { z } from "zod";
import { ApiError } from "../errors.js";
import { assertHumanClick } from "../human-click.js";
import type { AppDeps } from "../types.js";
import {
  allowGrantFolder,
  inspectMountedDrive,
  serverProjectForGrant,
} from "../services/linked-folder/mounted-drive.js";

export function registerMountedDriveRoutes(app: Hono, deps: AppDeps): void {
  // What a picked path really is, before anything gets created or
  // linked. An ordinary Mac folder answers null and the picker carries
  // on exactly as it did.
  app.post("/mounted-drive/check", async (c) => {
    const parsed = z.object({ path: z.string().min(1).max(4096) })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success)
      throw new ApiError(400, "invalid_request", "That folder doesn't fit.");
    const drive = await inspectMountedDrive(deps, parsed.data.path);
    // Picking a project Paul already has is him asking for it, so a
    // hidden one comes back rather than being selected invisibly.
    if (drive?.server?.kind === "project")
      setProjectHidden(deps.db, deps.hub, drive.server.project.id, false);
    if (drive?.server?.kind === "grant" && drive.server.existingProject)
      setProjectHidden(deps.db, deps.hub, drive.server.existingProject.id, false);
    return c.json({ drive });
  });

  // The thread already exists, so the grant can go straight into its
  // boundary and Paul is done.
  app.post("/mounted-drive/allow", async (c) => {
    // A boundary change, so a person decides it — the same click the
    // boundary pill needs, not a second door beside it.
    assertHumanClick(c);
    const parsed = z.object({
      threadId: z.string().min(1).max(120),
      folder: z.string().min(1).max(4096),
    }).safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success)
      throw new ApiError(400, "invalid_request", "That grant request doesn't fit, so nothing was changed.");
    return c.json(await allowGrantFolder(deps, parsed.data.threadId, parsed.data.folder));
  });

  // No thread yet: the small server project, with the grant stored on
  // it so every thread here starts with that folder in its boundary.
  app.post("/mounted-drive/server-project", async (c) => {
    // Storing a standing grant is a boundary decision — it widens
    // every future thread in the project — so it takes the same human
    // click as the pill. Build 74's version created an empty project
    // and granted nothing, which is why it didn't need one.
    assertHumanClick(c);
    const parsed = z.object({
      name: z.string().min(1).max(120),
      grantFolder: z.string().min(1).max(4096).optional(),
      grantName: z.string().min(1).max(200).optional(),
    }).safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success)
      throw new ApiError(400, "invalid_request", "That project request doesn't fit, so nothing was created.");
    const project = serverProjectForGrant(deps, parsed.data);
    return c.json(project, project.created ? 201 : 200);
  });
}
