#!/usr/bin/env python3
"""Zendo's smoke suite: the app's own path, or it doesn't count.

Build 70 passed everything and broke starting a chat. Its fixtures
talked to the Core directly, ran as root, and created the very folder
whose ownership they should have been testing. This suite is built so
that can't happen again:

* A second Core runs on warroom as the real service accounts
  (cloudroom, and cloudroom-agent for agents),
  from binaries built out of this tree. A mount namespace binds a
  throwaway tree over /code, /run/cloudroom and /tmp, so the code sees
  production's exact paths and permissions while Paul's threads, his
  grants and the customer browser are nowhere near it.
* The test itself is the real GUI server — routes, cloud-thread guard,
  sync, linked-folder engine — driven over HTTP the way the renderer
  drives it. Nothing in the live cases calls the Core except the app.
* The chair failures that can't be re-lived on demand (an exhausted
  free-model limit, a Mac catalogue that isn't this machine's) run as
  named regression tests in the same gate, listed below with the
  failure each one remembers.

A pass writes SMOKE-PROOF.json tied to this tree's digest.
build-on-mac.sh refuses to build without a proof whose digest matches
the source it unpacked, and smoke/package.py refuses to cut a tarball
the same way, so the gate isn't a habit somebody can skip.

Usage: python3 smoke/run.py [--keep] [--skip-build] [--only NAME]
"""
import argparse
import json
import os
import secrets
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from digest import digest  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SSH = ["ssh", "-F", str(Path.home() / "workspace/pcai-overlay/ssh-config")]
CORE_PORT = 19840
UNITS = ("zendo-smoke-core",)

