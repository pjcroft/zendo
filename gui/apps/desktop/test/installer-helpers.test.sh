#!/bin/bash
# The build 57 install fault (2026-12-18), as a test that runs anywhere.
#
# Paul's install stopped at step 7/8 saying Zendo was still running. The
# app had quit; its two cloudroom-preview background processes hadn't,
# because they're a LaunchAgent and outliving the app is their job. The
# old check was one pgrep for anything from the bundle, so it couldn't
# tell the app from its helpers and it refused the install.
#
# This extracts the app-process functions out of build-on-mac.sh exactly
# as they ship — the same trick the cleanup functions already use — and
# puts real processes in front of them: a fake bundle with a real Python
# in it, helpers whose parent has exited, an unrelated Python that merely
# mentions cloudroom-preview, and a fake app. The helpers have to get
# stopped, the unrelated Python has to survive, and the app has to make
# the check refuse without anything being signalled.
#
# What this can't do here is run launchctl, osascript, or ditto, so the
# LaunchAgent bootout and the quit itself aren't proven. The macOS
# command lines are, though: the snapshot below is built from client.py's
# own LAUNCHER string, so if that script changes and the installer
# doesn't, this test fails instead of Paul's next install. It also
# carries Paul's exact Studio process from that day, because the first
# version of this test only used ~/Library/Application Support/War Room
# — the folder that turned out not to hold any helpers at all. The real
# one is ~/.gui-cloudroom, and a supervisor that respawns a killed helper
# stands in for launchd's KeepAlive in the last scenarios.
set -u

ROOT=$(cd "$(dirname "$0")/../../../.." && pwd)
TMP=$(mktemp -d "${TMPDIR:-/tmp}/zendo-installer-helpers.XXXXXX")
PIDS=""
failures=0
checks=0

cleanup() {
  for pid in $PIDS; do kill -9 "$pid" 2>/dev/null; done
  rm -rf "$TMP"
}
trap cleanup EXIT

check() { # check <description> <command...>
  description="$1"; shift
  checks=$((checks + 1))
  if "$@"; then
    echo "ok - $description"
  else
    echo "NOT OK - $description" >&2
    failures=$((failures + 1))
  fi
}
alive() { kill -0 "$1" 2>/dev/null; }
dead() { ! alive "$1"; }

sed -n '/^# BEGIN app-process functions/,/^# END app-process functions/p' \
  "$ROOT/build-on-mac.sh" > "$TMP/functions.sh"
if [ ! -s "$TMP/functions.sh" ]; then
  echo "NOT OK - build-on-mac.sh has no app-process functions to extract" >&2
  exit 1
fi
# shellcheck disable=SC1090
. "$TMP/functions.sh"

# Short graces: the installer waits 30/10/5 seconds, a test shouldn't.
export ZENDO_APP_WAIT_SECONDS=2
export ZENDO_HELPER_TERM_SECONDS=1
export ZENDO_HELPER_KILL_SECONDS=3
export ZENDO_HELPER_PAUSE_SECONDS=5
export ZENDO_HELPER_QUIET_SECONDS=1

# ------------------------------------------------- the macOS command lines
# Exact shapes from client.py's launch(), the sync helper's, and Electron.
# The "Application Support/War Room" rows aren't the default — nothing
# runs from Electron's userData — they stay because a custom
# ROOM_DATA_DIR can put spaces in the folder, and the matcher has to
# survive that too.
python3 - "$ROOT" "$TMP/snapshot.txt" <<'PYEOF'
import ast, os, sys
from pathlib import Path

root, out = Path(sys.argv[1]), Path(sys.argv[2])
tree = ast.parse((root / "core/src/preview/client.py").read_text())
launcher = next(ast.literal_eval(node.value) for node in tree.body
                if isinstance(node, ast.Assign)
                and getattr(node.targets[0], "id", "") == "LAUNCHER")
