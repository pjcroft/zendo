// Add or change a folder routes (builds 70 and 74). One set of routes
// for both, because it's one dialog and one move engine — and because
// these three mutations are already classified in the cloud-thread
// guard, where a new spelling would have been one more chance for a
// dead button. See services/threads/add-folder.ts for the shape and
// why the files land in the order they do.
import type { Hono } from "hono";
import { z } from "zod";
import { ApiError } from "../errors.js";
import { assertHumanClick } from "../human-click.js";
import type { AppDeps } from "../types.js";
import {
  addFolder,
  addFolderState,
  checkMacFolder,
  planServerFolder,
} from "../services/threads/add-folder.js";

const choiceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("server"),
    name: z.string().min(1).max(120),
    draftProjectId: z.string().min(1).max(80),
  }),
  z.object({
    kind: z.literal("mac"),
    macPath: z.string().min(1).max(4096),
    name: z.string().max(120).optional(),
  }),
  z.object({ kind: z.literal("existing"), projectId: z.string().min(1).max(80) }),
  // A grant the /Volumes guard recognised: a small server project plus
  // the grant folder allowed in the thread's boundary. The folder is
  // checked against the Core before anything is created.
  z.object({
    kind: z.literal("grant"),
    name: z.string().min(1).max(120),
    draftProjectId: z.string().min(1).max(80),
    grantFolder: z.string().min(1).max(4096),
  }),
]);

export function registerAddFolderRoutes(app: Hono, deps: AppDeps): void {
  const base = "/threads/:threadId/add-folder";

  app.get(base, async (c) => c.json(await addFolderState(deps, c.req.param("threadId"))));

  // The dialog asks as Paul types, so the path under the name is the
  // real one — collision suffix included — rather than a guess the
  // server then contradicts.
  app.post(`${base}/plan`, async (c) => {
    const parsed = z
      .object({ draftProjectId: z.string().min(1).max(80), name: z.string().max(120) })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success)
      throw new ApiError(400, "invalid_request", "That folder name doesn't fit.");
    return c.json(
      await planServerFolder(deps, c.req.param("threadId"), parsed.data.draftProjectId, parsed.data.name),
    );
  });

  app.post(`${base}/mac-folder`, async (c) => {
    const parsed = z
      .object({ macPath: z.string().min(1).max(4096) })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success)
      throw new ApiError(400, "invalid_request", "That folder doesn't fit.");
    return c.json(checkMacFolder(deps, parsed.data.macPath));
  });

  app.post(base, async (c) => {
    const parsed = z
      .object({
        choice: choiceSchema,
        files: z.array(z.string().min(1).max(512)).max(500).default([]),
      })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success)
      throw new ApiError(400, "invalid_request", "That folder request doesn't fit, so nothing was changed.");
    // The grant choice widens the thread's boundary, so it needs the
    // same human click the boundary pill does. The other choices move a
    // thread without granting it anything.
    if (parsed.data.choice.kind === "grant") assertHumanClick(c);
    return c.json(
      await addFolder(deps, c.req.param("threadId"), parsed.data.choice, parsed.data.files),
    );
  });
}