# The regression half. Each entry names the chair failure it remembers;
# a test that can't say which failure it's for doesn't belong here.
REGRESSIONS = [
    {
        "case": "skills-panel-on-main-page",
        "remembers": "2026-12-23: Paul asked for the skills cheat sheet on the main page, not buried in Settings",
        "command": ["bash", "-c", "(cd ../core && cargo test --release --quiet skills_state_reads_agent_home_fixture) && "
                    "cd apps/app && ../../node_modules/.bin/vitest run --config vitest.config.ts "
                    "src/components/layout/SkillsHeaderButton.test.tsx"],
        "cwd": "gui",
    },
    {
        "case": "picker-harness-logos-stay-coloured",
        "remembers": "2026-12-25: Paul’s screenshots showed grey logos on unselected harness tabs",
        "command": ["../../node_modules/.bin/vitest", "run", "--config", "vitest.config.ts",
                    "src/components/pickers/ModelPickerHarnessStrip.test.tsx"],
        "cwd": "gui/apps/app",
    },
    {
        "case": "oracle-panel-scrolls-and-closes",
        "remembers": "2026-12-26: Paul opened a convened Oracle whose question was a whole brief; the results dialog put the full question in its header, outside the scroll region, so the dialog grew past the window — he could not scroll it and neither the close X nor Done could be reached",
        "command": ["../../node_modules/.bin/vitest", "run", "--config", "vitest.config.ts",
                    "src/components/thread/ThreadOracleButton.test.tsx"],
        "cwd": "gui/apps/app",
    },
    {
        "case": "free-limit-ends-the-turn",
        "remembers": "2026-12-20: an OpenCode free-limit retry held the prompt open and the thread said Working for ninety minutes",
        "command": ["cargo", "test", "--release", "--quiet",
                    "an_opencode_usage_limit_retry_ends_the_turn_instead_of_holding_it_open"],
        "cwd": "core",
    },
    {
        "case": "core-makes-the-chats-parent",
        "remembers": "2026-12-20: a root fixture created /code/.chats and every new chat died on permissions",
        "command": ["cargo", "test", "--release", "--quiet",
                    "the_core_makes_the_chats_parent_itself_and_names_a_foreign_one"],
        "cwd": "core",
    },
    {
        "case": "guard-classifies-every-route",
        "remembers": "build 64 sync and build 70 Add a folder both died on the cloud-thread guard after testing clean",
        "command": ["./node_modules/.bin/vitest", "run", "--config", "vitest.config.ts", "--test-timeout=120000",
                    "test/app/add-folder-routes.test.ts", "test/app/linked-folder-routes.test.ts"],
        "cwd": "gui/apps/server",
    },
    {
        "case": "deletes-do-not-repopulate",
        "remembers": "deleted threads came back on reopen and on the other Mac, more than once",
        "command": ["./node_modules/.bin/vitest", "run", "--config", "vitest.config.ts", "--test-timeout=120000",
                    "test/services/cloudroom-core-thread-sync.test.ts",
                    "test/services/real-delete.test.ts"],
        "cwd": "gui/apps/server",
    },
    {
        "case": "gone-check-copy-keeps-its-identity",
        "remembers": "2026-12-20: a real check child got the project's sync face, because its copy was deleted and the Core's workspace report died running git in a gone folder; a gone folder still has to report its identity",
        "command": ["cargo", "test", "--release", "--quiet",
                    "a_gone_folder_still_reports_its_identity"],
        "cwd": "core",
    },
    {
        "case": "build72-removals-stay-removed",
        "remembers": "2026-12-20: Paul froze features and approved cutting Teleport, local pickers and Zendo's git; a removal that leaves routes, a blocking stale row or a dead local thread behind isn't one",
        "command": ["./node_modules/.bin/vitest", "run", "--config", "vitest.config.ts", "--test-timeout=120000",
                    "test/app/build72-removals.test.ts"],
        "cwd": "gui/apps/server",
    },
    {
        "case": "build76-removals-stay-removed",
        "remembers": "2026-12-21: Paul liked Zendo better with App off and asked for the feature itself to go. Nothing can make an App thread any more, so the old shapes -- a .warroom/app record, a pending lineup -- get seeded by hand here, and they mustn't block an ordinary thread; the live cases prove the absence against a real Core",
        "command": ["./node_modules/.bin/vitest", "run", "--config", "vitest.config.ts", "--test-timeout=120000",
                    "test/app/build76-removals.test.ts"],
        "cwd": "gui/apps/server",
    },
    {
        "case": "pickers-offer-only-the-server",
        "remembers": "2026-12-20: the local-versus-server boundary kept breaking ordinary work, so the environment menu offers the server alone and a remembered Local pick can't resurrect a local thread",
        "command": ["../../node_modules/.bin/vitest", "run", "--config", "vitest.config.ts",
                    "src/components/pickers/EnvironmentPicker.test.tsx",
                    "src/hooks/useStartingMachine.test.ts",
                    ],
        "cwd": "gui/apps/app",
    },
    {
        # The renderer half of a fresh thread. The live cases can't
        # catch this one: the Core and the boundary route both answered
        # correctly all evening, and a suite that polls the route over
        # HTTP would have passed while Paul stared at an empty footer.
        # The component test mounts the pill once, answers null while
        # the thread provisions the way the GUI server does, and never
        # remounts it, because switching away and back was the
        # accidental workaround.
        "case": "fresh-thread-gets-its-boundary-pill",
        "remembers": "2026-12-20: a brand-new thread's pill asked for its boundary during provisioning, cached the null, and never asked again, so Allow another folder was unreachable for the first sitting",
        "command": ["../../node_modules/.bin/vitest", "run", "--config", "vitest.config.ts",
                    "src/components/promptbox/BoundaryPill.render.test.tsx",
                    "src/components/promptbox/BoundaryPill.test.ts"],
        "cwd": "gui/apps/app",
    },
    {
        "case": "volumes-share-is-not-a-mac-folder",
        "remembers": "2026-12-20: Paul picked /Volumes/Storage for gmtek's /mnt/storage and Zendo linked a network share as a Mac folder — an empty /code/Storage, a sync refusing 45,000 files on every open, and a bot working on his MacBook while /code/grants/gmtek/storage sat there read-write. The matching has to recognise that share across SMB and SSHFS without guessing from its name, and taking the grant has to leave a small server project with the grant in the boundary and no linked folder",
        "command": ["./node_modules/.bin/vitest", "run", "--config", "vitest.config.ts", "--test-timeout=120000",
                    "src/services/linked-folder/mounted-drive.test.ts",
                    "test/app/add-folder-routes.test.ts"],
        "cwd": "gui/apps/server",
    },
    {
        "case": "volumes-guard-words-and-ways-out",
        "remembers": "2026-12-20: the same /Volumes/Storage pick. A USB drive under /Volumes is a legitimate Mac folder, so the guard is a warning with a way past it in every picker, never a refusal — and where no thread exists yet it names the exact grant and the pill step instead of a button that pretends",
        "command": ["../../node_modules/.bin/vitest", "run", "--config", "vitest.config.ts",
                    "src/components/dialogs/MountedDriveGuard.test.tsx",
                    "src/hooks/useLocalPathPicker.test.tsx",
                    "src/components/thread/add-folder.test.tsx"],
        "cwd": "gui/apps/app",
    },
    {
        "case": "zendo-share-is-the-server-itself",
        "remembers": "2026-12-21: Paul picked from warroom's own Zendo share and build 74 met him with the unknown-share warning and Link it anyway -- a sync of the server to itself through his Mac -- while grants weren't even in the share. The share has to prove itself by its folders (Zendo-1, the data share, below the root; another box's Zendo still warns), a proved pick needs no dialog, the project stores the grant behind a human click without twinning or merging on a name, and Everest's adopted /Volumes record must never first-sync a customer tree on its own",
        "command": ["./node_modules/.bin/vitest", "run", "--config", "vitest.config.ts", "--test-timeout=120000",
                    "src/services/linked-folder/mounted-drive.test.ts",
                    "test/app/server-share-routes.test.ts"],
        "cwd": "gui/apps/server",
    },
    {
        "case": "catalog-refresh-keeps-the-old-list",
        "remembers": "2026-12-21: Paul asked how Claude's new models reach Zendo and asked for a refresh button; a refresh that blanks a picker on a failed probe would be worse than the stale list it replaced, so the Core's refresh has to invalidate each slot, report counts, and restore the previous list on failure",
        "command": ["cargo", "test", "--release", "--quiet",
                    "refresh_invalidates_slots_and_a_failed_probe_keeps_the_previous_list"],
        "cwd": "core",
    },
    {
        "case": "antigravity-refresh-names-its-sign-in-half",
        "remembers": "2026-12-21: half of Antigravity's list is a file written at sign-in and nothing re-reads it; the refresh report has to carry that file's age so the button never claims a refresh it didn't do",
        "command": ["cargo", "test", "--release", "--quiet",
                    "saved_models_age_reads_the_saved_files_stamp"],
        "cwd": "core",
    },
    {
        "case": "picker-refresh-report-says-what-happened",
        "remembers": "2026-12-21: the refresh button lives in the picker Paul is looking at when a model is missing; its report has to stay open, name each harness, keep Pi honest (catalogue refreshed, picker still shows his ticked models) and give Antigravity its two-part line",
        "command": ["../../node_modules/.bin/vitest", "run", "--config", "vitest.config.ts",
                    "src/components/pickers/CatalogRefreshFooter.test.tsx",
                    "src/components/pickers/ModelReasoningPicker.test.tsx"],
        "cwd": "gui/apps/app",
    },
    {
        "case": "check-copy-gets-no-sync",
        "remembers": "build 69/70: a checker's copy offered linked-folder sync it could never do; App went in build 76, but the identity guard still decides sync for every scratch space, so the copies it left keep proving it",
        "command": ["./node_modules/.bin/vitest", "run", "--config", "vitest.config.ts", "--test-timeout=120000",
                    "src/services/linked-folder/service-guards.test.ts"],
        "cwd": "gui/apps/server",
    },
    {
        "case": "plugin-forms-render-instead-of-unavailable",
        "remembers": "2026-12-21: Paul hit 'The plugin form is unavailable. Cancel to continue.' twice when Claude asked for his OpenRouter key in the REA-Granola thread; the secrets form existed but its renderer could be missing from the composer's slot snapshot, so the composer must load/re-reconcile and can only call a form unavailable after the frontends settle",
        "command": ["../../node_modules/.bin/vitest", "run", "--config", "vitest.config.ts",
                    "src/components/plugin/PluginPendingInteractionComposer.test.tsx",
                    "src/components/thread/pending-interactions/ThreadPendingInteractionBanner.test.tsx"],
        "cwd": "gui/apps/app",
    },
    {
        "case": "computer-pick-renders-and-answers",
        "remembers": "2026-12-21: six computer picks died in one evening because the pick card's renderer belonged to the retired Connect plugin; Paul got the unavailable card, Cancel answered run-nothing, and Claude reported that he had declined. The GUI now registers the card itself: a two-computer pick renders, a choice answers the pick, and Don't run answers null",
        "command": ["../../node_modules/.bin/vitest", "run", "--config", "vitest.config.ts",
                    "src/components/plugin/ComputerPickCard.test.tsx"],
        "cwd": "gui/apps/app",
    },
    {
        "case": "secret-and-question-plugins-register-their-forms",
        "remembers": "2026-12-21: the only two room.ui.requestInput raisers are secrets and ask-user-question; both apps must register their pending-interaction renderers, and the secrets harness must keep submitted values out of everything but the target dotenv write",
        "command": ["../../node_modules/.bin/vitest", "run", "--config", "vitest.config.ts",
                    "app.test.tsx", "src/server-harness.test.ts", "src/dotenv.test.ts"],
        "cwd": "gui/plugins/secrets",
    },
    {
        "case": "ask-user-question-registers-its-form",
        "remembers": "2026-12-21: ask-user-question shipped disabled by default upstream, so its question form was the second renderer that could dead-end on the unavailable card; Zendo enables it and its app must register the renderer",
        "command": ["../../node_modules/.bin/vitest", "run", "--config", "vitest.config.ts",
                    "app.test.tsx"],
        "cwd": "gui/plugins/ask-user-question",
    },
    {
        "case": "secret-values-never-reach-the-interaction-store",
        "remembers": "2026-12-21: a submitted secret passes through the generic pending-interaction machinery; the stored row and events must contain metadata only, never the sentinel secret value, while the in-memory response still reaches the asking plugin",
        "command": ["./node_modules/.bin/vitest", "run", "--config", "vitest.config.ts", "--test-timeout=120000",
                    "test/services/pending-interactions.test.ts"],
        "cwd": "gui/apps/server",
    },
    {
        "case": "marketplace-refresh-does-not-loop",
        "remembers": "2026-12-28: the desktop's bundled runtime burned ~0.9 of a core at idle on Paul's Legion laptop, forever: the snapshot-only curated marketplace row never got a refresh timestamp and the periodic scheduler read null as due-now, so the whole plugin catalogue was re-seeded and broadcast once per second",
        "command": ["./node_modules/.bin/vitest", "run", "--config", "vitest.config.ts", "--test-timeout=120000",
                    "test/services/plugin-catalog/plugin-catalog-service.test.ts"],
        "cwd": "gui/apps/server",
    },
]