uid = os.getuid()
bundle = "/Applications/Zendo.app/Contents"
war = "/Applications/War Room.app/Contents"
assets = "/Resources/app.asar.unpacked/node_modules/room-runtime/server/dist/assets"
data = "/Users/paul/Library/Application Support/War Room"
preview, sync = f"{data}/cloudroom-preview", f"{data}/cloudroom-sync"
python = f"{bundle}{assets}/python/bin/python3"
rows = [
    # The two processes that refused Paul's install: the Electron-as-Node
    # launcher launchd started, and the Python it spawned.
    (uid, 900001, 1, "S", f"{bundle}/MacOS/Zendo -e {launcher} {python} -B -E -s {preview}/client.py run {preview}"),
    (uid, 900002, 900001, "S", f"{python} -B -E -s {preview}/client.py run {preview}"),
    # The sync helper is the same fault waiting for its turn.
    (uid, 900003, 1, "S", f"{python} -B -E -s {sync}/client.py run {sync}"),
    # The Rust helper trial, and a helper left over from War Room.app.
    (uid, 900004, 1, "S", f"{bundle}{assets}/cloudroom-core/cloudroom helper run {preview}"),
    (uid, 900005, 1, "S", f"{war}{assets}/python/bin/python3 -B -E -s {preview}/client.py run {preview}"),
    # The app, in the shapes that must keep refusing: main, an Electron
    # helper, the local server a crash could leave behind, and a bundled
    # Python doing something that isn't a helper's `run`.
    (uid, 900006, 1, "S", f"{bundle}/MacOS/Zendo"),
    (uid, 900007, 900006, "S", f"{bundle}/Frameworks/Zendo Helper (Renderer).app/Contents/MacOS/Zendo Helper (Renderer) --type=renderer"),
    (uid, 900008, 1, "S", f"{bundle}/MacOS/Zendo {bundle}/Resources/app.asar.unpacked/node_modules/room-runtime/server/dist/index.js"),
    (uid, 900009, 1, "S", f"{python} -B -E -s {preview}/client.py configure {preview} --connection {data}/cloudroom.json"),
    # Not ours to touch: an unrelated Python that mentions the helper, a
    # helper-shaped process belonging to another user, and a zombie.
    (uid, 900010, 1, "S", f"/opt/homebrew/bin/python3 {preview}/client.py run {preview}"),
    (uid + 1, 900011, 1, "S", f"{python} -B -E -s {preview}/client.py run {preview}"),
    (uid, 900012, 1, "Z", f"{python} -B -E -s {preview}/client.py run {preview}"),
    (uid, 900013, 1, "S", "/usr/bin/python3 -c import time; time.sleep(60) cloudroom-preview"),
]
# Paul's actual Studio, 2026-12-18. This exact line is the process that
# refused build 57, and its folder is the one that got misquoted in chat.
real = "/Users/paulcroft/.gui-cloudroom"
rows += [
    (uid, 900014, 1, "S", "/Applications/Zendo.app/Contents/Resources/app.asar.unpacked/node_modules/room-runtime/server/dist/assets/python/bin/python3 -B -E -s /Users/paulcroft/.gui-cloudroom/cloudroom-preview/client.py run /Users/paulcroft/.gui-cloudroom/cloudroom-preview"),
    (uid, 900015, 1, "S", f"{bundle}/MacOS/Zendo -e {launcher} {python} -B -E -s {real}/cloudroom-preview/client.py run {real}/cloudroom-preview"),
    (uid, 900016, 1, "S", f"{python} -B -E -s {real}/cloudroom-sync/client.py run {real}/cloudroom-sync"),
    (uid, 900017, 1, "S", f"{bundle}{assets}/cloudroom-core/cloudroom helper run {real}/cloudroom-preview"),
    # A dev data dir and a helper left by a build tree: the folder comes
    # from the process, so neither needs the script to know about it.
    (uid, 900018, 1, "S", f"{python} -B -E -s /Users/paulcroft/.gui-cloudroom-dev/src-bb-9039de53a76a/cloudroom-preview/client.py run /Users/paulcroft/.gui-cloudroom-dev/src-bb-9039de53a76a/cloudroom-preview"),
    # Close, but not a helper this script may touch: client.py in one
    # folder running another, extra arguments after `run`, and a parked
    # account's folder. All three count as the app, so it refuses.
    (uid, 900019, 1, "S", f"{python} -B -E -s {real}/cloudroom-preview/client.py run {real}/cloudroom-sync"),
    (uid, 900020, 1, "S", f"{python} -B -E -s {real}/cloudroom-preview/client.py run {real}/cloudroom-preview --extra"),
    (uid, 900021, 1, "S", f"{python} -B -E -s {real}/cloudroom-preview-3f2a1b4c-0000-4000-8000-000000000000/client.py run {real}/cloudroom-preview-3f2a1b4c-0000-4000-8000-000000000000"),
]
out.write_text("".join(f"{u} {p} {pp} {s} {c}\n" for u, p, pp, s, c in rows))
PYEOF

