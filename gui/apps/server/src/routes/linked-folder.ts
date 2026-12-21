// Linked-folder routes (build 64): where a project's files live, the
// sync itself, and Paul's answers when both sides moved. Everything
// here runs on this Mac's server; the Core isn't involved beyond the
// command channel the sync already rides. See
// services/linked-folder/service.ts for the shape and engine.ts for
// why it's safe.
import type { Hono } from "hono";
import { z } from "zod";
import { getProject, getThread } from "@cloudroom/db";
import { ApiError } from "../errors.js";
import type { AppDeps } from "../types.js";
import {
  allLinkedFolderStatuses,
  keepOnServerOnly,
  linkFolderHere,
  syncThreadLinkedFolder,
  threadLinkedFolderStatus,
} from "../services/linked-folder/service.js";

const syncSchema = z.object({
  resolutions: z
    .record(
      z.string().min(1).max(1024),
      z.object({
        choice: z.enum(["mac", "server"]),
        macHash: z.string().nullable(),
        serverHash: z.string().nullable(),
      }),
    )
    .optional(),
  // Paul's answer to a mass removal the breaker held. The token binds
  // it to the exact files and hashes he was shown; the engine asks
  // again if the folder moved in between.
  massRemoval: z
    .object({
      token: z.string().min(1).max(128),
      choice: z.enum(["move-aside", "restore"]),
    })
    .optional(),
});

export function registerLinkedFolderRoutes(app: Hono, deps: AppDeps): void {
  // The picker asks once for every project, so each row can say where
  // its files go before Paul picks it.
  app.get("/linked-folders", (c) =>
    c.json({ projects: allLinkedFolderStatuses(deps) }),
  );

  const base = "/threads/:threadId/linked-folder";
  app.get(base, async (c) =>
    c.json(await threadLinkedFolderStatus(deps, c.req.param("threadId"))),
  );

  app.post(`${base}/sync`, async (c) => {
    const parsed = syncSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success)
      throw new ApiError(
        400,
        "invalid_request",
        "That sync request doesn't fit, so nothing was changed.",
      );
    // A sync that couldn't run answers with its status and the reason
    // in it, rather than an HTTP error the thread would have to dress
    // up. "It hasn't synced, and here's why" is the honest card.
    return c.json(
      await syncThreadLinkedFolder(
        deps,
        c.req.param("threadId"),
        parsed.data.resolutions,
        parsed.data.massRemoval,
      ),
    );
  });

  const projectOf = (threadId: string) => {
    const thread = getThread(deps.db, threadId);
    if (!thread?.projectId || !getProject(deps.db, thread.projectId))
      throw new ApiError(
        409,
        "linked_folder_no_project",
        "This thread hasn't got a project folder to link, so nothing was changed.",
      );
    return thread.projectId;
  };

  app.post(`${base}/link`, async (c) => {
    const { macPath } = z
      .object({ macPath: z.string().min(1) })
      .parse(await c.req.json().catch(() => ({})));
    try {
      const status = linkFolderHere(
        deps,
        projectOf(c.req.param("threadId")),
        macPath,
      );
      // Linking and then waiting for some later trigger would leave
      // Paul looking at an empty folder he just picked. Sync now; a
      // failure lands in the status, in plain words.
      return c.json(
        status.kind === "linked"
          ? await syncThreadLinkedFolder(deps, c.req.param("threadId"))
          : status,
      );
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(
        409,
        "linked_folder_refused",
        error instanceof Error ? error.message : String(error),
      );
    }
  });

  app.post(`${base}/server-only`, (c) =>
    c.json(keepOnServerOnly(deps, projectOf(c.req.param("threadId")))),
  );
}