def run(command, cwd=ROOT, env=None, check=True, capture=False, timeout=None):
    print(f"$ {' '.join(str(c) for c in command)}", flush=True)
    result = subprocess.run(
        [str(c) for c in command], cwd=cwd, env=env, text=True,
        capture_output=capture, timeout=timeout,
    )
    if check and result.returncode:
        if capture:
            print(result.stdout[-4000:], result.stderr[-4000:], sep="\n")
        raise SystemExit(f"FAILED ({result.returncode}): {' '.join(str(c) for c in command)}")
    return result


def ssh(script, check=True, capture=True, timeout=300):
    result = subprocess.run(
        SSH + ["warroom", "sudo -n bash -s"], input=script, text=True,
        capture_output=capture, timeout=timeout,
    )
    if capture and result.stdout:
        print(result.stdout, end="" if result.stdout.endswith("\n") else "\n")
    if check and result.returncode:
        if capture:
            print(result.stderr[-4000:])
        raise SystemExit(f"FAILED on warroom ({result.returncode})")
    return result


def build(skip):
    if skip:
        print("== build skipped; using the binaries already in the tree")
        return
    print("== building the Core from this tree")
    env = dict(os.environ)
    env["PATH"] = f"{Path.home()}/.cargo/bin:{env['PATH']}"
    run(["cargo", "build", "--release", "--quiet"], cwd=ROOT / "core", env=env, timeout=1800)