classified=$(ZENDO_PS_SNAPSHOT="$TMP/snapshot.txt" zendo_app_processes classify)
kind_of() { printf '%s\n' "$classified" | awk -F'\t' -v pid="$1" '$2 == pid { print $1 }'; }
expect_kind() { [ "$(kind_of "$1")" = "$2" ]; }

check "the preview launcher is a helper, not the app" expect_kind 900001 preview
check "the preview Python is a helper" expect_kind 900002 preview
check "the sync helper is a helper too" expect_kind 900003 sync
check "the Rust helper is a helper" expect_kind 900004 preview
check "a War Room.app helper still counts" expect_kind 900005 preview
check "the main process is the app" expect_kind 900006 app
check "an Electron helper is the app" expect_kind 900007 app
check "a leftover local server is the app" expect_kind 900008 app
check "a bundled Python that isn't running a helper is the app" expect_kind 900009 app
check "an unrelated Python is ignored" expect_kind 900010 ""
check "another user's process is ignored" expect_kind 900011 ""
check "a zombie doesn't block an install" expect_kind 900012 ""
check "a Python that merely mentions cloudroom-preview is ignored" expect_kind 900013 ""
check "Paul's exact Studio preview process is a helper" expect_kind 900014 preview
check "its launcher at the real path is a helper" expect_kind 900015 preview
check "the real sync helper is a helper" expect_kind 900016 sync
check "the Rust helper at the real path is a helper" expect_kind 900017 preview
check "a dev data dir's helper still counts" expect_kind 900018 preview
check "client.py running another folder is not touched" expect_kind 900019 app
check "extra arguments after run are not a helper" expect_kind 900020 app
check "a parked account's folder is not a helper" expect_kind 900021 app
folder_of() { printf '%s\n' "$classified" | awk -F'\t' -v pid="$1" '$2 == pid { print $3 }'; }
check "the folder comes from the process, not a guess" [ "$(folder_of 900014)" = "/Users/paulcroft/.gui-cloudroom/cloudroom-preview" ]
check "and so does the sync folder" [ "$(folder_of 900016)" = "/Users/paulcroft/.gui-cloudroom/cloudroom-sync" ]
check "spaces survive the folder extraction too" [ "$(folder_of 900002)" = "/Users/paul/Library/Application Support/War Room/cloudroom-preview" ]

# ------------------------------------------------------- real processes
# Never on a machine with a real Zendo or real helpers on it: the check
# under test stops helpers for real, and a test has no business doing that
# to Paul's Mac. The snapshot above still runs there.
if [ -n "$(zendo_app_processes classify)" ]; then
  echo "skip - this machine has a real Zendo bundle process on it, so the real-process half didn't run"
else
BUNDLE="$TMP/Applications/Zendo.app/Contents"
PYTHON="$BUNDLE/Resources/app.asar.unpacked/node_modules/room-runtime/server/dist/assets/python/bin/python3"
DATA="$TMP/.gui-cloudroom"
mkdir -p "$(dirname "$PYTHON")" "$BUNDLE/MacOS" "$DATA/cloudroom-preview" "$DATA/cloudroom-sync"
ln -s "$(command -v python3)" "$PYTHON"
cp "$(command -v sleep)" "$BUNDLE/MacOS/Zendo"

# A helper that records being asked to pause and then doesn't stop, which
# is the case the signal ladder exists for. The sync one also ignores
# SIGTERM, so only the hard kill after the grace period ends it.
for folder in "$DATA/cloudroom-preview" "$DATA/cloudroom-sync"; do
  cat > "$folder/client.py" <<'PYEOF'
import signal, sys, time
from pathlib import Path
command, folder = sys.argv[1], sys.argv[2]
if command in ("pause", "stop"):
    (Path(folder) / "pause-asked").write_text(command)
    sys.exit(1)
