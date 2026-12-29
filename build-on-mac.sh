#!/bin/bash
# Zendo — build and install Zendo.app on either of Paul's Macs (Apple Silicon).
#
# Usage:
#   bash ~/Downloads/install-zendo-$BUILD_ID.sh   (BUILD_ID below)
#
# One command, nothing left behind (Paul, 2026-12-17: "whenever you make a
# new version just overwrite the old one. I hate having garbage everywhere.").
# The script builds the app directory directly — no DMG, no zip, no drag
# step — quits Zendo and War Room and refuses to continue if either is still
# running, replaces /Applications/Zendo.app, deletes any War Room.app, and
# verifies the bundle that's actually in /Applications. Only after that
# verification passes does it clean up its own build tree, tarball, and
# script, plus older zendo-build-*/war-room-build* leftovers in ~ and
# ~/Downloads. It never deletes or moves either of Paul's folders:
# ~/.gui-cloudroom holds the real data — threads, settings, and the
# cloudroom-preview/cloudroom-sync helpers below — while
# ~/Library/Application Support/War Room is only Electron's userData
# (window state, localStorage, cookies), kept on the old name on purpose.
# Those two get confused easily; on 2026-12-18 the helper path handed to
# Paul in chat used the userData one and simply didn't exist.
#
# Every delivery still gets a unique BUILD_ID, tarball name, and fresh
# destination, so an old tree or package can never be built by mistake.
# Update BUILD_ID (and the sentinels/markers) in the same commit as each
# build.
set -euo pipefail
# Paul's shell may be sitting in a build tree an earlier cleanup deleted,
# which makes getcwd (and anything trusting $PWD) fail. Start from home.
cd "$HOME" 2>/dev/null || cd /