def installer_build():
    """The installer's own build step, run here before Paul ever sees it.

    Build 72 passed 24/24 and then died on his MacBook at
    @cloudroom/app:typecheck, on one unused import the picker test had
    kept after the removals. The suite drove a running app and never
    typechecked it, so the first machine to run the installer's turbo
    command was Paul's. This runs that exact command -- same clean list,
    same filters, --force -- so a tree that won't build on the Mac
    can't earn a proof here. Typecheck alone wouldn't be enough:
    the Vite and Electron builds are in the same command and can fail
    for their own reasons.
    """
    print("\n== installer build and typecheck (build-on-mac.sh step 4/8, verbatim)")
    print("   remembers: 2026-12-20: build 72 passed 24/24, then Paul's MacBook "
          "stopped at @cloudroom/app:typecheck on an unused import")
    gui = ROOT / "gui"
    env = dict(os.environ)
    if not shutil.which("pnpm", path=env["PATH"]):
        # Turbo needs the package manager on PATH. The installer pins
        # pnpm@10.34.9 through npx; cache the same version here rather
        # than downloading it on every run.
        cache = Path.home() / ".cache/zendo-smoke/pnpm-10.34.9"
        binary = cache / "node_modules/.bin/pnpm"
        if not binary.exists():
            cache.mkdir(parents=True, exist_ok=True)
            run(["npm", "install", "--prefix", str(cache), "pnpm@10.34.9"],
                cwd=cache, capture=True, timeout=600)
        env["PATH"] = f"{binary.parent}:{env['PATH']}"
    for name in ("apps/app/dist", "apps/app/bundle-stats.json",
                 "apps/server/dist", "apps/desktop/dist",
                 "apps/desktop/release.noindex",
                 "packages/bundled-plugins/dist",
                 "packages/room-runtime/app", "packages/room-runtime/server",
                 "packages/room-runtime/host-daemon",
                 "packages/room-runtime/dist", "node_modules/.cache/turbo"):
        path = gui / name
        if path.is_dir():
            shutil.rmtree(path)
        elif path.exists():
            path.unlink()
    outcome = run(
        ["./node_modules/.bin/turbo", "run", "build", "typecheck",
         "--filter=@cloudroom/app", "--filter=@cloudroom/server",
         "--filter=@cloudroom/desktop", "--filter=@cloudroom/bundled-plugins",
         "--concurrency=2", "--force"],
        cwd=gui, env=env, check=False, capture=True, timeout=3600,
    )
    text = outcome.stdout + outcome.stderr
    tail = text.strip().splitlines()
    # Turbo's summary has to say every task succeeded. An exit code
    # alone is how a filtered-to-nothing run would look like a pass.
    import re as _re
    plain = _re.sub(r"\x1b\[[0-9;]*m", "", text)
    summary = _re.search(r"Tasks:\s+(\d+) successful, (\d+) total", plain)
    ok = bool(outcome.returncode == 0 and summary
              and summary.group(1) == summary.group(2)
              and int(summary.group(2)) >= 15)
    print("\n".join(tail[-8:] if ok else tail[-80:]))
    return {"case": "installer-build-and-typecheck", "kind": "installer",
            "remembers": "2026-12-20: build 72 passed 24/24, then Paul's MacBook stopped at @cloudroom/app:typecheck on an unused import; the suite had never run the installer's own build",
            "passed": ok}