if folder.endswith("cloudroom-sync"):
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
while True:
    time.sleep(0.1)
PYEOF
done

# Starts a process and exits, so the child's parent is genuinely gone the
# way launchd's helpers outlive the app that configured them.
spawn_orphan() {
  python3 -c 'import subprocess, sys; print(subprocess.Popen(sys.argv[1:], start_new_session=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).pid)' "$@"
}
start_helper() { # start_helper <cloudroom-preview|cloudroom-sync>
  spawn_orphan "$PYTHON" -B -E -s "$DATA/$1/client.py" run "$DATA/$1"
}
settle() { sleep 0.5; }

unrelated=$(spawn_orphan "$(command -v python3)" -c 'import time; time.sleep(120)' \
  "$DATA/cloudroom-preview/client.py" run "$DATA/cloudroom-preview")
PIDS="$PIDS $unrelated"

# The app is open: refuse, and don't signal anything at all.
app=$(spawn_orphan "$BUNDLE/MacOS/Zendo" 120)
helper=$(start_helper cloudroom-preview)
PIDS="$PIDS $app $helper"
settle
output=$(zendo_app_processes ensure-stopped 2>&1); status=$?
check "a running app makes the installer refuse" [ "$status" = 3 ]
check "the refusal names the app process" sh -c 'case "$1" in *"$2"*) exit 0;; *) exit 1;; esac' _ "$output" "$BUNDLE/MacOS/Zendo 120"
check "the app wasn't signalled" alive "$app"
check "the helper wasn't signalled either, while the app was open" alive "$helper"
check "the unrelated Python wasn't touched" alive "$unrelated"

# Paul quits the app; the helpers stay, as designed. Now the installer
# should clean up after itself and carry on.
kill -9 "$app" 2>/dev/null
sync_helper=$(start_helper cloudroom-sync)
PIDS="$PIDS $sync_helper"
settle
output=$(zendo_app_processes ensure-stopped 2>&1); status=$?
check "leftover helpers alone don't block the install" [ "$status" = 0 ]
check "it says what it did, in one line" sh -c '[ "$(printf "%s\n" "$1" | grep -c .)" = 1 ] && case "$1" in *"already quit, so I stopped its 2 leftover background helper processes"*) exit 0;; *) exit 1;; esac' _ "$output"
check "the preview helper was asked to pause first" sh -c '[ "$(cat "$1")" = pause ]' _ "$DATA/cloudroom-preview/pause-asked"
check "the sync helper was asked to stop first" sh -c '[ "$(cat "$1")" = stop ]' _ "$DATA/cloudroom-sync/pause-asked"
check "the preview helper is gone" dead "$helper"
check "the helper that ignored SIGTERM got the hard kill" dead "$sync_helper"
check "the unrelated Python is still running" alive "$unrelated"

# Nothing left: the quiet path stays quiet.
output=$(zendo_app_processes ensure-stopped 2>&1); status=$?
check "a clean Mac passes" [ "$status" = 0 ]
check "and says only that the app isn't running" [ "$output" = "Zendo and War Room are not running." ]

# A custom data dir with spaces in it, as a real process this time. The
# default has none, but ROOM_DATA_DIR can do this and ps doesn't quote.
SPACED="$TMP/Library/Application Support/War Room/cloudroom-preview"
mkdir -p "$SPACED"
cat > "$SPACED/client.py" <<'PYEOF'
import sys, time
from pathlib import Path
if sys.argv[1] in ("pause", "stop"):
    (Path(sys.argv[2]) / "pause-asked").write_text(sys.argv[1]); sys.exit(1)
while True:
    time.sleep(0.1)
PYEOF
spaced=$(spawn_orphan "$PYTHON" -B -E -s "$SPACED/client.py" run "$SPACED")
PIDS="$PIDS $spaced"
settle
output=$(zendo_app_processes ensure-stopped 2>&1); status=$?
check "a helper in a folder with spaces doesn't block the install" [ "$status" = 0 ]
check "it was paused at its own spaced folder, not a guessed one" sh -c '[ "$(cat "$1")" = pause ]' _ "$SPACED/pause-asked"
check "and it's gone" dead "$spaced"

