// Add a folder (build 70), staged for capture against the approved
// renderings: the real + menu, footer chip, dialog and boundary pill on
// Gothic tokens, with only the add-folder and boundary answers faked.
import { useEffect } from "react";
import { gothicNoirThemeCss } from "@/lib/themes/gothic-noir";
import { clearAppThemePreview, previewAppThemeCss } from "@/lib/themes";
import { PromptBoxActionsMenu } from "@/components/promptbox/PromptBoxActionsMenu";
import { ThreadEnvironmentSummary } from "@/components/promptbox/ThreadEnvironmentSummary";
import { BoundaryPill } from "@/components/promptbox/BoundaryPill";
import { AddFolderProvider, useAddFolder } from "./add-folder";

export default { title: "thread/Add a folder" };

const state = {
  eligible: true, reason: null, shape: "root", workspace: "/code", attributable: false,
  draftProjectId: "proj_shop", suggestedName: "PM tools", busy: false, subagentsBusy: false, queued: null,
  projects: [{ id: "proj_test", name: "TEST", kind: "server", macPath: null, serverPath: "/code/TEST" }],
  files: [
    { name: "DASHBOARD-BOT-BRIEF.md", directory: false, bytes: 18400, modified_ms: Date.now() - 3600_000, during_thread: true },
    { name: "TEST", directory: true, bytes: 240000, modified_ms: Date.now() - 3 * 86_400_000, during_thread: false },
  ],
};
let shape = "root";

function fake() {
  const original = window.fetch.bind(window);
  window.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { "Content-Type": "application/json" } });
    if (url.includes("/add-folder/plan")) return json({ path: "/code/PM-tools", folder: "PM-tools", name: "PM tools", taken: false, registered: false });
    if (url.includes("/add-folder")) return json(state);
    if (url.includes("/boundary")) return json({ boundary: { mode: "project", folders: [] }, scratch: "/tmp", unenforced_reason: null, running: false, busy: false, workspace: shape === "root" ? "/code" : "/code/PM-tools", workspace_shape: shape, workspace_id: shape === "root" ? "legacy" : "bb_proj_shop", grants: [], enforced: true });
    return original(input, init);
  }) as typeof fetch;
  return () => { window.fetch = original; };
}
fake();
function Opener({ what }: { what: string }) {
  const add = useAddFolder();
  useEffect(() => {
    const t = setTimeout(() => {
      if (what === "dialog") add?.open();
      if (what === "menu") { const b=document.querySelector<HTMLButtonElement>('[aria-label="Prompt actions"]'); b?.focus(); b?.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true})); }
    }, 300);
    return () => clearTimeout(t);
  }, []);
  return null;
}
function Stage({ what, after = false, narrow = false }: { what: string; after?: boolean; narrow?: boolean }) {
  shape = after ? "project" : "root";
  useEffect(() => { previewAppThemeCss(gothicNoirThemeCss); return () => clearAppThemePreview(); }, []);
  return (
    <div className="flex min-h-screen bg-background text-foreground" style={{ width: narrow ? 480 : undefined }}>
      {!narrow && <aside className="w-64 shrink-0 border-r border-border bg-sidebar p-4 text-sm">
        <div className="mb-3 font-medium">Zendo</div>
        {after && <div className="mb-1 px-2 text-xs uppercase tracking-wide text-muted-foreground">PM tools</div>}
        <div className="rounded-md bg-sidebar-accent px-2 py-1.5">what are some ideas for PM tools…</div>
        {!after && <div className="mt-1 px-2 py-1 text-muted-foreground">Personal</div>}
      </aside>}
      <main className="flex min-w-0 flex-1 flex-col p-8" style={what === "menu" ? { paddingBottom: 260 } : undefined}>
        <div className="flex-1 space-y-4 text-[15px]">
          <p className="ml-auto w-fit rounded-2xl bg-muted px-4 py-3">what are some ideas for PM tools or apps we could build?</p>
          <p>A few that fit how you already work. The strongest is a scope-gap check you can run before a kickoff…</p>
          {after && <div className="rounded-lg border border-border px-4 py-3 text-sm"><b>This thread has a folder now.</b><br /><span className="text-muted-foreground">The agent restarted in /code/PM-tools. Copied: DASHBOARD-BOT-BRIEF.md. The originals stayed where they were.</span></div>}
        </div>
        <AddFolderProvider threadId={after ? "thr_after" : "thr_one"} projectId={after ? "proj_shop" : "proj_personal"} available={!after}>
          <Opener what={what} />
          <div className="rounded-2xl border border-border bg-card p-4">
            <p className="mb-4 text-muted-foreground">Ask anything…</p>
            <div className="flex min-w-0 items-center gap-2">
              <PromptBoxActionsMenu onAction={() => {}} onAttach={() => {}} onPasteImage={() => {}} actions={[{ kind: "skills", text: "/skills " }]} />
              <ThreadEnvironmentSummary {...(after ? { projectName: "PM tools" } : {})} environmentLabel="Cloud" environmentIcon="Cloud" />
              <span className="ml-auto"><BoundaryPill threadId={after ? "thr_after" : "thr_one"} /></span>
            </div>
          </div>
        </AddFolderProvider>
      </main>
    </div>
  );
}
export const PlusMenu = () => <Stage what="menu" />;
export const Chooser = () => <Stage what="dialog" />;
export const After = () => <Stage what="" after />;
export const NarrowPane = () => <Stage what="" narrow />;