def remote_setup(run_id, core_token):
    """The isolated production shape. Everything the units see is real
    except the tree: same accounts, same capabilities, same /code."""
    base = f"/srv/zendo-smoke/{run_id}"
    return base, f"""
set -euo pipefail
BASE={base}
for u in {UNITS[0]}; do systemctl stop $u 2>/dev/null || true; systemctl reset-failed $u 2>/dev/null || true; done
for p in {CORE_PORT}; do
  if ss -tln | grep -q "127.0.0.1:$p "; then echo "port $p is busy; another smoke run?"; exit 1; fi
done
BROWSER=$(systemctl show -p MainPID --value warroom-browser)
echo "browser PID before: $BROWSER" > /tmp/zendo-smoke-{run_id}.guard
{{ stat -c '%U %a %n' /code/.chats 2>/dev/null || echo "absent /code/.chats"; }} >> /tmp/zendo-smoke-{run_id}.guard
test -d /code/example
install -d -m 0711 /srv/zendo-smoke
rm -rf "$BASE"
install -d -m 0711 "$BASE" "$BASE/bin"
# The throwaway /code, in production's shape since the 2026-12-20 move
# to /data/zendo: the agent owns it setgid 2770 with default ACLs, so
# folders Paul makes by hand and folders agents make stay writable by
# both. .chats deliberately does not exist: making it is the Core's
# job, and a suite that pre-creates it is the fixture that broke 70.
# $BASE itself must sit on the data drive (/srv/zendo-smoke is a bind
# to /data/zendo/.system/smoke), because the disk guard requires the
# throwaway tree, the agent home and /var/tmp on one filesystem.
[ "$(stat -c %d /srv/zendo-smoke)" = "$(stat -c %d /home/cloudroom-agent)" ] || {{ echo "smoke tree and agent home are on different drives; the disk guard would refuse"; exit 1; }}
install -d -m 2770 -o cloudroom-agent -g cloudroom-agent "$BASE/code" "$BASE/code/example"
setfacl -m g:cloudroom-agent:rwx,m::rwx -d -m g:cloudroom-agent:rwx,m::rwx "$BASE/code" "$BASE/code/example"
install -d -m 0700 -o cloudroom-agent -g cloudroom-agent "$BASE/code/grants" "$BASE/cache" "$BASE/tmp"
# One throwaway grant, for the /Volumes guard's live case: taking a grant
# has to leave an agent that can really write there, which no fixture can
# prove about Landlock.
install -d -m 2770 -o cloudroom-agent -g cloudroom-agent "$BASE/code/grants/smoke" "$BASE/code/grants/smoke/storage" "$BASE/code/grants/smoke/storage/Prima"
# Two plain folders beside example, so /code's top level is thick
# enough for the Zendo-share listing proof to mean something (build 75).
# The live case hard-codes this seeded listing as the Mac's side; it
# never copies the Core's answer.
install -d -m 2770 -o cloudroom-agent -g cloudroom-agent "$BASE/code/smoke-share-alpha" "$BASE/code/smoke-share-beta"
install -d -m 1777 "$BASE/var-tmp"
install -d -m 0700 -o cloudroom -g cloudroom "$BASE/state" "$BASE/state/previews"
install -d -m 0711 -o cloudroom -g cloudroom "$BASE/run"
# Production's agent-access setup, same shape and permissions (read
# off warroom 2026-12-20: previews 700 cloudroom, setup.json 600,
# tunnel, agent 1001). Without it the Core never listens on
# /run/cloudroom/mac.sock, so room-cli doesn't exist for agents.
# A Core without its socket isn't production's shape, whatever
# else matches, and the App-absence case needs the agent to be
# able to run room-cli at all.
cat > "$BASE/state/previews/setup.json" <<JSON
{{"host": null, "socket": "/run/cloudroom/preview.sock", "agent_uid": 1001, "tunnel": true}}
JSON
chown cloudroom:cloudroom "$BASE/state/previews/setup.json"; chmod 0600 "$BASE/state/previews/setup.json"
tar -xzf /tmp/zendo-smoke-{run_id}.tar.gz -C "$BASE/bin"
chmod 0711 "$BASE" "$BASE/bin"; chmod 0755 "$BASE/bin/cloudroom"
cat > "$BASE/storage.json" <<JSON
{{"agent_uid": 1001, "agent_gid": 1001, "cache_dir": "$BASE/cache", "cgroup_root": "/sys/fs/cgroup/system.slice/{UNITS[0]}.service/agents"}}
JSON
chmod 0644 "$BASE/storage.json"
# deb-gpu first, so Qwen's wake overlaps the Core's catalogue probes.
WAKE=$(cat /etc/warroom/wake-token)
# Waking isn't ready: on 2026-12-20 the OpenCode case hit deb-gpu
# still booting, got EHOSTUNREACH, and burned its whole timeout.
# Answering isn't staying awake either. The box suspends after about
# twenty minutes without serving a request, and a /v1/models probe
# serves none, so on 2026-12-21 it answered the probe and went to
# sleep a minute later, right before the OpenCode case. One real
# one-token completion is what resets that clock, with a second
# wake in case the box slips away between the probe and the token.
QWEN_UP=""
for attempt in 1 2; do
  curl -s -m 5 -X POST -H "Authorization: Bearer $WAKE" http://127.0.0.1:9860/wake > /dev/null || echo "wake service didn't answer; Qwen cases will say so"
  for i in $(seq 1 72); do curl -s -m 3 -o /dev/null http://192.168.2.121:8081/v1/models && break; sleep 5; done
  if curl -s -m 180 -o /dev/null -H 'Content-Type: application/json' -d '{{"model":"qwen4-35b-abliterated","messages":[{{"role":"user","content":"hi"}}],"max_tokens":1}}' http://192.168.2.121:8081/v1/chat/completions; then QWEN_UP=1; break; fi
  echo "local Qwen didn't serve a token on attempt $attempt; waking it again"
done
[ -n "$QWEN_UP" ] && echo "local Qwen served a token, so its idle clock is fresh" || echo "local Qwen still isn't serving; its cases will fail honestly"
# The binary bind below matters as much as the tree binds: agents find
# room-cli on PATH at /usr/local/bin/room-cli, a symlink to production's
# /usr/local/bin/cloudroom-core-warroom, so without it an isolated agent
# runs production's Core as its CLI. Build 76's absence case caught
# exactly that -- the tested binary says App was removed and exits 2,
# while the agent heard the old binary's app-brief. The bind lives only
# in this unit's mount namespace; production's file isn't touched.
systemd-run --unit={UNITS[0]} --collect \\
  -p User=cloudroom -p Group=cloudroom -p Delegate=yes \\
  -p AmbientCapabilities="CAP_SETUID CAP_SETGID CAP_DAC_READ_SEARCH CAP_KILL" \\
  -p CapabilityBoundingSet="CAP_SETUID CAP_SETGID CAP_DAC_READ_SEARCH CAP_KILL" \\
  -p NoNewPrivileges=yes -p UMask=0077 -p LimitNOFILE=524288 \\
  -p BindPaths="$BASE/code:/code" -p BindPaths="$BASE/run:/run/cloudroom" -p BindPaths="$BASE/tmp:/tmp" -p BindPaths="$BASE/var-tmp:/var/tmp" \\
  -p BindPaths="$BASE/bin/cloudroom:/usr/local/bin/cloudroom-core-warroom" \\
  -E CLOUDROOM_TOKEN={core_token} -E CLOUDROOM_LISTEN=127.0.0.1:{CORE_PORT} \\
  -E CLOUDROOM_STORE=self-hosted -E CLOUDROOM_STATE_DIR="$BASE/state" \\
  -E CLOUDROOM_ACCOUNT_HOME=/home/cloudroom-agent -E CLOUDROOM_LOCAL_HISTORY=1 \\
  -E CLOUDROOM_REPOSITORY=/code/example -E CLOUDROOM_TELEMETRY=false -E DO_NOT_TRACK=1 \\
  -E CLOUDROOM_CODEX_BINARY=/usr/local/bin/codex -E CLOUDROOM_CODEX_HOME=/home/cloudroom-agent/.codex \\
  -E CLOUDROOM_PI_BINARY=/usr/local/bin/pi -E CLOUDROOM_PI_HOME=/home/cloudroom-agent/.pi/agent \\
  -E CLOUDROOM_CODEX_MODEL=gpt-5.6-sol -E CLOUDROOM_PI_PROVIDER=openrouter \\
  -E CLOUDROOM_PI_MODEL=anthropic/claude-sonnet-4.5 \\
  -E CLOUDROOM_STORAGE_POLICY="$BASE/storage.json" \\
  "$BASE/bin/cloudroom"
for i in $(seq 1 90); do curl -s -m 2 -o /dev/null 127.0.0.1:{CORE_PORT}/v1/ready && break; sleep 1; done
echo "core ready probe: $(curl -s -m 5 -o /dev/null -w '%{{http_code}}' 127.0.0.1:{CORE_PORT}/v1/ready) (401 without a token is the healthy answer)"
sleep 2
systemctl is-active {UNITS[0]}
ps -o user=,comm= -p $(systemctl show -p MainPID --value {UNITS[0]})
ls -ld "$BASE/code"; test ! -e "$BASE/code/.chats" && echo ".chats absent, as it should be before the first chat"
test -S "$BASE/run/mac.sock" && echo "agent socket up, so room-cli exists for the agents" || {{ echo "mac.sock missing; agents would have no room-cli"; exit 1; }}
# And it's this tree's room-cli, proved by hash inside the unit's own
# mount namespace rather than assumed from the bind above.
SMOKE_PID=$(systemctl show -p MainPID --value {UNITS[0]})
INSIDE=$(nsenter -t "$SMOKE_PID" -m sha256sum /usr/local/bin/room-cli | cut -d' ' -f1)
MINE=$(sha256sum "$BASE/bin/cloudroom" | cut -d' ' -f1)
[ "$INSIDE" = "$MINE" ] && echo "agents' room-cli is this tree's binary ($MINE)" || {{ echo "agents would run a different room-cli ($INSIDE, not $MINE); refusing to test production by accident"; exit 1; }}
echo SMOKE_UP
"""