# launchd, near enough: a supervisor that respawns the preview helper
# 0.8s after it dies (the real ThrottleInterval is five seconds) unless a
# pause has booted it out. This is the fault a plain kill can't fix, and
# the reason the installer watches a quiet window instead of believing
# the first clean ps. The bundled Python's path is baked into the file
# rather than passed as an argument, or the supervisor's own command line
# would mention the bundle and count as the app.
cat > "$TMP/keepalive.py" <<PYEOF
import subprocess, sys, time
from pathlib import Path
folder = Path(sys.argv[1])
gone = lambda: (folder / "booted-out").exists() or (folder / "test-stop").exists()
while not gone():
    child = subprocess.Popen(["$PYTHON", "-B", "-E", "-s", str(folder / "client.py"), "run", str(folder)],
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    while child.poll() is None:
        if gone():
            child.kill()
            sys.exit(0)
        time.sleep(0.05)
    if gone():
        break
    time.sleep(0.8)
PYEOF

# The first pause fails, so the kill gets undone; the second pause boots
# the agent out properly. The installer should notice the revival, stop
# it again the right way, and carry on.
rm -f "$DATA/cloudroom-preview/booted-out" "$DATA/cloudroom-preview/test-stop" "$DATA/cloudroom-preview/pauses"
cat > "$DATA/cloudroom-preview/client.py" <<'PYEOF'
import sys, time
from pathlib import Path
folder = Path(sys.argv[2])
if sys.argv[1] in ("pause", "stop"):
    count = int((folder / "pauses").read_text() or 0) + 1 if (folder / "pauses").exists() else 1
    (folder / "pauses").write_text(str(count))
    if count < 2:
        sys.exit(1)
    (folder / "booted-out").write_text("yes")
    sys.exit(0)
while True:
    time.sleep(0.1)
PYEOF
supervisor=$(spawn_orphan "$(command -v python3)" "$TMP/keepalive.py" "$DATA/cloudroom-preview")
PIDS="$PIDS $supervisor"
settle
output=$(ZENDO_HELPER_QUIET_SECONDS=2 zendo_app_processes ensure-stopped 2>&1); status=$?
check "a helper launchd revives once doesn't block the install" [ "$status" = 0 ]
check "it took the second pause to boot it out" sh -c '[ "$(cat "$1")" = 2 ]' _ "$DATA/cloudroom-preview/pauses"
check "nothing from the bundle is left afterwards" [ -z "$(zendo_app_processes classify)" ]
check "the unrelated Python survived the revival too" alive "$unrelated"

# Now the pause never works, so every kill comes back. This must be a
# plain refusal — carrying on would swap the bundle underneath a helper
# that's still running from it.
rm -f "$DATA/cloudroom-preview/booted-out" "$DATA/cloudroom-preview/test-stop" "$DATA/cloudroom-preview/pauses"
cat > "$DATA/cloudroom-preview/client.py" <<'PYEOF'
import sys, time
from pathlib import Path
folder = Path(sys.argv[2])
if sys.argv[1] in ("pause", "stop"):
    count = int((folder / "pauses").read_text() or 0) + 1 if (folder / "pauses").exists() else 1
    (folder / "pauses").write_text(str(count))
    sys.exit(1)
while True:
    time.sleep(0.1)
PYEOF
supervisor=$(spawn_orphan "$(command -v python3)" "$TMP/keepalive.py" "$DATA/cloudroom-preview")
PIDS="$PIDS $supervisor"
settle
output=$(ZENDO_HELPER_QUIET_SECONDS=2 zendo_app_processes ensure-stopped 2>&1); status=$?
check "a helper that keeps coming back refuses the install" [ "$status" = 4 ]
check "and it says so plainly, with launchd named" sh -c 'case "$1" in *"kept coming back"*"launchd"*) exit 0;; *) exit 1;; esac' _ "$output"
check "it didn't pretend the helper was gone" [ -n "$(zendo_app_processes classify)" ]
check "the unrelated Python still wasn't touched" alive "$unrelated"
touch "$DATA/cloudroom-preview/test-stop"
sleep 1
check "the test's own helpers are gone at the end" [ -z "$(zendo_app_processes classify)" ]

fi

if [ "$failures" -gt 0 ]; then
  echo "$failures installer-helper check(s) failed" >&2
  exit 1
fi
echo "installer helpers: all $checks checks passed"
