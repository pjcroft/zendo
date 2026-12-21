// Build 75's routes, over the real HTTP surface.
//
// Two things Paul met on 2026-12-21 live here. Picking a grant from the
// Zendo share has to leave a project that remembers the grant — signed
// by a human click, because it widens every future thread, and never a
// twin or a merge on a shared name. And Northwind's dead
// /Volumes/Work checkout has to be removable once the project lives on
// the server only, while its adopted linked-folder record must never
// first-sync a client tree through his Mac on its own.
import { afterEach, describe, expect, it } from "vitest";
import {
  createHumanClickSigner,
  HUMAN_CLICK_HEADER,
} from "@cloudroom/config/human-click";
import { createThread, getProject } from "@cloudroom/db";
import {
  keepOnServerOnly,
  linkedFolderStatus,
  syncThreadLinkedFolder,
} from "../../src/services/linked-folder/service.js";
import {
  createTestAppHarness,
  type TestAppHarness,
} from "../helpers/test-app.js";
import { seedHost, seedPrimaryHost, seedProjectWithSource } from "../helpers/seed.js";

let harness: TestAppHarness | undefined;
afterEach(async () => {
  await harness?.cleanup();
  harness = undefined;
});

const SERVER_PROJECT = "/api/v1/mounted-drive/server-project";
const GRANT = "/code/grants/nas/work/accounts/Northwind";

describe("the Zendo share's routes", { timeout: 90_000 }, () => {
  it("stores the grant on the project, signed, disambiguated and never twinned", async () => {
    const signer = createHumanClickSigner();
    harness = await createTestAppHarness({ humanClickPublicKey: signer.publicKey });
    const host = seedHost(harness.deps);
    seedPrimaryHost(harness.deps, host.id);
    // The Northwind project Paul already has, hand-copied files and all.
    seedProjectWithSource(harness.deps, {
      hostId: host.id, name: "Northwind", path: "/Volumes/Work/accounts/Northwind",
    });
    const post = (headers: Record<string, string>, body: unknown) =>
      harness!.app.fetch(new Request(`http://test${SERVER_PROJECT}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }));
    const body = { name: "Northwind", grantFolder: GRANT, grantName: "nas/work" };

    // An agent asking nicely in JSON gets nothing: a standing grant is
    // a boundary decision, and the desktop signs Paul's click.
    expect((await post({}, body)).status).toBe(403);

    const signed = () => ({ [HUMAN_CLICK_HEADER]: signer.sign("POST", SERVER_PROJECT) ?? "" });
    const made = await post(signed(), body);
    expect(made.status).toBe(201);
    const project = await made.json() as any;
    // Not merged into Northwind, and not a second bare "Northwind" either.
    expect(project).toMatchObject({ name: "Northwind (NAS Work)", grantFolder: GRANT, created: true });
    expect(getProject(harness.db, project.id)?.grantFolder).toBe(GRANT);

    // The same grant folder again is the same project.
    const again = await post(signed(), body);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ id: project.id, created: false });

    // A grants root or a whole device isn't a standing grant.
    for (const grantFolder of ["/code/grants", "/code/grants/nas", "/code/Northwind", "/code/grants/nas/../partner"])
      expect((await post(signed(), { name: "Nope", grantFolder })).status, grantFolder).toBe(400);
  });

  it("won't first-sync an adopted /Volumes record, and lets the dead source go once server-only", async () => {
    harness = await createTestAppHarness();
    const host = seedHost(harness.deps);
    seedPrimaryHost(harness.deps, host.id);
    const { project, source } = seedProjectWithSource(harness.deps, {
      hostId: host.id, name: "Northwind", path: "/Volumes/Work/accounts/Northwind",
    });
    const thread = createThread(harness.db, harness.deps.hub, {
      projectId: project.id, providerId: "acp-antigravity",
      executionTarget: "cloud", status: "idle", title: "Northwind",
    });

    // Adoption happens on a status read, exactly as it did on the
    // Studio. The record exists, has no manifest, and is blocked.
    const status = linkedFolderStatus(harness.deps, project.id);
    expect(status.kind).toBe("linked");
    expect(status.syncBlocked).toMatch(/nobody ever chose that/);
    // Opening the thread asks for a sync. It must not run one — no
    // error about a missing folder, no manifest, just the choice.
    const after = await syncThreadLinkedFolder(harness.deps, thread.id);
    expect(after.syncBlocked).toBeTruthy();
    expect(after.lastSync).toBeNull();
    expect(after.lastError).toBeNull();

    // While it's still linked, the last source stays protected.
    const deleteSource = () => harness!.app.fetch(new Request(
      `http://test/api/v1/projects/${project.id}/sources/${source.id}`,
      { method: "DELETE" },
    ));
    expect((await deleteSource()).status).toBe(409);

    // Paul keeps it on the server only; now the dead checkout row can
    // actually be removed in the app.
    keepOnServerOnly(harness.deps, project.id);
    // The settings page reads this flag; without it "Remove checkout"
    // stayed disabled and the route fix never reached Paul's chair.
    const listed = await harness.app.fetch(new Request("http://test/api/v1/projects"));
    const rows = await listed.json() as any[];
    expect(rows.find((r) => r.id === project.id)?.serverOnly).toBe(true);
    const gone = await deleteSource();
    expect(gone.status, await gone.clone().text()).toBe(200);
    expect(linkedFolderStatus(harness.deps, project.id).kind).toBe("server-only");
  });
});