def remote_teardown(run_id):
    base = f"/srv/zendo-smoke/{run_id}"
    return f"""
set -uo pipefail
BASE={base}
echo "== smoke tree before cleanup"; ls -la "$BASE/code" 2>/dev/null | head -n 30
for u in {UNITS[0]}; do systemctl stop $u 2>/dev/null || true; done
sleep 2
for u in {UNITS[0]}; do systemctl kill -s SIGKILL $u 2>/dev/null || true; systemctl reset-failed $u 2>/dev/null || true; done
# Only ever this run's own tree, named in full.
case "$BASE" in /srv/zendo-smoke/*) rm -rf "$BASE" ;; *) echo "refusing to remove $BASE"; exit 1 ;; esac
rm -f /tmp/zendo-smoke-{run_id}.tar.gz
# The production checks are enforced, not printed for somebody to
# notice (GLM's seams review, 2026-12-20): a run that flipped
# /code/.chats, restarted Paul's browser, or left a production unit
# down must not produce a proof.
DRIFT=0
BEFORE=$(sed -n 's/^browser PID before: //p' /tmp/zendo-smoke-{run_id}.guard)
AFTER=$(systemctl show -p MainPID --value warroom-browser)
echo "browser PID before/after: $BEFORE/$AFTER"
[ "$BEFORE" = "$AFTER" ] || {{ echo "DRIFT: Paul's browser restarted during the smoke run"; DRIFT=1; }}
CHATS_BEFORE=$(tail -n 1 /tmp/zendo-smoke-{run_id}.guard)
CHATS_AFTER=$({{ stat -c '%U %a %n' /code/.chats 2>/dev/null || echo "absent /code/.chats"; }})
echo "production .chats before/after: $CHATS_BEFORE / $CHATS_AFTER"
[ "$CHATS_BEFORE" = "$CHATS_AFTER" ] || {{ echo "DRIFT: production /code/.chats changed during the smoke run"; DRIFT=1; }}
rm -f /tmp/zendo-smoke-{run_id}.guard
test -d /code/example || {{ echo "DRIFT: production /code/example is gone"; DRIFT=1; }}
systemctl is-active cloudroom warroom-browser || DRIFT=1
ls /srv/zendo-smoke 2>/dev/null | wc -l
[ "$DRIFT" = 0 ] || {{ echo "SMOKE_DRIFT"; exit 1; }}
echo SMOKE_CLEAN
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--keep", action="store_true", help="leave the isolated core up for debugging")
    parser.add_argument("--skip-build", action="store_true")
    parser.add_argument("--only", default="", help="run one live case group by name")
    parser.add_argument("--skip-regressions", action="store_true")
    args = parser.parse_args()

    started = time.time()
    run_id = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(3)
    tree_digest, file_count = digest(ROOT)
    build_id = (ROOT / "gui/apps/desktop/zendo-build.txt").read_text().strip()
    print(f"== smoke {run_id}: build {build_id}, tree {tree_digest[:12]} ({file_count} files)")

    units = [ROOT / "core/install/cloudroom.service",
             ROOT / "server-config/systemd/cloudroom.service"]
    if units[0].read_bytes() != units[1].read_bytes():
        raise SystemExit("the two cloudroom.service copies disagree; the suite never installs the real unit, so nothing else would catch the drift that brings the .chats outage back")
    build(args.skip_build)

    results = []
    if not args.only and not args.skip_build:
        # Before the live cases, because a tree Paul can't install
        # shouldn't spend ten minutes proving how well it runs.
        results.append(installer_build())
        if not results[-1]["passed"]:
            print(json.dumps(results, indent=1))
            raise SystemExit("the installer's own build failed here, so it would have failed on Paul's Mac; no proof")
    if not args.skip_regressions:
        for item in REGRESSIONS:
            print(f"\n== regression: {item['case']}\n   remembers: {item['remembers']}")
            env = dict(os.environ)
            env["PATH"] = f"{Path.home()}/.cargo/bin:{env['PATH']}"
            outcome = run(item["command"], cwd=ROOT / item["cwd"], env=env, check=False, capture=True, timeout=1200)
            tail = (outcome.stdout + outcome.stderr).strip().splitlines()
            print("\n".join(tail[-6:] if outcome.returncode==0 else tail[-60:]))
            # A filter that matches nothing exits 0 in cargo, and a
            # skipped vitest file does too (Sonnet's coverage review).
            # The summary has to show tests actually ran and passed.
            import re as _re
            text = _re.sub(r"\x1b\[[0-9;]*m", "", outcome.stdout + outcome.stderr)
            if item["command"][0] == "cargo":
                ran = bool(_re.search(r"test result: ok\. [1-9]\d* passed; 0 failed; 0 ignored", text))
            else:
                summary = _re.search(r"Tests\s+(.*)", text); ran = bool(summary and _re.search(r"[1-9]\d* passed", summary.group(1)) and "skipped" not in summary.group(1))
            if outcome.returncode == 0 and not ran:
                print(f"the command exited 0 but its summary shows no passing tests; a renamed or skipped test is not a pass")
            ok = outcome.returncode == 0 and ran
            results.append({"case": item["case"], "kind": "regression",
                            "remembers": item["remembers"], "passed": ok})
            if not ok:
                print(json.dumps(results, indent=1))
                raise SystemExit(f"regression failed: {item['case']}")

    # Ship the binary.
    staging = Path(f"/tmp/zendo-smoke-{run_id}")
    staging.mkdir(parents=True, exist_ok=True)
    run(["bash", "-c",
         f"cp {ROOT}/core/target/release/cloudroom {staging}/ && "
         f"tar -czf {staging}.tar.gz -C {staging} ."], timeout=300)
    run(["scp", "-F", str(Path.home() / "workspace/pcai-overlay/ssh-config"),
         f"{staging}.tar.gz", "warroom:/tmp/"], timeout=300)

    core_token = secrets.token_urlsafe(32)
    base, script = remote_setup(run_id, core_token)
    tunnel = None
    live = None
    try:
        ssh(script, timeout=300)
        tunnel = subprocess.Popen(
            SSH + ["-N", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4",
                   "-o", "ExitOnForwardFailure=yes", "-L", f"{CORE_PORT}:127.0.0.1:{CORE_PORT}", "warroom"],
        )
        for _ in range(60):
            probe = subprocess.run(["curl", "-s", "-m", "2", "-o", "/dev/null", f"127.0.0.1:{CORE_PORT}/v1/ready"],
                                   capture_output=True)
            if probe.returncode == 0:
                break
            time.sleep(1)
        else:
            raise SystemExit("the tunnel to the smoke core never came up")

        report = Path(f"/tmp/zendo-smoke-{run_id}-live.json")
        env = dict(os.environ)
        env.update({
            "ZENDO_SMOKE_URL": f"http://127.0.0.1:{CORE_PORT}",
            "ZENDO_SMOKE_TOKEN": core_token,
            "ZENDO_SMOKE_REPORT": str(report),
            "ZENDO_SMOKE_ONLY": args.only,
            "ZENDO_SMOKE_RUN": run_id,
        })
        outcome = run(
            ["./node_modules/.bin/vitest", "run", "--config", "vitest.config.ts",
             "test/smoke/live-smoke.test.ts", "--test-timeout=5400000",
             "--no-file-parallelism"],
            cwd=ROOT / "gui/apps/server", env=env, check=False, timeout=5400,
        )
        if report.exists():
            live = json.loads(report.read_text())
            results.extend(live.get("cases", []))
        if outcome.returncode or not live or not live.get("passed"):
            print(json.dumps(results, indent=1))
            raise SystemExit("the live smoke cases failed; the report above says which")
    finally:
        if tunnel:
            tunnel.terminate()
        # This run's own local staging goes too. Each copy of the Core
        # is 35 MB and /tmp here is a 512 MB tmpfs, so a few runs that
        # left theirs behind filled it and the next run died on ENOSPC
        # before a single case ran.
        import shutil
        shutil.rmtree(staging, ignore_errors=True)
        Path(f"{staging}.tar.gz").unlink(missing_ok=True)
        if args.keep:
            print(f"== --keep: the isolated core is still up at {base} (port {CORE_PORT})")
        else:
            cleaned = ssh(remote_teardown(run_id), check=False, timeout=300)
            if cleaned.returncode:
                raise SystemExit("teardown found production drift or couldn't clean up (above), so this run writes no proof")

    # The tree has to be the one that was tested. An edit during the run
    # invalidates the proof rather than riding along under it.
    after, _ = digest(ROOT)
    if after != tree_digest:
        raise SystemExit("the tree changed while the suite ran, so this proof proves nothing; run it again")
    if args.only or args.skip_regressions or args.skip_build:
        # --skip-build belongs here too: the digest covers source,
        # so stale binaries under new source would otherwise earn a
        # proof for a Core nobody ran (Sonnet's coverage review).
        print("== a partial run doesn't write a proof")
        print(json.dumps(results, indent=1))
        return
    proof = {
        "build": build_id,
        "treeDigest": tree_digest,
        "sourceFiles": file_count,
        "run": run_id,
        "finishedAt": datetime.now(timezone.utc).isoformat(),
        "seconds": round(time.time() - started),
        "core": "isolated Core on warroom as cloudroom/cloudroom-agent, no sidecar anywhere, throwaway /code by mount namespace",
        "gui": "the real GUI server over HTTP, guard and sync included",
        "cases": results,
        "notCovered": (live or {}).get("notCovered", []),
        "cost": (live or {}).get("cost", ""),
    }
    (ROOT / "SMOKE-PROOF.json").write_text(json.dumps(proof, indent=1) + "\n")
    print(f"\n== SMOKE PASSED: {sum(1 for c in results if c['passed'])}/{len(results)} cases "
          f"in {proof['seconds']}s. Proof written for tree {tree_digest[:12]}.")


if __name__ == "__main__":
    main()