# Build 72 is the stability build Paul approved on 2026-12-20, after
# build 70 broke starting a new chat and he froze features. It carries
# build 71 whole -- he never installed that one -- and then it removes
# rather than adds. Teleport is gone in both directions, with its
# blocking web, and an old in-progress row in his database can't block
# a thread because nothing reads it now. Local threads are out of the
# pickers: new threads run on the server, a remembered Local pick
# can't resurrect one, and a local thread that already exists still
# opens. Zendo's own git feature is gone too, footer chip included,
# and the Core's workspace report doesn't run git at all any more,
# which closes the deleted-check-copy class for good; a bot can still
# clone a repository and use git itself, and linked sync still refuses
# to carry .git. The App sidecar stops as a trial on warroom, so the
# App entry hides while it's off and an existing app thread opens as an
# ordinary thread with its record untouched.
#
# The smoke suite grew with the removals: routes gone from the real
# app, pickers offering only the server, .git not travelling, and a
# final phase that stops the suite's own sidecar and opens the app
# thread it just built from a fresh Mac. The tiny App build stays in
# the suite, because production trial-off must not mean untested.
# Build 73 is build 72 plus one line: 72 passed the whole suite and
# then stopped on Paul's MacBook at @cloudroom/app:typecheck, on an
# unused import the picker test had kept after the removals. The
# suite drove a running app and never ran this script's own build,
# so it runs step 4/8 verbatim now, before the live cases, and the
# proof requires it. Nothing else changed.
# Build 74 answers one bad evening, 2026-12-20. Paul picked
# /Volumes/Storage for gmtek's storage and Zendo linked a network
# share as a Mac folder, the thread that landed in the empty project
# couldn't change its folder, and a brand-new thread's boundary pill
# never appeared at all. All three are fixed where he met them. The
# pill keeps asking until the thread has a session instead of caching
# the provisioning null, and its spot never sits empty. A thread with
# a folder can change it from the footer chip or the + menu, through
# the same dialog and routes an add uses: no project files copy, the
# link stays with the old project, the boundary follows, and nothing
# asks the stopped App sidecar anything. Every Mac-folder picker now
# asks what a /Volumes path really is before anything gets created,
# and a share the server already holds as a grant comes back into that
# same dialog as the server grant -- matched by identity or by the
# folders at the top of both roots, never by name. A USB drive is
# still a legitimate Mac folder, so the guard warns and lets him past.
# The Core grew a read-only GET /v1/grants/mounts for the matching; an
# older Core simply can't offer a server copy, and the guard says so.
# The smoke suite grew a case per failure, the three-stop folder tour
# and a folder change with the sidecar down included, and its proof
# now requires every case the suite runs.
# Build 75 is the share Paul actually wanted to pick from, 2026-12-21.
# Warroom's own Zendo share is /code itself, but build 74's guard met a
# pick from it with the unknown-share warning and a "Link it anyway"
# button -- a sync of the server to itself, through his Mac -- and
# Samba vetoed grants, so the customer folders weren't even in the
# share to pick. Now the share proves itself by the folders at the top
# of both sides (the name only picks the candidate, Zendo-1 and the
# data share included, another box's Zendo still warns), and a proved
# pick needs no dialog: a grant folder becomes a small project that
# remembers the grant, so every thread in it starts with that folder
# in its boundary on either Mac, and a project folder simply selects
# the project the Core's registry says owns it. /code itself, a whole
# device of grants, Zendo's own folders and hand-made folders get a
# plain refusal with nothing to click through. Everest's adopted
# /Volumes/Work record can't first-sync a customer tree on its own any
# more, and its dead checkout row can be removed once the project
# lives on the server only. No Core change: a plain start already
# accepted a boundary, so warroom doesn't restart for this build.
# Build 76 removes App, at Paul's word on 2026-12-21: "I like that we
# removed the app function... let's remove that for the next build and
# let's clean everything up." The trial stop becomes a deletion. The
# checkbox and pills, the bar and card, Full gates and Tester, the
# Mac-local engine, the sidecar on the server and the Core's proxy and
# capability all go together, because half a feature is what kept
# breaking ordinary work. One visible fix falls out of it: project
# delete used to refuse outright while the sidecar was stopped, so
# Paul couldn't delete a server project at all, and now the Core's
# own cascade finds everything App left in a project. Threads App
# built are ordinary threads, its placed agents stay as ordinary
# children under their Lead, and room-cli app-brief tells an old
# thread's agent plainly that there's no brief to keep. This build
# does change the Core, so warroom gets a new binary and a restart;
# removing the live sidecar unit, its bind mount, token and state is
# the server side of the same job, not this script's. The smoke
# suite proves the absence live -- no capability key, the old routes
# answering 404, a project deleting without any App service -- and
# seeds App's old file shapes by hand in a regression, because
# nothing can make an App thread any more.
# Build 77 gives Paul the update button he asked for on 2026-12-21:
# "definitely need an update button or something", "and antigravity".
# The model picker's popover footer always shows "Refresh model
# lists"; clicking it makes the Core re-probe every harness
# (POST /v1/catalog/refresh, forwarded by the app server's
# /api/v1/cloudroom/warroom/catalog-refresh) and the button area is
# replaced, popover still open, by one report line per harness:
# model count and time, Claude's waiting update when there is one,
# Pi honest that its refreshed catalogue is the whole OpenRouter
# list while the picker still shows only his ticked models, and
# Antigravity two-part — CLI checked now, sign-in list from the
# saved file's date, refreshed only by signing in again. The refresh
# path bypasses the cloud server's two catalogue caches (the
# 60-second catalogue cache and the 30-second saved-response
# reuse), a failed harness keeps its old list, and the picker is
# never blanked.
# Build 78 wires the plugin forms in, at Paul's word on 2026-12-21
# after he hit "The plugin form is unavailable. Cancel to continue."
# twice in one evening — both times an agent asking for his
# OpenRouter key. Three renderers were dead, three different ways.
# The secrets form's slot could be missing from the composer's
# snapshot (the hub's plugins-changed spam drives reconcile bursts
# that drop registrations), and the composer treated "not here
# right now" as permanently unavailable: now a missing slot boots
# the frontend runtime and re-reconciles behind a loading card, and
# "unavailable" is only said once the frontends have settled.
# Ask-user-question shipped disabled by default upstream; Zendo's
# registry now enables it always, like secrets. And the computer
# pick — which computer runs a Mac command when two could — had
# its card in the retired Connect plugin, so every pick dead-ended
# the same way and Cancel told the agent Paul had declined (six
# picks died that evening, including the REA-Granola Mac writes).
# The card now ships in the GUI itself, registered at boot under
# the same ids. No Core change in this build: the Mac installer is
# the whole delivery, and warroom's Core is not restarted.
# Install rules didn't move: collision-proof 76-20261221 names,
# /Applications/Zendo.app overwritten, the bundle gated before and
# after with rollback, leftovers cleaned only after verification, and
# ~/Library/Application Support/War Room never touched.
# Build 79 is the widen Paul asked for on 2026-12-22, after a thread
# in Zendo-landing-page built his Sumi page inside that project and
# couldn't move it into the Sumi-landing-page project he'd just
# created: "Permission denied", and the agent guessed its limits had
# been frozen when the session started and prescribed a new thread.
# They weren't frozen. The boundary machinery already stored a widen
# on the thread's record, restarted the agent under the new ruleset
# before its next turn, and kept an agent from granting itself
# anything (the route is the desktop's signed click or nothing).
# What was missing was the project itself, named as a project, in
# the pill: the browser offered NAS grants and a raw /code listing,
# where the sibling project sits between the grants tree and the
# sync sidecars under its folder name. Now the Core's boundary
# report names the registered project folders (its own registry:
# direct children of /code, no chats, no grant trees, not the
# thread's own), and the pill opens its browser on that list — one
# click adds one, through the same human-click route as always.
# The smoke suite re-lives the evening as a live case: an agent
# refused in a sibling project, the report naming that project, one
# widen through the app's route, the agent writing there on its
# next turn, and the grant still on the record after the restart.
# This build DOES change the Core (the report's projects list), so
# warroom gets a new binary and a restart in Paul's window; the Mac
# installer alone would leave the pill's list empty against the
# old Core, which the pill reads as no projects, never as an error.
# Build 80 gives Paul the skills cheat sheet on the main page: the
# Skills button opens the live, read-only list from the Core. The
# picker now keeps harness logos in brand colour even when unselected.
# Build 81 fixes the Oracle results dialog: its content is bounded to
# the window, the header (clamped question preview) and footer stay
# pinned, the full question and the ballots scroll in between, and the
# close X and Done are always reachable.
# Build 82 stops the idle CPU burn: the marketplace refresh looped
# every second because the snapshot-only curated row never got a
# refresh timestamp. Build 84 stamps it, treats a missing timestamp
# as a full interval away, and skips unchanged re-seeds and their
# plugins-changed broadcasts.
BUILD_ID="84-20261229"
TARBALL="${1:-$HOME/Downloads/zendo-build-$BUILD_ID.tar.gz}"
DEST="$HOME/zendo-build-$BUILD_ID"
# Remember where this script and the tarball actually are, before any cd,
# so cleanup at the end removes the right files.
case "$0" in /*) SCRIPT_PATH="$0" ;; *) SCRIPT_PATH="$PWD/$0" ;; esac
case "$TARBALL" in /*) ;; *) TARBALL="$PWD/$TARBALL" ;; esac
# Newest previous tree that has runtime caches (never built, caches only).
OLD_RUNTIMES=""
# NOT Trash: macOS won't let Terminal read ~/.Trash without Full Disk
# Access (2026-12-17: "cp: .../.Trash/.../python.tar.gz: Operation not
# permitted" killed the install). Paul shouldn't have to grant that to
# install his own app, and the G5 mirror below makes it unnecessary.
for d in "$HOME"/zendo-build-* "$HOME/war-room-build" "$HOME"/war-room-build-*-tree; do
  [ "$d" = "$DEST" ] && continue
  if [ -d "$d/gui/apps/desktop/.bundled-runtimes" ]; then
    if [ -z "$OLD_RUNTIMES" ] || [ "$d/gui/apps/desktop/.bundled-runtimes" -nt "$OLD_RUNTIMES" ]; then
      OLD_RUNTIMES="$d/gui/apps/desktop/.bundled-runtimes"
    fi
  fi
done

step() { printf '\n=== %s ===\n' "$1"; }
die() { printf '\nSTOP: %s\n' "$1" >&2; exit 1; }

# ---------------------------------------------------------------- unpack
step "1/8  Source"
sentinel_ok() {
  # The build number has one home (zendo-build.txt, build 58), and this
  # script's BUILD_ID has to agree with it — otherwise the tarball, the
  # corner of the app, and the line printed at the end could each name a
  # different build. A build 57 tree has no such file, so it can't pass
  # here under a later build's name.
  [ "$(cat "$DEST/gui/apps/desktop/zendo-build.txt" 2>/dev/null)" = "${BUILD_ID%%-*}" ] &&
  [ -f "$DEST/gui/apps/app/src/views/thread-detail/ThreadDetailView.tsx" ] &&
  grep -q -F 'Paul reacted' "$DEST/gui/apps/app/src/views/thread-detail/ThreadDetailView.tsx" &&
  grep -q -F 'typeface for Zendo' "$DEST/gui/apps/app/src/views/SettingsView.tsx" &&
  grep -q -F 'applicationName: "Zendo"' "$DEST/gui/apps/desktop/scripts/desktop-release-channel.mjs" &&
  [ -f "$DEST/gui/apps/server/src/services/cloudroom/core-sync.ts" ] &&
  grep -q -F 'thread_sync' "$DEST/core/src/lib.rs" &&
  grep -q -F 'Cream canvas, sand sidebar' "$DEST/gui/packages/domain/src/app-theme.ts" &&
  grep -q -F 'Opening Zendo' "$DEST/gui/apps/app/index.html" &&
  [ -f "$DEST/gui/apps/app/src/lib/humanizer.ts" ] &&
  grep -q -F 'Humanize that draft' "$DEST/gui/apps/app/src/lib/humanizer.ts" &&
  grep -q -F 'Humanize this message' "$DEST/gui/apps/app/src/components/thread/timeline/MessageActionBar.tsx" &&
  grep -q -F 'onHumanizeMessage: handleHumanizeMessage' "$DEST/gui/apps/app/src/views/thread-detail/ThreadDetailView.tsx" &&
  grep -q -F '#c9a876' "$DEST/gui/apps/desktop/src/local-view.ts" &&
  grep -q -F '<title>Zendo</title>' "$DEST/gui/apps/desktop/src/local-view.ts" &&
  grep -q -F 'window-clamp: rescued off-screen window' "$DEST/gui/apps/desktop/src/window-state.ts" &&
  grep -q -F 'displayWorkAreasFromDisplays' "$DEST/gui/apps/desktop/src/window-state.ts" &&
  ! grep -q -F '#bfff00' "$DEST/gui/apps/desktop/src/local-view.ts" &&
  [ -f "$DEST/core/src/session/purge.rs" ] &&
  grep -q -F 'purge-sessions' "$DEST/core/src/main.rs" &&
  [ -f "$DEST/gui/apps/server/src/services/cloudroom/core-purge-sync.ts" ] &&
  grep -q -F 'will be deleted permanently from the server and every Mac' "$DEST/gui/apps/app/src/components/dialogs/ThreadDeleteDialog.tsx" &&
  grep -q -F 'That thread was deleted on another Mac' "$DEST/gui/apps/app/src/hooks/cache-owners/resource-route-owner.ts" &&
  grep -q -F 'needs sign-in. Connect it in Settings' "$DEST/gui/apps/app/src/lib/mutation-errors.ts" &&
  grep -q -F 'Pick another model.' "$DEST/gui/packages/thread-view/src/messages.ts" &&
  grep -q -F 'stopAndSend' "$DEST/gui/apps/app/src/components/promptbox/usePromptVoice.ts" &&
  [ -f "$DEST/gui/apps/app/src/lib/request-policy.ts" ] &&
  [ -f "$DEST/gui/apps/server/src/services/cloudroom/stream-retry.ts" ] &&
  grep -q -F 'deleted_thread_ledger' "$DEST/gui/packages/db/src/schema.ts" &&
  grep -q -F 'alreadyDeleted' "$DEST/gui/apps/server/src/routes/threads/base.ts" &&
  grep -q -F '/v1/warroom/openrouter-models' "$DEST/core/src/warroom.rs" &&
  grep -q -F "The catalogue didn't load" "$DEST/gui/apps/app/src/lib/openrouter-models.ts" &&
  grep -q -F 'PLUGIN_RECONCILE_MIN_INTERVAL_MS' "$DEST/gui/apps/app/src/lib/plugin-frontend.ts" &&
  [ -f "$DEST/gui/apps/desktop/src/desktop-renderer-recovery.ts" ] &&
  grep -q -F 'This window crashed repeatedly' "$DEST/gui/apps/desktop/src/local-view.ts" &&
  grep -q -F 'DISCRETE_PLUGIN_SIGNALS_PER_WINDOW' "$DEST/gui/apps/server/src/ws/hub.ts" &&
  grep -q -F 'LOADING_ERROR_CEILING_MS' "$DEST/gui/apps/app/src/hooks/queries/connection-aware-query-state.ts" &&
  grep -q -F 'INTERACTIVE_LANE_SLOTS' "$DEST/gui/apps/app/src/lib/request-policy.ts" &&
  grep -q -F 'deletedThreadAt(this.db, canonical)' "$DEST/gui/apps/server/src/services/cloudroom/core-sync.ts" &&
  grep -q -F 'catalog_has_models' "$DEST/core/src/warroom.rs" &&
  grep -q -F 'Refresh model lists' "$DEST/gui/apps/app/src/components/pickers/CatalogRefreshFooter.tsx" &&
  grep -q -F 'catalog-refresh' "$DEST/gui/apps/app/src/lib/catalog-refresh.ts" &&
  grep -q -F 'catalogRefresh' "$DEST/gui/apps/app/src/cloud/cloud-server.ts" &&
  grep -q -F 'the catalogue came back empty' "$DEST/gui/apps/app/src/lib/openrouter-models.ts" &&
  grep -q -F 'Zendo will reload the page you were on in about' "$DEST/gui/apps/desktop/src/local-view.ts" &&
  ! grep -q -F 'font-size: 17px;' "$DEST/gui/apps/app/src/lib/themes/oxblood.ts" &&
  [ -f "$DEST/core/src/boundary.rs" ] &&
  grep -q -F 'edit_boundary' "$DEST/core/src/lib.rs" &&
  grep -q -F 'thread_modes' "$DEST/core/src/lib.rs" &&
  grep -q -F '"identity", "reasoning", "boundary", "modes"' "$DEST/core/src/session/state.rs" &&
  [ -f "$DEST/gui/apps/app/src/components/promptbox/BoundaryPill.tsx" ] &&
  grep -q -F 'NAS grants are read-only' "$DEST/gui/apps/app/src/components/promptbox/BoundaryPill.tsx" &&
  [ -f "$DEST/gui/packages/db/drizzle/0148_thread_modes.sql" ] &&
  [ -f "$DEST/gui/apps/server/src/services/threads/thread-modes.ts" ] &&
  ! grep -q -F 'Be very concise.' "$DEST/gui/packages/templates/src/templates/standard-agent-append-instructions.md" &&
  grep -q -F -- '--canvas: #1d1b16;' "$DEST/gui/apps/app/src/lib/themes/gothic-noir.ts" &&
  grep -q -F -- '--user-bubble: #242425;' "$DEST/gui/apps/app/src/lib/themes/gothic-noir.ts" &&
  grep -q -F -- '--ink: #f7efda;' "$DEST/gui/apps/app/src/lib/themes/gothic-noir.ts" &&
  grep -q -F -- '--sidebar: #1b1b1b;' "$DEST/gui/apps/app/src/lib/themes/gothic-noir.ts" &&
  grep -q -F 'OPENCODE_ICON_TINT' "$DEST/gui/apps/app/src/components/plugin/ProviderIcon.tsx" &&
  [ -f "$DEST/core/src/runtime/browser_tool.rs" ] &&
  grep -q -F 'browser_tabs' "$DEST/core/src/runtime/pi-context.ts" &&
  grep -q -F 'mergeMissingTurns' "$DEST/gui/apps/server/src/services/cloudroom/cursor-resync.ts" &&
  grep -q -F 'cursor_exceeds_history' "$DEST/core/src/api/mod.rs" &&
  ! grep -q -F '!isProjectless && !isForkDraft && projectId' "$DEST/gui/apps/app/src/views/RootComposeView.tsx" &&
  [ -f "$DEST/gui/apps/server/src/services/linked-folder/engine.ts" ] &&
  grep -q -F 'Zendo never deletes a file from Paul' "$DEST/gui/apps/server/src/services/linked-folder/engine.ts" &&
  grep -q -F 'registerLinkedFolderRoutes(publicApi, deps)' "$DEST/gui/apps/server/src/server.ts" &&
  grep -q -F 'runs on the server, files come back to' "$DEST/gui/apps/app/src/lib/linked-folder.ts" &&
  [ -f "$DEST/gui/apps/server/src/services/linked-folder/engine.test.ts" ] &&
  grep -q -F 'MASS_REMOVAL_FILES' "$DEST/gui/apps/server/src/services/linked-folder/engine.ts" &&
  grep -q -F 'os.walk(root, onerror=walk_error)' "$DEST/gui/apps/server/src/services/linked-folder/remote.ts" &&
  grep -q -F 'They were meant to go' "$DEST/gui/apps/app/src/components/thread/LinkedFolderNotice.tsx" &&
  grep -q -F '"POST /linked-folder/sync": "cloud"' "$DEST/gui/apps/server/src/services/cloudroom/routes.ts" &&
  grep -q -F "The sync didn't finish:" "$DEST/gui/apps/app/src/components/thread/LinkedFolderNotice.tsx" &&
  [ -f "$DEST/gui/apps/server/test/app/linked-folder-routes.test.ts" ] &&
  grep -q -F 'Usage data stays here' "$DEST/gui/apps/app/src/views/SettingsView.tsx" &&
  [ -f "$DEST/gui/apps/server/test/services/no-upstream-phone-home.test.ts" ] &&
  ! grep -q -F '/api/desktop/events' "$DEST/gui/apps/server/src/services/system/telemetry.ts" &&
  [ ! -d "$DEST/gui/plugins/provider-uncensored" ] &&
  [ ! -f "$DEST/gui/apps/app/src/components/pickers/UncensoredGateDialog.tsx" ] &&
  grep -q -F 'ships no upstream paid provider' "$DEST/gui/apps/server/test/services/no-upstream-phone-home.test.ts" &&
  grep -q -F '"provider-uncensored"' "$DEST/gui/apps/server/src/services/plugins/builtin-registry.ts" &&
  grep -q -F 'export function LinkedFolderPill' "$DEST/gui/apps/app/src/components/thread/LinkedFolderNotice.tsx" &&
  grep -q -F 'Project folder sync:' "$DEST/gui/apps/app/src/components/thread/LinkedFolderNotice.tsx" &&
  [ -f "$DEST/core/src/session/project_delete.rs" ] &&
  [ -f "$DEST/core/src/workspace/delete.rs" ] &&
  grep -q -F 'session.busy()' "$DEST/core/src/session/project_delete.rs" &&
  grep -q -F '/projects/:id/delete-preview' "$DEST/gui/apps/server/src/routes/projects.ts" &&
  [ -f "$DEST/gui/apps/server/src/services/cloudroom/project-delete.ts" ] &&
  [ -f "$DEST/gui/apps/server/test/helpers/upstream-hosts.ts" ] &&
  grep -q -F 'fails on a minute timer that pings upstream, however it is spelled' "$DEST/gui/apps/server/test/services/no-upstream-phone-home.test.ts" &&
  [ -f "$DEST/core/src/workspace/folder.rs" ] &&
  grep -q -F 'chat_folders' "$DEST/core/src/lib.rs" &&
  grep -q -F 'Give this thread a folder' "$DEST/gui/apps/app/src/components/thread/add-folder.tsx" &&
  grep -q -F 'All of /code' "$DEST/gui/apps/app/src/components/promptbox/BoundaryPill.tsx" &&
  [ -f "$DEST/gui/packages/db/drizzle/0149_deleted_project_ledger.sql" ] &&
  grep -q -F 'isProjectSyncWorkspace' "$DEST/gui/apps/server/src/services/linked-folder/service.ts" &&
  grep -q -F 'CLOUD_THREAD_MUTATIONS' "$DEST/gui/apps/server/src/services/cloudroom/routes.ts" &&
  grep -q -F '"POST /add-folder": "cloud"' "$DEST/gui/apps/server/src/services/cloudroom/routes.ts" &&
  [ -f "$DEST/gui/apps/server/test/app/add-folder-routes.test.ts" ] &&
  grep -q -F 'belongs to uid' "$DEST/core/src/workspace/mod.rs" &&
  grep -q -F '/code/.chats' "$DEST/server-config/systemd/cloudroom.service" &&
  [ -f "$DEST/smoke/verify_proof.py" ] &&
  grep -q -F 'SMOKE GATE REFUSED' "$DEST/smoke/verify_proof.py" &&
  grep -q -F 'a_gone_folder_still_reports_its_identity' "$DEST/core/src/workspace/mod.rs" &&
  [ ! -f "$DEST/gui/apps/server/src/services/cloudroom/teleport.ts" ] &&
  [ ! -f "$DEST/gui/apps/app/src/components/thread/TeleportNotice.tsx" ] &&
  [ ! -f "$DEST/gui/apps/server/src/services/cloudroom/repo-suggestions.ts" ] &&
  grep -q -F 'teleport_removed' "$DEST/gui/apps/server/src/routes/threads/actions.ts" &&
  grep -q -F 'Teleport was removed in build 72' "$DEST/gui/apps/cli/src/commands/cloudroom.ts" &&
  grep -q -F 'local threads are out of the pickers' "$DEST/gui/apps/app/src/hooks/useStartingMachine.ts" &&
  grep -q -F 'Build 72 removed Zendo' "$DEST/core/src/workspace/mod.rs" &&
  [ -f "$DEST/gui/apps/server/test/app/build72-removals.test.ts" ] &&
  ! grep -q -F 'repo-suggestions' "$DEST/gui/apps/server/src/services/cloudroom/routes.ts" &&
  [ -f "$DEST/gui/apps/app/src/components/promptbox/BoundaryPill.render.test.tsx" ] &&
  grep -q -F "Couldn't read boundary" "$DEST/gui/apps/app/src/components/promptbox/BoundaryPill.tsx" &&
  grep -q -F 'fresh-thread-boundary-answers' "$DEST/gui/apps/server/test/smoke/live-smoke.test.ts" &&
  grep -q -F "Change this thread's folder" "$DEST/gui/apps/app/src/components/thread/add-folder.tsx" &&
  grep -q -F 'folder_changed' "$DEST/gui/apps/server/src/services/threads/add-folder.ts" &&
  [ -f "$DEST/gui/apps/app/src/components/dialogs/MountedDriveGuard.tsx" ] &&
  [ -f "$DEST/gui/apps/server/src/services/linked-folder/mounted-drive.ts" ] &&
  grep -q -F '/v1/grants/mounts' "$DEST/core/src/warroom.rs" &&
  grep -q -F 'mounted-drive\/allow' "$DEST/gui/packages/config/src/human-click.ts" &&
  grep -q -F 'Taking the server grant adds' "$DEST/gui/apps/app/src/components/thread/add-folder.tsx" &&
  grep -q -F 'add-folder-grant' "$DEST/smoke/verify_proof.py" &&
  [ -f "$DEST/gui/packages/db/drizzle/0150_project_grant_folder.sql" ] &&
  grep -q -F 'recognizeServerShare' "$DEST/gui/apps/server/src/services/linked-folder/mounted-drive.ts" &&
  grep -q -F 'adoptedVolumesBlock' "$DEST/gui/apps/server/src/services/linked-folder/service.ts" &&
  grep -q -F "That's already on the Zendo server" "$DEST/gui/apps/app/src/components/dialogs/MountedDriveGuard.tsx" &&
  grep -q -F 'mounted-drive\/server-project' "$DEST/gui/packages/config/src/human-click.ts" &&
  grep -q -F 'grant_folder' "$DEST/gui/apps/server/src/services/cloudroom/core-meta.ts" &&
  [ -f "$DEST/gui/apps/server/test/app/server-share-routes.test.ts" ] &&
  grep -q -F 'zendo-share-grant-second-mac' "$DEST/smoke/verify_proof.py" &&
  [ ! -d "$DEST/sidecar" ] &&
  [ ! -f "$DEST/core/src/app_threads.rs" ] &&
  [ ! -f "$DEST/gui/apps/server/src/routes/app-thread.ts" ] &&
  [ ! -d "$DEST/gui/apps/server/src/services/app-thread" ] &&
  [ ! -f "$DEST/gui/apps/app/src/components/thread/app-thread-in-chat.tsx" ] &&
  [ ! -f "$DEST/gui/apps/app/src/components/settings/AppThreadsSetting.tsx" ] &&
  [ ! -f "$DEST/gui/packages/domain/src/app-agent.ts" ] &&
  ! grep -q -F 'app_threads' "$DEST/core/src/lib.rs" &&
  ! grep -q -F 'app_threads' "$DEST/gui/apps/app/src/hooks/queries/cloudroom-queries.ts" &&
  ! grep -q -F 'app-thread' "$DEST/gui/apps/server/src/services/cloudroom/routes.ts" &&
  ! grep -q -F 'AppComposerControls' "$DEST/gui/apps/app/src/components/promptbox/ExecutionControls.tsx" &&
  ! grep -q -F 'warroom-app-threads' "$DEST/server-config/etc/fstab" &&
  grep -q -F 'App was removed in build 76' "$DEST/core/src/main.rs" &&
  [ -f "$DEST/gui/apps/server/src/services/cloudroom/legacy-app-gates.ts" ] &&
  [ -f "$DEST/gui/apps/server/test/app/build76-removals.test.ts" ] &&
  grep -q -F 'project-delete-without-app' "$DEST/smoke/verify_proof.py" &&
  grep -q -F 'app-is-gone-live' "$DEST/gui/apps/server/test/smoke/live-smoke.test.ts" &&
  grep -q -F 'Loading the plugin form' "$DEST/gui/apps/app/src/components/plugin/PluginPendingInteractionComposer.tsx" &&
  [ -f "$DEST/gui/apps/app/src/components/plugin/ComputerPickCard.tsx" ] &&
  grep -q -F 'ensureComputerPickSlot' "$DEST/gui/apps/app/src/lib/computer-pick-registration.ts" &&
  grep -q -F 'computer-pick-renders-and-answers' "$DEST/smoke/run.py" &&
  grep -q -F 'pub fn projects' "$DEST/core/src/workspace/mod.rs" &&
  grep -q -F '"projects": projects' "$DEST/core/src/session/mod.rs" &&
  grep -q -F 'Projects on this server' "$DEST/gui/apps/app/src/components/promptbox/BoundaryPill.tsx" &&
  grep -q -F 'mid-thread-widen' "$DEST/smoke/verify_proof.py" &&
  grep -q -F 'mid-thread-widen' "$DEST/gui/apps/server/test/smoke/live-smoke.test.ts" &&
  grep -q -F '/v1/skills' "$DEST/core/src/api/mod.rs" &&
  grep -q -F '<SkillsHeaderButton' "$DEST/gui/apps/app/src/components/layout/AppPageHeader.tsx" &&
  grep -q -F 'getProviderIconTintStyle(provider)' "$DEST/gui/apps/app/src/components/pickers/ModelPickerHarnessStrip.tsx" &&
  grep -q -F 'oracle-panel-scrolls-and-closes' "$DEST/smoke/run.py" &&
  grep -q -F 'max-h-[calc(100dvh-2rem)]' "$DEST/gui/apps/app/src/components/thread/ThreadOracleButton.tsx"
}
if sentinel_ok; then
  echo "Reusing verified Zendo build-$BUILD_ID source at $DEST"
else
  [ -f "$TARBALL" ] || die "Tarball not found at $TARBALL"
  if [ -e "$DEST" ]; then
    mv "$DEST" "$DEST.incomplete-$$"
    echo "Moved an incomplete destination aside; unpacking fresh."
  fi
  mkdir -p "$DEST"
  tar -xzf "$TARBALL" -C "$DEST" --strip-components 1
  sentinel_ok || die "Source sentinel FAILED: $DEST does not contain Zendo build $BUILD_ID. Do NOT build it."
  echo "Unpacked and verified Zendo build-$BUILD_ID source at $DEST"
fi

# The smoke gate (build 71, Paul's call after 70 tested clean and
# broke starting a chat): this installer only builds a tree the
# suite passed exactly as it stands. The suite drives the real GUI
# server against a production-shaped Core on warroom -- new chats on
# every harness, Add a folder all three ways, App's absence and a
# project delete without it, sync, a second Mac, a delete that stays
# deleted -- and its
# proof carries the tree's digest. A missing proof, another build's
# proof, or one file changed after the run all stop here, before the
# long build, with the reason named. There's no flag around it.
SMOKE_PYTHON="$(command -v python3 2>/dev/null || true)"
[ -n "$SMOKE_PYTHON" ] || SMOKE_PYTHON=/usr/bin/python3
"$SMOKE_PYTHON" "$DEST/smoke/verify_proof.py" "$DEST" || die "The smoke gate refused this source (the line above says why). Nothing has been built or changed, and the Zendo already installed is untouched."

# Reuse only caches the packaging step re-verifies: pinned archives are
# SHA-256 checked, Pi must match its pinned version, and Whisper's model is
# SHA-256 checked. Deliberately do not copy cloudroom-core, python/, or git/;
# the core is compiled fresh and Python/Git are extracted fresh every run.
RUNTIMES="$DEST/gui/apps/desktop/.bundled-runtimes"
# Copy missing items even if .bundled-runtimes already exists: a failed
# download run leaves the directory behind, empty, and the old test
# (! -d) then skipped recovery forever on every re-run.
if [ -n "$OLD_RUNTIMES" ] && [ -d "$OLD_RUNTIMES" ]; then
  mkdir -p "$RUNTIMES"
  recovered=0
  for item in python.tar.gz python-full.tar.zst git.tar.gz git-source.tar.gz \
              git-build-source.tar.gz cacert.pem pi-1.8.0.tgz \
              whisper-1.9.6.tar.gz ggml-large-v3-turbo-q5_0.bin pi whisper; do
    if [ ! -e "$RUNTIMES/$item" ] && [ -e "$OLD_RUNTIMES/$item" ]; then
      # Cache recovery is an optimization, never a gate. An unreadable or
      # partial cache falls through to the checksummed download below.
      if cp -R "$OLD_RUNTIMES/$item" "$RUNTIMES/$item" 2>/dev/null; then
        recovered=$((recovered + 1))
      else
        rm -rf "$RUNTIMES/$item"
        echo "Couldn't read cached $item — no problem, it will be downloaded instead."
      fi
    fi
  done
  echo "Recovered $recovered bundled-runtime cache item(s) from the old tree (core still builds fresh)."
fi
cd "$DEST/gui"

# ------------------------------------------------------- prerequisites
step "2/8  Prerequisites"
# Installing replaces /Applications/Zendo.app at the end. Find out now,
# before the long build, if this account can't write there.
[ -w /Applications ] || die "/Applications is not writable by $(id -un), so this script can't install Zendo there. Log in as an admin user (or fix /Applications permissions), then re-run. Nothing has been changed."
[ "$(uname -m)" = "arm64" ] || die "This build needs an Apple Silicon Mac (uname -m says $(uname -m))."
xcode-select -p >/dev/null 2>&1 || die "Xcode Command Line Tools missing — run: xcode-select --install, then re-run this script."

command -v node >/dev/null || die "Node.js missing — install Node 22 LTS from nodejs.org, then re-run."
NODE_OK=$(node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=19)?0:1)' && echo yes || echo no)
[ "$NODE_OK" = "yes" ] || die "Node $(node --version) is too old — need >= 22.19 (repo pins 22.23.4 in gui/.nvmrc)."
echo "Node $(node --version) OK"

if command -v bun >/dev/null; then
  echo "Bun $(bun --version) OK"
else
  die "Bun missing — run: brew install oven-sh/bun/bun, then re-run. (The desktop typecheck needs it.)"
fi

# rustup installs cargo into ~/.cargo/bin and only edits shell profiles,
# so a terminal opened before the install won't see it. Pick it up here.
if ! command -v cargo >/dev/null && [ -f "$HOME/.cargo/env" ]; then
  . "$HOME/.cargo/env"
fi
command -v cargo >/dev/null || die "Rust/cargo missing — run: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh, then re-run. (Packaging compiles the core binary.)"
echo "cargo $(cargo --version | awk '{print $2}') OK"

command -v cmake >/dev/null || die "cmake missing — run: brew install cmake, then re-run. (Needed to build the bundled Whisper voice engine.)"
echo "cmake $(cmake --version | head -1 | awk '{print $NF}') OK"

# Homebrew often provides python3.12 without a plain python3 beside it,
# while /usr/bin/python3 is too old. Find a suitable interpreter ourselves
# and shim it inside this script; Paul should not need a PATH workaround.
PYTHON_BIN=""
for candidate in "$(command -v python3 2>/dev/null || true)" \
                 /opt/homebrew/bin/python3.13 /opt/homebrew/bin/python3.12 \
                 /opt/homebrew/bin/python3.11 /usr/local/bin/python3.13 \
                 /usr/local/bin/python3.12 /usr/local/bin/python3.11; do
  if [ -n "$candidate" ] && [ -x "$candidate" ] && \
     "$candidate" -c 'import sys; exit(0 if sys.version_info >= (3, 11) else 1)' 2>/dev/null; then
    PYTHON_BIN="$candidate"
    break
  fi
done
[ -n "$PYTHON_BIN" ] || die "No Python >= 3.11 found on PATH or in Homebrew locations."
PY_SHIM="${TMPDIR:-/tmp}/zendo-build-$BUILD_ID-bin"
mkdir -p "$PY_SHIM"
ln -sf "$PYTHON_BIN" "$PY_SHIM/python3"
export PATH="$PY_SHIM:$PATH"
hash -r 2>/dev/null || true
echo "Python $(python3 --version 2>&1) OK ($PYTHON_BIN)"

if command -v pnpm >/dev/null; then
  PNPM="pnpm"
else
  echo "pnpm not on PATH — using npx pnpm@10.34.9"
  PNPM="npx --yes pnpm@10.34.9"
fi
echo "pnpm: $($PNPM --version)"

# ---------------------------------------------------------- dependencies
step "3/8  Installing dependencies (first run: several minutes)"
$PNPM install --frozen-lockfile

# ---------------------------------------------------------------- build
step "4/8  Building app, server and desktop (clean, typecheck included)"
# Clean first, then build with turbo --force. The v13 build (2026-12-14)
# packaged a stale cached web bundle under a fresh version stamp: turbo
# restored @cloudroom/app's old dist/ from cache instead of rebuilding.
# Deleting the outputs packaging can pick up, plus turbo's cache, and
# forcing the build makes that impossible. node_modules itself stays —
# only its turbo cache goes, so dependency install stays fast.
# The v14 build (same day) proved a second stale path: the packaged
# warroom-usage plugin bundle was the pre-#30 two-provider version even
# in a clean forced build. room-runtime's build copies
# packages/bundled-plugins/dist into server/dist/builtin-plugins, but
# this script never deleted that dist and its filtered turbo run never
# rebuilt @cloudroom/bundled-plugins, so the stale dist was re-copied
# forever. The dist is in the clean list now and the package is in the
# filter list, so its build (which regenerates every plugin's
# .bundled-runtime and the dist from current sources) always runs here,
# before packaging copies anything.
rm -rf \
  apps/app/dist apps/app/bundle-stats.json \
  apps/server/dist \
  apps/desktop/dist apps/desktop/release.noindex \
  packages/bundled-plugins/dist \
  packages/room-runtime/app packages/room-runtime/server \
  packages/room-runtime/host-daemon packages/room-runtime/dist \
  node_modules/.cache/turbo
$PNPM exec turbo run build typecheck \
  --filter=@cloudroom/app --filter=@cloudroom/server --filter=@cloudroom/desktop \
  --filter=@cloudroom/bundled-plugins \
  --concurrency=2 --force

# -------------------------------------------------------------- package

# ------------------------------------------- runtime downloads, resiliently
# 2026-12-17, MacBook: packaging died with "The operation was aborted due
# to timeout" right after the code-signing line. Signing was innocent —
# that line only prints the plan. prepare-runtimes.mjs then fetched six
# archives in parallel with a hard 180-second AbortSignal and no retries,
# and on a stalled connection even the tiny cacert.pem never arrived, so
# .bundled-runtimes stayed empty. Fetch the pinned files here instead,
# one at a time, with curl retries and resume, and verify every checksum
# before packaging sees it; prepare-runtimes skips anything whose checksum
# already matches. Files recovered from an old tree or Trash pass the same
# check and aren't downloaded again.
step "5/8  Runtime downloads (checksummed, resumable)"
mkdir -p "$RUNTIMES"
# The G5 keeps a mirror of these pinned files (zendo-runtime-mirror,
# port 9864), so a Mac build doesn't depend on GitHub/Hugging Face being
# reachable — on 2026-12-17 they weren't, from the MacBook, while the G5
# fetched the whole set in seconds. LAN first, then tailnet, then the
# internet. Every route passes the same pinned checksum, so a stale or
# wrong mirror file is rejected and the next route is tried.
RUNTIME_MIRRORS="http://192.168.2.123:9864 http://100.88.255.90:9864"
fetch_verified() {
  name="$1"; url="$2"; want="$3"
  dest="$RUNTIMES/$name"
  if [ -f "$dest" ] && [ "$(shasum -a 256 "$dest" 2>/dev/null | awk '{print $1}')" = "$want" ]; then
    echo "$name: already here, checksum OK"; return 0
  fi
  rm -f "$dest"
  for mirror in $RUNTIME_MIRRORS; do
    echo "$name: trying the G5 mirror ($mirror)..."
    if curl -fsSL --connect-timeout 5 --max-time 600 --speed-limit 1024 --speed-time 60 \
            -o "$dest.part" "$mirror/$name" 2>/dev/null; then
      if [ "$(shasum -a 256 "$dest.part" | awk '{print $1}')" = "$want" ]; then
        mv "$dest.part" "$dest"; echo "$name: from the G5 mirror, checksum OK"; return 0
      fi
      echo "$name: mirror copy failed its checksum, ignoring it."
    else
      echo "$name: mirror $mirror not reachable, moving on."
    fi
    rm -f "$dest.part"
  done
  attempt=1
  while [ "$attempt" -le 3 ]; do
    echo "$name: downloading (attempt $attempt)..."
    if curl -fL --retry 5 --retry-all-errors --retry-delay 5 --connect-timeout 20 \
            --speed-limit 1024 --speed-time 60 -C - -o "$dest.part" "$url"; then
      if [ "$(shasum -a 256 "$dest.part" | awk '{print $1}')" = "$want" ]; then
        mv "$dest.part" "$dest"; echo "$name: checksum OK"; return 0
      fi
      echo "$name: checksum mismatch, starting that file over." >&2
      rm -f "$dest.part"
    fi
    attempt=$((attempt + 1)); sleep 5
  done
  die "Couldn't download $name from $url after 3 attempts. /Applications hasn't been touched and everything already downloaded stays in $RUNTIMES, so re-running this script resumes where it left off. Check the Mac's network (Wi-Fi, VPN, Tailscale) first."
}
PYREL="https://github.com/astral-sh/python-build-standalone/releases/download/20260510"
fetch_verified cacert.pem "https://curl.se/ca/cacert-2026-10-20.pem" 796f1389bfea13c0ed78f663b765baaff54a508e5483786bd6ece73c5e3e3cbe
fetch_verified python.tar.gz "$PYREL/cpython-3.12.13+20260510-aarch64-apple-darwin-install_only_stripped.tar.gz" 55bc1a5edbc8ac4da0081f4f5731ed2d1ed10c57cb37a820b2a0dbc7cad742e9
fetch_verified python-full.tar.zst "$PYREL/cpython-3.12.13+20260510-aarch64-apple-darwin-pgo+lto-full.tar.zst" 0750a735a09181ce203fb357df7221eab78d8ff4372d5cb6d58a2053765befdb
fetch_verified git.tar.gz "https://github.com/desktop/dugite-native/releases/download/v2.56.1/dugite-native-v2.56.1-238326e-macOS-arm64.tar.gz" a882ec6882416b57d212a22bac845ae27944f96cf73453a864f6a12c17863a79
fetch_verified git-source.tar.gz "https://github.com/git/git/archive/03b41523c576f26ad34085378717a0c1b287470f.tar.gz" 234c011d07f7a7c8420ad3a1b692e71ec5b5a62a4626b07bc8d20a332eb3b1a8
fetch_verified git-build-source.tar.gz "https://github.com/desktop/dugite-native/archive/refs/tags/v2.56.1.tar.gz" 5d02183296b2e3b711c71d23f495739359245ead00c36f810620dba653f5c936
fetch_verified whisper-1.9.6.tar.gz "https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v1.9.6.tar.gz" 7ab15dc88022d2425ad94dcffd8abbf1b6d7018089b4e48d6b40780738e0b445
fetch_verified ggml-large-v3-turbo-q5_0.bin "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin" 394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2
# Pi's tarball is pinned by SHA-512 (base64), and prepare-runtimes doesn't
# re-verify one that's already present, so verify it here before trusting it.
PI_TGZ="$RUNTIMES/pi-1.8.0.tgz"
pi_ok() { [ -f "$PI_TGZ" ] && [ "$(openssl dgst -sha512 -binary "$PI_TGZ" | base64)" = "0ZsEDc+/Gl/ag6TNpPGecIWfC0DGsaVJonAT/8erGfBbSBwd8y/MQHZ+27uKT6SdWRsNjORQgcOz+dBILLep5g==" ]; }
if pi_ok; then echo "pi-1.8.0.tgz: already here, checksum OK"; else
  rm -f "$PI_TGZ"
  pi_done=""
  for mirror in $RUNTIME_MIRRORS; do
    echo "pi-1.8.0.tgz: trying the G5 mirror ($mirror)..."
    if curl -fsSL --connect-timeout 5 --max-time 300 -o "$PI_TGZ.part" "$mirror/pi-1.8.0.tgz" 2>/dev/null; then
      mv "$PI_TGZ.part" "$PI_TGZ"
      if pi_ok; then pi_done=yes; echo "pi-1.8.0.tgz: from the G5 mirror, checksum OK"; break; fi
      rm -f "$PI_TGZ"; echo "pi-1.8.0.tgz: mirror copy failed its checksum, ignoring it."
    else
      rm -f "$PI_TGZ.part"; echo "pi-1.8.0.tgz: mirror $mirror not reachable, moving on."
    fi
  done
  if [ -z "$pi_done" ]; then
    curl -fL --retry 5 --retry-all-errors --retry-delay 5 --connect-timeout 20 --speed-limit 1024 --speed-time 60 -o "$PI_TGZ.part" "https://registry.npmjs.org/@earendil-works/pi-coding-agent/-/pi-coding-agent-1.8.0.tgz" || die "Couldn't download the Pi tarball from the G5 mirror or npm. Everything else stays cached in $RUNTIMES; check the network and re-run."
    mv "$PI_TGZ.part" "$PI_TGZ"
    pi_ok || { rm -f "$PI_TGZ"; die "Pi tarball checksum mismatch — removed it. Re-run this script."; }
    echo "pi-1.8.0.tgz: checksum OK"
  fi
fi

step "6/8  Packaging the app (directory only — no DMG, no zip)"
cd apps/desktop
# `package` runs electron-builder --mac --dir --arm64. The old `dist` step
# also produced a DMG and a zip, about 1.5 GB a build that nobody used;
# this script installs the app directory itself, so they're gone.
$PNPM run package

# ------------------------------------------------- bundle-content gate
# A version stamp is not proof of contents (see the v13/v14 notes
# above): grep a bundle for strings that only exist in the current
# sources. If a future tweak removes one of these strings, update the
# marker list in the same commit. The web UI and desktop markers live in
# app.asar — including the Humanize strings (build 54) and the bronze
# boot-dot colour that replaced the lime, and the R08 window-clamp
# diagnostic string — that's a real string literal in the desktop main
# bundle, not a comment, because esbuild strips comments and a stripped
# marker would fail every good build. Build 55 adds four of its own, all
# real UI string literals checked in minified esbuild output before they
# were chosen: the delete dialog's server-and-every-Mac sentence, the
# deleted-elsewhere notice, the sign-in error, and the dead-model row's
# "Pick another model." ("Delete permanently" alone wasn't usable — an
# older room-guide template already carried it.) A build 54 bundle has
# none of the four, so an older tarball can't pass as build 55. The warroom-usage plugin bundle
# does NOT live in app.asar — it ships unpacked beside it, under
# app.asar.unpacked — so the gate greps that file separately for the
# plugin markers: "openrouter" and "used_cents" exist only in the
# current four-provider bundle (Tweak #30); a stale pre-#30 bundle lists
# only Claude/Antigravity and silently drops the OpenRouter/Codex
# cards. Build 56 adds three renderer literals: the catalogue route, the
# last-good catalogue key, and the honest empty-list sentence. None exists
# in build 55, whose renderer fetched OpenRouter directly. The audit-fix
# repackage adds two more — the empty-catalogue failure and the recovery
# waiting page — because the first build 56 tree has neither, and an
# installer that reused it as "verified" would ship the unfixed build
# under the same name. Build 57 adds a marker per feature, checked where
# each one actually ships: the boundary pill's read-only sentence, the
# Short toggle's description, "New threads start Lean", and Gothic's two
# hexes are renderer literals in app.asar, while the cursor resync code,
# the Short mode text and migration 0148's tag live in the unpacked
# server dist, which gets its own grep below. A build 56 bundle has none
# of them. The browser tool itself runs on the G5, not in this bundle, so
# its proof is a source sentinel (browser_tool.rs, Pi's browser_tabs),
# not a bundle marker. Build 59's app thread follows the same split, and
# every marker is a single string literal rather than JSX text, because
# JSX whitespace is the bundler's to rearrange and a marker that only
# exists in the source layout would kill a good install (the stale
# #26241e sentinel's family). Build 60 moves app threads onto the
# server, so the panel's sentence replaces build 59's Cloud refusal —
# a 59 bundle can't pass as 60. The panel carries it as JSX text, but
# the Settings description carries the same phrase inside one string
# literal, which is what guarantees it survives into app.asar; the
# source sentinel greps the panel itself. That sentence and the
# Settings switch's storage key ship in the renderer, while the
# server's not-local refusal code and a line of the Checker's skill ship
# in the unpacked server dist — the skill because src/assets is copied
# there whole, and an app thread whose skills didn't ship would start
# and then fail at creation, and build 60 adds the workspace-taken
# refusal there, so a 60 renderer can't ship over a 59 server. Build 61
# is one button, so it gets the button's own proof: the project
# question is an aria-label literal in the renderer, which a 60 bundle
# hasn't got, and the source sentinel also refuses the composer gate
# that hid the button, so a tree with the picker present but the gate
# put back can't pass either.
# A build 58 bundle has none of them. (The #39-era gate grepped app.asar for "used_cents", which is
# never in there — it would have failed every good build.)
#
# Build 64's linked-folder markers are the ASCII halves of its two
# sentences, and that's now a rule, not a preference: NO MARKER IN ANY
# LIST BELOW MAY CONTAIN A NON-ASCII CHARACTER. No em dash, no curly
# quote, no ellipsis, no accented letter. macOS grep searches through
# the shell's multibyte locale, and app.asar is a binary archive full
# of bytes that aren't valid UTF-8, so a pattern with an em dash in it
# can miss text that's plainly there -- that's what stopped Paul's
# good 64b build on 2026-12-18, when every ASCII marker passed and the
# only two failures were the only two em dashes. When the string you
# want carries one, split it at that character and require both ASCII
# halves, which is just as specific to the build. The greps below also
# run under LC_ALL=C, so they compare bytes rather than trying to
# decode an archive as text, and verify_bundle refuses a non-ASCII
# marker outright with a message that blames the gate rather than
# calling the build stale. The same rule covers the source sentinels
# above: those files are clean UTF-8 today, but there's no reason to
# keep a second place where this can go wrong.
#
# Returns non-zero instead of dying, so the caller decides what a failure
# means: a bad build output stops the script before /Applications is
# touched, while a bad installed bundle triggers a rollback.
marker_is_ascii() {
  # Printable ASCII and nothing else. LC_ALL=C matters here too, since a
  # UTF-8 locale is the thing that got us into this in the first place.
  ! printf '%s\n' "$1" | LC_ALL=C grep -q '[^ -~]'
}
verify_bundle() {
  app="$1"
  label="$2"
  asar="$app/Contents/Resources/app.asar"
  if [ ! -f "$asar" ]; then
    echo "Bundle gate FAILED ($label): $asar is missing — there's no bundle to verify." >&2
    return 1
  fi
  missing=""
  found=""
  for marker in "typeface for Zendo" "plugin_frontend" "Paul reacted" "Cream canvas, sand sidebar" "Opening Zendo" "Humanize this message" "Humanize that draft" "#c9a876" "window-clamp: rescued off-screen window" "will be deleted permanently from the server and every Mac" "That thread was deleted on another Mac" "needs sign-in. Connect it in Settings" "Pick another model." "warroom/openrouter-models" "room.openRouter.lastGoodCatalog" "there's nothing to search yet" "This window crashed repeatedly" "Your agents kept running" "the catalogue came back empty" "Zendo will reload the page you were on in about" "NAS grants are read-only" "Answer first, nothing extra. The work itself keeps its length." "New threads start Lean" "#1d1b16" "#242425" "#f7efda" "#ffd60a" "Folder on this Mac" "runs on the server, files come back to" "Folder on the Zendo server" "files stay on the server" "Link a folder on this Mac" "They were meant to go" "Usage data stays here" "Zendo is up to date" "The sync didn't finish:" "Press Sync now to try again" "Project folder sync:" "isn't on this Mac any more, so this folder isn't syncing. Zendo won't recreate it behind your back." "That's gone forever, not archived, and it can't be undone. The folder on this Mac is not touched." "/delete-preview" "Give this thread a folder" "New folder on the server" "A project you already have" "All of /code" "This chat only" "Add when this turn ends" "sitting loose in /code" "Allow another folder" "into the folder" "Couldn't read boundary" "Waiting for the server to report this thread's boundary." "Change this thread's folder" "No project files move." "What stays, and what follows" "That's a network drive, not a folder on this Mac" "Use the server grant" "Taking the server grant adds" "/api/v1/mounted-drive/check" "Link it anyway" "That's already on the Zendo server" "is already a project on the server, so Zendo selected it" "Every thread here starts with that folder in its boundary" "already works in" "Pick it where you choose a project" "Projects on this server"; do
    if ! marker_is_ascii "$marker"; then
      echo "Bundle gate BROKEN ($label): the marker \"$marker\" contains a non-ASCII character, and markers must be ASCII only (see the rule above verify_bundle). This is a bug in this script, not a stale build, so don't go hunting through the app for it." >&2
      return 1
    fi
    if LC_ALL=C grep -a -q -F -- "$marker" "$asar"; then
      found="$found \"$marker\""
    else
      missing="$missing \"$marker\""
    fi
  done
  if [ -n "$missing" ]; then
    echo "Bundle gate FAILED ($label): marker(s)$missing not found in $asar — this bundle contains a stale build, whatever its version stamp says." >&2
    return 1
  fi
  echo "Bundle gate passed ($label): found$found in $asar"
  plugin_bundle="$app/Contents/Resources/app.asar.unpacked/node_modules/room-runtime/server/dist/builtin-plugins/warroom-usage/dist/server.js"
  if [ ! -f "$plugin_bundle" ]; then
    echo "Bundle gate FAILED ($label): the warroom-usage plugin bundle is missing (expected at $plugin_bundle) — the Provider Usage popover would have no data source." >&2
    return 1
  fi
  missing=""
  found=""
  for marker in "openrouter" "used_cents"; do
    if ! marker_is_ascii "$marker"; then
      echo "Bundle gate BROKEN ($label): the marker \"$marker\" contains a non-ASCII character, and markers must be ASCII only (see the rule above verify_bundle). This is a bug in this script, not a stale build, so don't go hunting through the app for it." >&2
      return 1
    fi
    if LC_ALL=C grep -a -q -F -- "$marker" "$plugin_bundle"; then
      found="$found \"$marker\""
    else
      missing="$missing \"$marker\""
    fi
  done
  if [ -n "$missing" ]; then
    echo "Bundle gate FAILED ($label): marker(s)$missing not found in the warroom-usage plugin bundle ($plugin_bundle) — this bundle contains a stale plugin." >&2
    return 1
  fi
  echo "Bundle gate passed ($label): found$found in the warroom-usage plugin bundle"
  # Build 57's browser/cursor work and the modes text live in the local
  # server, which ships unpacked — the renderer markers above can't see
  # them, and a bundle that mixed a 57 renderer with a 56 server would
  # otherwise pass. grep -r because the server dist is many files.
  server_dist="$app/Contents/Resources/app.asar.unpacked/node_modules/room-runtime/server/dist"
  if [ ! -d "$server_dist" ]; then
    echo "Bundle gate FAILED ($label): the unpacked server dist is missing (expected at $server_dist)." >&2
    return 1
  fi
  missing=""
  found=""
  for marker in "cursor_exceeds_history" "replayedTurns" "Short mode is on." "0148_thread_modes" "linked_folder_refused" "Zendo removed files" ".zendo-removed" "zendo-bug-reports.jsonl" "/linked-folder/server-only" "project_delete_blocked" "chat_folders" "0149_deleted_project_ledger" "Give it a folder first" "Zendo chats" "add_folder_refused" "deleted_project_ledger" "The chat's own folder still holds the originals" "Unarchive the thread first, then change its folder." "isProjectSyncWorkspace" "CLOUD_THREAD_MUTATIONS" "POST /add-folder" "POST /add-folder/plan" "POST /add-folder/mac-folder" "cloudThreadMutation" "teleport_removed" "Teleport was removed in build 72" "folder_changed" "Changing a folder doesn't copy the old project's files" "add_folder_grant" "mounted_drive_grant" "/mounted-drive/check" "registerMountedDriveRoutes" "0150_project_grant_folder" "recognizeServerShare" "adoptedVolumesBlock" "server-share" "Pick a folder inside one grant" "nobody ever chose that" "grant_folder" "isLegacyAppGate"; do
    if ! marker_is_ascii "$marker"; then
      echo "Bundle gate BROKEN ($label): the marker \"$marker\" contains a non-ASCII character, and markers must be ASCII only (see the rule above verify_bundle). This is a bug in this script, not a stale build, so don't go hunting through the app for it." >&2
      return 1
    fi
    if LC_ALL=C grep -a -r -q -F -- "$marker" "$server_dist"; then
      found="$found \"$marker\""
    else
      missing="$missing \"$marker\""
    fi
  done
  if [ -n "$missing" ]; then
    echo "Bundle gate FAILED ($label): marker(s)$missing not found in the unpacked server dist — this bundle's server is a stale build." >&2
    return 1
  fi
  echo "Bundle gate passed ($label): found$found in the unpacked server dist"
  # Build 65's upstream strip gets a negative gate, because a positive
  # marker can't prove an absence. If the telemetry endpoint, the update
  # poll or the old bug-report endpoint ever comes back -- an upstream
  # merge, a reverted file, a stale bundle -- the install stops here
  # rather than quietly phoning home again. All three are plain ASCII.
  # The deleted paid provider joins the same negative gate. The bare
  # plugin name isn't banned: builtin-registry keeps it in the retired
  # set so an installed copy is marked removed on startup instead of
  # orphaned, and local downloadable models legitimately carry the
  # word in their names. What must never ship is the provider itself:
  # its directory, its upstream endpoint and account route, its gate,
  # and its package name.
  if [ -e "$server_dist/builtin-plugins/provider-uncensored" ]; then
    echo "Bundle gate FAILED ($label): builtin-plugins/provider-uncensored is in this bundle. The corrected build 65 deleted that provider at the source, so this is a stale bundle. Nothing was installed." >&2
    return 1
  fi
  for banned in "/api/desktop/events" "download/latest" "/api/desktop/bug-reports" "Earn 40%" "cal.com/" "/api/uncensored" "account/uncensored" "uncensored_gate" "room-plugin-provider-uncensored" "Unlock Uncensored"; do
    if ! marker_is_ascii "$banned"; then
      echo "Bundle gate BROKEN ($label): the banned string \"$banned\" contains a non-ASCII character. That's a bug in this script, not in the build." >&2
      return 1
    fi
    if LC_ALL=C grep -a -q -F -- "$banned" "$asar" || LC_ALL=C grep -a -r -q -F -- "$banned" "$server_dist"; then
      echo "Bundle gate FAILED ($label): \"$banned\" is in this bundle. Build 65 stripped the upstream telemetry, update poll and sales surface, so this is either a stale bundle or something put them back. Nothing was installed." >&2
      return 1
    fi
  done
  echo "Bundle gate passed ($label): no telemetry endpoint, update poll, sales link or deleted paid provider in the bundle"
  # Build 76's App removal gets the same negative gate, for the same
  # reason. The bare word app-thread isn't banned: the server still
  # recognises the origin App stamped on the sessions it started, and
  # old timelines still hold its finished-gates message, so that word
  # ships on purpose. What must never ship is the feature -- its
  # sentences, its routes, its settings key and its engine's codes.
  for banned in "App threads run on the server" "Ready to build" "Use full gates instead" "Add folder and turn on App" "Which project should this app live in?" "room.appThread" "zendo-app-thread-changed" "/app-thread/convert" "/app-thread/continue" "/app-thread/mode" "testerEnabled" "You are the Checker" "Paul just ticked App in this thread" "app_thread_not_cloud" "appAgent"; do
    if ! marker_is_ascii "$banned"; then
      echo "Bundle gate BROKEN ($label): the banned string \"$banned\" contains a non-ASCII character. That's a bug in this script, not in the build." >&2
      return 1
    fi
    if LC_ALL=C grep -a -q -F -- "$banned" "$asar" || LC_ALL=C grep -a -r -q -F -- "$banned" "$server_dist"; then
      echo "Bundle gate FAILED ($label): \"$banned\" is in this bundle. Build 76 removed App whole, so this is either a stale bundle or something put it back. Nothing was installed." >&2
      return 1
    fi
  done
  echo "Bundle gate passed ($label): no App sentences, routes, settings key or engine codes in the bundle"
}

BUILT_APP=""
while IFS= read -r candidate; do
  if [ -z "$BUILT_APP" ] || [ "$candidate" -nt "$BUILT_APP" ]; then
    BUILT_APP="$candidate"
  fi
done <<EOF
$(find "$DEST/gui/apps/desktop/release.noindex" -maxdepth 2 -name 'Zendo.app' -type d 2>/dev/null)
EOF
[ -n "$BUILT_APP" ] || die "Packaging did not produce Zendo.app under $DEST/gui/apps/desktop/release.noindex. /Applications hasn't been touched, and the build tree is still there to inspect."
verify_bundle "$BUILT_APP" "build output" || die "The build output failed verification, so nothing was installed. The build tree is still at $DEST to inspect."

# -------------------------------------------------- who is still running?
# 2026-12-18, Paul's Studio, build 57: the install stopped here saying
# Zendo was still running, and it wasn't. Two cloudroom-preview processes
# were, and the old check was one pgrep for anything with
# "(Zendo|War Room).app/Contents/" in its command line, which the preview
# helper matches twice over — its Python lives inside the bundle, and so
# does the Electron-as-Node launcher that starts it.
#
# Those processes aren't orphans and they aren't the app's children, so
# quitting Zendo must not take them down. The preview helper (preview
# tunnels plus Mac access for cloud agents) and the sync helper are
# LaunchAgents on purpose: RunAtLoad, KeepAlive, restarted by launchd if
# they crash, and still answering while the app is closed or the Mac has
# just logged in. Killing them on quit would quietly remove Mac access
# whenever Paul closes Zendo, which is the opposite of what they exist
# for. The app's own children already die with it — finishQuit stops the
# local server with SIGTERM and then SIGKILL, and the next launch reaps a
# server a crash left behind (owned-runtime-supervisor.ts). A force-quit
# or a crash can't run any of that, and macOS has no parent-death signal,
# so a crashed app can still leave its server behind until the next
# launch; this installer refuses to touch that one, below, because it
# can't tell it apart from an app with something unsaved.
#
# What an installer should do with the helpers, the Windows installer
# already knew (installer.nsh, stopPreviewHelper): pause them before the
# bundle is replaced, because the next launch reconfigures and restarts
# both. This script never learned it. A plain kill isn't enough either —
# KeepAlive brings a killed helper back (ThrottleInterval is five seconds
# in both client.py files, and a helper that's been up for hours can come
# back sooner than that) — so the pause goes through the helper's own
# `pause`/`stop`, which boots the LaunchAgent out and waits for its lock.
# Only a helper that survives that gets signals, and even then the
# installer watches a quiet window longer than the throttle before it
# believes the helper is gone: one revival gets a second full stop, and
# a helper that keeps coming back stops the install with a plain error
# instead of letting the bundle swap happen underneath it.
#
# The folder is never hardcoded here. On Paul's Macs it is
# ~/.gui-cloudroom/cloudroom-preview (and .../cloudroom-sync), because
# previews.ts and sync.ts join those names onto config.dataDir, which the
# packaged app resolves to ~/.gui-cloudroom unless ROOM_DATA_DIR says
# otherwise. Electron's userData (~/Library/Application Support/War
# Room) is a different folder with no helpers in it — that was the path
# handed to Paul in chat on 2026-12-18, and it didn't exist. This script
# reads the folder out of each running process's own command line, so
# the real path, a dev data dir, and a custom one with spaces all work
# without the script having to know which Mac it's on.
#
# The decision, in full, because getting it backwards in either direction
# costs Paul something:
#
#   * Any process from a Zendo or War Room bundle that isn't exactly a
#     known helper counts as the app still open — the main process, the
#     Electron helpers, the local server, and anything unrecognised.
#     The installer waits for those, then refuses and names them. It
#     never signals them and it never signals the helpers while they're
#     there, because Paul may have something to save.
#   * Once nothing but helpers is left, the installer stops those itself
#     and carries on, saying so in one line. The app has quit, so there's
#     nothing to save and nothing to ask him about.
#
# Matching is anchored to the whole command line the helpers are actually
# started with — the bundled Python (or the Rust core), the exact
# launcher script, the client.py in a cloudroom-preview/cloudroom-sync
# folder, and `run` on that same folder — never a substring search that
# could take somebody's unrelated Python with it. The classifier reads
# `ps` output in Python rather than handing a pattern to pgrep/pkill, so
# no pattern ever appears in a command line where it could match the
# installer's own shell, and it drops its own process and ancestors
# besides. Zombies don't count; they're already dead. If the helper's
# launcher script ever changes in client.py and not here, the launcher
# stops matching and the installer refuses — the safe direction — and
# gui/apps/desktop/test/installer-helpers.test.sh fails, because it
# builds its macOS snapshot from client.py's own LAUNCHER.
#
# BEGIN app-process functions (extracted as-is by the Linux test)
zendo_app_processes() {
  # `classify` prints one tab-separated line per bundle process
  # (app|preview|sync, pid, helper folder or empty, command).
  # `ensure-stopped` waits for the app, refuses if it stays, and stops
  # leftover helpers itself. Exit 0: safe to install. 3: the app is
  # still open. 4: a helper wouldn't stop.
  python3 - "$@" <<'PYEOF'
import hashlib, os, re, signal, subprocess, sys, time
from pathlib import Path

# client.py's LAUNCHER, word for word. The helper runs under the signed
# app so macOS applies Zendo's Desktop/Documents/Downloads permission
# rather than python3's, which is why a Zendo binary with -e in front of
# it is a helper and not the app.
LAUNCHER = ("const e={...process.env};delete e.ELECTRON_RUN_AS_NODE;"
            "const c=require('child_process').spawn(process.argv[1],process.argv.slice(2),{stdio:'inherit',env:e});"
            "for(const s of['SIGTERM','SIGINT','SIGHUP'])process.on(s,()=>c.kill(s));c.on('exit',code=>process.exit(code??1))")
# Parent folders can't contain spaces here — /Applications, ~/Applications
# and the build trees don't — and that's what keeps the executable from
# swallowing its own arguments. A bundle somewhere stranger simply won't
# match as a helper, so the installer refuses instead of guessing.
BUNDLE = r"/(?:[^ /\t]+/)*(?:Zendo|War Room)\.app/Contents"
ASSETS = r"/Resources/app\.asar\.unpacked/node_modules/(?:room-runtime|bb-app)/server/dist/assets"
# The helper folder comes from the process itself — usually
# ~/.gui-cloudroom/cloudroom-preview, but a custom ROOM_DATA_DIR could
# put spaces in it, and the backreference is what makes that safe:
# client.py has to live in the very folder `run` was given, so a helper
# pointed at somebody else's folder doesn't match.
PYTHON_HELPER = (ASSETS + r"/python/bin/python3(?:\.\d+)? -B -E -s "
                 r"(?P<folder>.+/cloudroom-(?P<kind>preview|sync))/client\.py run (?P=folder)")
RUST_HELPER = ASSETS + r"/cloudroom-core/cloudroom helper run (?P<folder>.+/cloudroom-preview)"
HELPERS = [re.compile("^" + BUNDLE + tail + "$") for tail in (PYTHON_HELPER, RUST_HELPER)]
HELPERS += [re.compile(r"^(" + BUNDLE + r")/MacOS/(?:Zendo|War Room) -e " + re.escape(LAUNCHER) + r" \1" + tail + "$")
            for tail in (PYTHON_HELPER, RUST_HELPER)]
FROM_BUNDLE = re.compile(r"/(?:Zendo|War Room)\.app/Contents/")


def snapshot():
    """(uid, pid, ppid, state, command) for every process. -ww because a
    truncated command line would match nothing and look like a clean Mac."""
    saved = os.environ.get("ZENDO_PS_SNAPSHOT")
    if saved:  # The test's macOS snapshot; the installer always reads ps.
        text = Path(saved).read_text()
    else:
        text = subprocess.run(["ps", "-axww", "-o", "uid=,pid=,ppid=,state=,command="],
                              capture_output=True, text=True, check=True).stdout
    rows = []
    for line in text.splitlines():
        parts = line.split(None, 4)
        if len(parts) == 5 and parts[0].isdigit():
            rows.append((int(parts[0]), int(parts[1]), int(parts[2]), parts[3], parts[4]))
    return rows


def classify():
    rows = snapshot()
    # Never judge ourselves: this Python, the installer shell that started
    # it, and whatever started that. Their command lines can mention the
    # bundle without being the app.
    parents = {pid: ppid for _, pid, ppid, _, _ in rows}
    mine, pid = set(), os.getpid()
    while pid and pid not in mine:
        mine.add(pid)
        pid = parents.get(pid, 0)
    found = []
    for uid, pid, ppid, state, command in rows:
        if uid != os.getuid() or pid in mine or state.startswith("Z"):
            continue
        if not FROM_BUNDLE.search(command):
            continue
        for pattern in HELPERS:
            match = pattern.match(command)
            if match:
                found.append((match.groupdict().get("kind") or "preview", pid,
                              match.group("folder"), command))
                break
        else:
            found.append(("app", pid, "", command))
    return found


def seconds(name, default):
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return float(default)


def wait_until(gone, limit):
    """Polls classify() until gone(processes) or the limit. Returns the last list."""
    deadline = time.monotonic() + limit
    while True:
        processes = classify()
        if gone(processes) or time.monotonic() >= deadline:
            return processes
        time.sleep(0.2)


def complain(heading, processes):
    print(heading, file=sys.stderr)
    for _, pid, _, command in processes:
        print(f"  {pid}  {command}", file=sys.stderr)


def bootout_helper(kind, folder):
    """launchctl bootout by the label client.py and the core both derive:
    dev.cloudroom.<kind>.<first 16 of sha256(folder)>. client.py resolves
    the folder before it hashes it, and the command line normally shows
    that same resolved path — try both spellings anyway, because a label
    that misses by a symlink leaves KeepAlive free to revive the helper."""
    if sys.platform != "darwin":
        return
    for spelling in dict.fromkeys((folder, str(Path(folder).resolve()))):
        label = f"dev.cloudroom.{kind}." + hashlib.sha256(spelling.encode()).hexdigest()[:16]
        subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{label}"],
                       capture_output=True)


def pause_helper(kind, folder):
    """The helper's own stop first: preview `pause` keeps the device paired
    (`stop` is for sign-out and revokes its SSH key), and both boot the
    LaunchAgent out, which a signal alone can't do — KeepAlive would just
    start it again. The folder is the one from the running process, never
    a guessed ~/.gui-cloudroom. A client.py that's missing (the Rust
    helper, a folder half deleted), crashes, or exits non-zero — sync's
    imports a files.py beside it, and both raise if launchd is slow —
    falls through to booting the agent out directly. Checking the exit
    code matters: a pause that failed quietly is exactly the case where
    the agent is still loaded and a later kill gets undone."""
    client = Path(folder) / "client.py"
    if client.is_file():
        try:
            done = subprocess.run([sys.executable, "-B", "-E", "-s", str(client),
                                   "pause" if kind == "preview" else "stop", folder],
                                  capture_output=True,
                                  timeout=seconds("ZENDO_HELPER_PAUSE_SECONDS", 25))
            if done.returncode == 0:
                return
        except (OSError, subprocess.SubprocessError):
            pass
    bootout_helper(kind, folder)


def ensure_stopped():
    app = lambda processes: [p for p in processes if p[0] == "app"]
    helpers = lambda processes: [p for p in processes if p[0] != "app"]
    processes = wait_until(lambda p: not app(p), seconds("ZENDO_APP_WAIT_SECONDS", 30))
    if app(processes):
        complain("Still running:", app(processes))
        return 3
    leftover = helpers(processes)
    if not leftover:
        print("Zendo and War Room are not running.")
        return 0
    # The app itself has quit, so these are only the background helpers.
    # Two full stops at most. The second one exists for the revival: a
    # pause can fail (or its bootout can miss), the signals below then
    # kill a helper launchd still has loaded, and KeepAlive starts it
    # again within about five seconds. Declaring success the moment ps
    # looks clean would swap the bundle underneath that revived helper,
    # so a stop only counts once the Mac stays clean through a quiet
    # window longer than the helpers' five-second ThrottleInterval. A
    # helper that comes back after the second stop isn't something to
    # keep killing in a loop — the install stops and says so.
    current = leftover
    for attempt in (1, 2):
        # Pause each folder once — the launcher and its Python share one.
        for kind, folder in sorted({(p[0], p[2]) for p in current}):
            pause_helper(kind, folder)
        for signum, limit in ((signal.SIGTERM, seconds("ZENDO_HELPER_TERM_SECONDS", 10)),
                              (signal.SIGKILL, seconds("ZENDO_HELPER_KILL_SECONDS", 5))):
            processes = classify()
            if app(processes):  # Paul reopened Zendo mid-install. His app wins.
                complain("Still running:", app(processes))
                return 3
            if not helpers(processes):
                break
            if signum == signal.SIGTERM:
                # The pause didn't take, so make sure launchd won't revive
                # whatever the signals are about to end.
                for kind, folder in sorted({(p[0], p[2]) for p in helpers(processes)}):
                    bootout_helper(kind, folder)
                processes = classify()
                if app(processes):
                    complain("Still running:", app(processes))
                    return 3
            # Signals go to pids this fresh classification just proved are
            # helpers, never to a pattern and never to a remembered pid.
            for _, pid, _, _ in helpers(processes):
                try:
                    os.kill(pid, signum)
                except (ProcessLookupError, PermissionError):
                    pass
            processes = wait_until(lambda p: not helpers(p) or bool(app(p)), limit)
            if app(processes):
                complain("Still running:", app(processes))
                return 3
        processes = classify()
        if helpers(processes):
            complain("These background helpers wouldn't stop:", helpers(processes))
            return 4
        # The quiet window. wait_until only returns early if something
        # comes back, so a clean Mac costs the full window — a few seconds
        # in an install that just built the app, and worth it.
        processes = wait_until(lambda p: bool(helpers(p)) or bool(app(p)),
                               seconds("ZENDO_HELPER_QUIET_SECONDS", 7))
        if app(processes):
            complain("Still running:", app(processes))
            return 3
        if not helpers(processes):
            break
        current = helpers(processes)
        if attempt == 2:
            complain("These background helpers kept coming back after I stopped them "
                     "twice, which means launchd still has them loaded:", current)
            return 4
    count = len(leftover)
    print(f"Zendo itself had already quit, so I stopped its {count} leftover background "
          f"helper process{'es' if count != 1 else ''} (previews and Mac access) for the "
          "install — they'll start again next time you open Zendo.")
    return 0

if sys.argv[1:2] == ["classify"]:
    for kind, pid, folder, command in classify():
        print("\t".join((kind, str(pid), folder, command.replace("\t", " "))))
else:
    sys.exit(ensure_stopped())
PYEOF
}
# END app-process functions

# ---------------------------------------------------------------- install
step "7/8  Installing into /Applications"
# Quit Zendo and War Room before touching /Applications, and refuse to
# install over a running app. The build above could run with Zendo open;
# this part can't. `if application ... is running` matters — a plain
# `tell application` would launch an app that wasn't running. Leftover
# background helpers aren't the app, though, and zendo_app_processes
# (above) stops those itself instead of making Paul kill them by hand.
for name in "Zendo" "War Room"; do
  osascript -e "if application \"$name\" is running then tell application \"$name\" to quit" >/dev/null 2>&1 || true
done
app_check=0
zendo_app_processes ensure-stopped || app_check=$?
if [ "$app_check" = "3" ]; then
  die "Zendo or War Room itself is still running after 30 seconds, so nothing was installed and nothing was killed. Quit it yourself (check for a save dialog), then re-run this script — the source tree is still at $DEST, so the re-run won't need the tarball unpacked again."
elif [ "$app_check" != "0" ]; then
  die "Zendo had quit, but its background helpers wouldn't stay stopped, so nothing was installed — swapping the app underneath a running helper would be worse. The processes are listed above, with their real folders; re-running this script is safe, and the source tree is still at $DEST."
fi

INSTALLED="/Applications/Zendo.app"
STAGING="/Applications/.Zendo.app.new-$$"
PREVIOUS="/Applications/.Zendo.app.previous-$$"
# Copy beside the destination first, then swap with renames on the same
# volume. The previous app stays put until the installed bundle verifies,
# so a bad install rolls back instead of leaving Paul with no Zendo.
# If the copy dies halfway, don't leave a hidden half-app in /Applications.
trap 'rm -rf "$STAGING"' EXIT
ditto "$BUILT_APP" "$STAGING"
if [ -e "$INSTALLED" ] || [ -L "$INSTALLED" ]; then
  mv "$INSTALLED" "$PREVIOUS"
fi
mv "$STAGING" "$INSTALLED"

# The verification that counts reads /Applications, not the build output.
if ! verify_bundle "$INSTALLED" "installed app"; then
  rm -rf "$INSTALLED"
  if [ -e "$PREVIOUS" ]; then
    mv "$PREVIOUS" "$INSTALLED"
    die "The installed bundle failed verification, so the previous Zendo.app was put back. The build tree is still at $DEST to inspect; nothing was cleaned up."
  fi
  die "The installed bundle failed verification and there was no previous Zendo.app to restore. The build tree is still at $DEST to inspect; nothing was cleaned up."
fi
rm -rf "$PREVIOUS"

# One app, in one place. The Dec 14 War Room got launched by accident
# because old copies were everywhere, so every War Room.app in the usual
# spots goes, along with a duplicate Zendo in ~/Applications if one exists.
# Paul's data isn't in any of these — threads and settings live in
# ~/.gui-cloudroom and Electron's window state in
# ~/Library/Application Support/War Room, and this script deletes
# neither.
for old_app in "/Applications/War Room.app" "$HOME/Applications/War Room.app" "$HOME/Applications/Zendo.app"; do
  if [ -L "$old_app" ]; then
    rm "$old_app"
    echo "Removed symlink: $old_app"
  elif [ -e "$old_app" ]; then
    rm -rf "$old_app"
    echo "Removed old app: $old_app"
  fi
done

# ---------------------------------------------------------------- cleanup
step "8/8  Cleaning up build leftovers"
# This runs only now, after the installed bundle verified. Cleaning up
# after a failed install would leave Paul with nothing to retry from.
#
# BEGIN cleanup functions (extracted as-is by the Linux dry-run test)
remove_path() {
  target="$1"
  case "$target" in
    ""|"/"|"$HOME"|"$HOME/Library"|"$HOME/Library/"*|"$HOME/.gui-cloudroom"|"$HOME/.gui-cloudroom/"*|"$HOME/.gui-cloudroom-dev"|"$HOME/.gui-cloudroom-dev/"*)
      echo "Refusing to remove protected path: $target" >&2
      return 0
      ;;
  esac
  if [ -L "$target" ]; then
    # A symlink is removed as a link; the sweep never follows one.
    if [ "${CLEANUP_DRY_RUN:-}" = "1" ]; then
      echo "Would remove symlink: $target"
    else
      rm "$target"
      echo "Removed symlink: $target"
    fi
  elif [ -e "$target" ]; then
    if [ "${CLEANUP_DRY_RUN:-}" = "1" ]; then
      echo "Would remove: $target"
    else
      rm -rf "$target"
      echo "Removed: $target"
    fi
  fi
}

cleanup_leftovers() {
  # This build's own mess first: the tree, the tarball, and this script.
  remove_path "$DEST"
  remove_path "$TARBALL"
  remove_path "$SCRIPT_PATH"
  # Then the known patterns in the places our builds actually put them —
  # build trees in ~, packages and installers in ~/Downloads. Nothing
  # recursive, nothing under ~/Library, no other names.
  for leftover in "$HOME"/zendo-build-* "$HOME"/war-room-build "$HOME"/war-room-build-*; do
    remove_path "$leftover"
  done
  for leftover in "$HOME"/Downloads/zendo-build-*.tar.gz \
                  "$HOME"/Downloads/war-room-build*.tar.gz \
                  "$HOME"/Downloads/install-zendo-*.sh \
                  "$HOME"/Downloads/zendo-*.sha256; do
    remove_path "$leftover"
  done
}
# END cleanup functions
cd "$HOME"
cleanup_leftovers
rm -rf "$PY_SHIM"

echo
echo "If macOS balks at the first launch (unsigned build), right-click Zendo in Applications, choose Open, and confirm. Settings, threads, and Mac access carry over — the data folder didn't move."
echo "Zendo build $BUILD_ID is installed at /Applications/Zendo.app."
