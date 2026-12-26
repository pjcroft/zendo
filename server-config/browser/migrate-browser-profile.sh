#!/bin/bash
# migrate-browser-profile.sh — adopt the improvised Chrome as THE core
# browser. STAGED, NOT RUN: Paul picks the moment, because he is logged
# in to a customer dashboard in that profile right now.
#
# What Paul loses and when, exactly:
#   The one unavoidable step is a graceful Chrome restart (about ten
#   seconds), because systemd can't supervise a Chrome it didn't start
#   and two Chromes can't share a profile. The profile directory itself
#   moves whole — cookies, Local State (the key they decrypt with),
#   saved session, everything — so a "remember me" / persistent login
#   survives and his tabs come back (--restore-last-session). A login
#   that lives only in a session cookie does NOT survive any Chrome
#   restart, this one included: he'd sign in to that dashboard once
#   more, through the live view, and then it's in the real browser for
#   good. We can't tell which kind Everest uses without touching his
#   cookies, so the safe moment is whenever he's done with the dashboard
#   for now, or doesn't mind one re-login.
#   Nothing else is lost. The Dec 13 profile moves aside whole, the
#   merged bookmarks go in, and Bookmarks and Preferences are both
#   backed up before anything edits them.
#
# The build 57 audit rewrote the safety side of this script, because the
# first version could move a live profile and wipe Preferences:
#   - Chrome is found by its processes, not by whether CDP answers. A
#     wedged CDP used to skip the quit entirely, and `mv` of an open
#     profile directory succeeds while Chrome keeps writing to it.
#   - Preferences that won't parse stop the run before anything moves.
#     The old fallback turned an unreadable file into {} and wrote that
#     over Paul's real preferences, with no backup.
#   - The unit is runtime-masked while the profile moves. The polkit rule
#     lets cloudroom-agent start warroom-browser, so a plain stop left a
#     real window where an agent could start Chrome mid-move.
#   - A failed run resumes. The timestamp lives in a state file outside
#     the agent's home, every step recognises work already done, and the
#     original backups are never overwritten by a rerun.
#   - The profile has to look populated — Local State, parseable
#     Preferences, cookies or bookmarks — before it's adopted as Paul's.
# Regenerate Bookmarks.merged with the current merge-bookmarks.py first:
# the earlier one dropped the "synced" (mobile) root, and this script
# can't tell an empty mobile root from a lost one.
#
# Usage, on warroom as root, at Paul's word:
#   sudo bash migrate-browser-profile.sh /path/to/Bookmarks.merged
set -euo pipefail
MERGED="${1:?usage: migrate-browser-profile.sh <Bookmarks.merged>}"
HOME_DIR="${WARROOM_BROWSER_HOME:-/home/cloudroom-agent}"
STATE_DIR="${WARROOM_BROWSER_STATE_DIR:-/var/lib/warroom-browser-migration}"
AGENT_USER="${WARROOM_BROWSER_USER:-cloudroom-agent}"
AGENT_GROUP="${WARROOM_BROWSER_GROUP:-$AGENT_USER}"
CDP="${WARROOM_BROWSER_CDP:-http://127.0.0.1:9222}"
QUIT_TIMEOUT="${WARROOM_BROWSER_QUIT_TIMEOUT:-30}"
CDP_TIMEOUT="${WARROOM_BROWSER_CDP_TIMEOUT:-20}"
UNIT=warroom-browser.service
LIVE="$HOME_DIR/.warroom/chrome-profile"
CANON="$HOME_DIR/.warroom-browser-profile"
STATE="$STATE_DIR/state"

fail() {
  echo "$*" >&2
  # A refusal after the state lands gets the same resume and rollback
  # directions an unexpected error does; the ERR trap alone wouldn't fire.
  if [ -f "$STATE" ] && type on_error >/dev/null 2>&1; then on_error; fi
  exit 1
}

mkdir -p "$STATE_DIR"
# Two runs at once would race the moves; the second waits, then sees the
# finished (or failed) state for itself.
exec 9>"$STATE_DIR/lock"
flock 9

if [ -f "$STATE" ]; then
  STAMP=$(cat "$STATE")
  # Only a timestamp this script could have written. Every path below is
  # derived from known roots and this stamp, never read from the file.
  [[ "$STAMP" =~ ^[0-9]{8}-[0-9]{6}$ ]] || fail "the migration state at $STATE doesn't look like a timestamp this script wrote; nothing was touched. Look at it by hand."
  echo "resuming the migration that started at $STAMP…"
else
  STAMP=$(date +%Y%m%d-%H%M%S)
fi
OLD="$CANON.pre-b57-$STAMP"
BOOKMARKS_BACKUP_NAME="Bookmarks.pre-merge-$STAMP"
PREFERENCES_BACKUP_NAME="Preferences.pre-b57-$STAMP"

# Whatever goes wrong from here, say where things stand and that rerunning
# is the way forward. The state file is what makes that true.
on_error() {
  echo "" >&2
  echo "The migration didn't finish. Nothing here needs hand-repair first:" >&2
  echo "  rerun this same command and it resumes from $STATE (started $STAMP)." >&2
  echo "  Dec 13 profile: $OLD" >&2
  echo "  backups, once made: $CANON/Default/$BOOKMARKS_BACKUP_NAME and $CANON/Default/$PREFERENCES_BACKUP_NAME" >&2
  echo "  If $UNIT was masked for the move it stays masked until a run reaches the start," >&2
  echo "  so no agent can start Chrome on a half-moved profile meanwhile." >&2
  echo "  To roll back by hand instead: stop and mask $UNIT, move $CANON aside, move $OLD" >&2
  echo "  back to $CANON, delete $STATE, then unmask and start the unit." >&2
}
trap on_error ERR

# ---- validate everything before touching Chrome ----
[ -f "$MERGED" ] || fail "no merged bookmarks at $MERGED"
python3 - "$MERGED" <<'PY'
import json, sys
path = sys.argv[1]
try:
    data = json.load(open(path))
except Exception as error:
    sys.exit(f"the merged bookmarks at {path} don't parse ({error}); nothing was touched")
roots = data.get("roots") if isinstance(data, dict) else None
if not isinstance(roots, dict):
    sys.exit(f"the merged bookmarks at {path} have no roots; nothing was touched")
for key in ("bookmark_bar", "other", "synced"):
    root = roots.get(key)
    if root is not None and not (isinstance(root, dict) and isinstance(root.get("children", []), list)):
        sys.exit(f"the merged bookmarks' {key} root isn't a folder; nothing was touched")
if not (isinstance(roots.get("bookmark_bar"), dict) and roots["bookmark_bar"].get("children")):
    sys.exit("the merged bookmarks bar is empty, so that file isn't Paul's bookmarks; nothing was touched")
PY

# Which directory holds the profile being adopted, in each state a run or
# a rerun can find. All three at once is a shape this script never makes.
if [ -d "$LIVE" ] && [ -d "$CANON" ] && [ -e "$OLD" ]; then
  fail "the improvised profile, the canonical one and $OLD all exist at once, which this script never leaves behind. Nothing was touched; look by hand."
fi
if [ -d "$LIVE" ]; then
  PROFILE="$LIVE"
elif [ -f "$STATE" ] && [ -d "$CANON" ]; then
  PROFILE="$CANON"
else
  fail "the improvised profile $LIVE isn't there and no migration is in progress — already migrated? Nothing was touched."
fi

validate_profile() {
  python3 - "$1" <<'PY'
import json, os, sys
profile = sys.argv[1]
def refuse(why):
    sys.exit(f"{profile} {why}; nothing was moved")
local_state = os.path.join(profile, "Local State")
if not (os.path.isfile(local_state) and os.path.getsize(local_state) > 0):
    refuse("has no Local State, so it isn't a populated Chrome profile (cookies wouldn't decrypt without it)")
preferences = os.path.join(profile, "Default", "Preferences")
try:
    data = json.load(open(preferences))
except FileNotFoundError:
    refuse("has no Default/Preferences, so it isn't a populated Chrome profile")
except Exception as error:
    refuse(f"has Default/Preferences that won't parse ({error}), and this script won't write over preferences it can't read")
if not isinstance(data, dict) or not data:
    refuse("has empty or wrongly shaped Default/Preferences")
signs = ["Default/Network/Cookies", "Default/Cookies", "Default/Bookmarks", "Default/History"]
if not any(os.path.isfile(os.path.join(profile, sign)) and os.path.getsize(os.path.join(profile, sign)) > 0 for sign in signs):
    refuse("has no cookies, bookmarks or history, so it looks like a fresh profile rather than Paul's")
PY
}
validate_profile "$PROFILE"

# ---- close Chrome by process, whatever CDP says ----
# Pids whose --user-data-dir is one of the two profiles. "main" excludes
# Chrome's --type= children, because SIGTERM to the main process is the
# graceful path Chrome takes on logout, and it writes cookies and
# session state itself. Never kill -9 a profile we mean to keep.
chrome_pids() {
  python3 - "$1" "$LIVE" "$CANON" <<'PY'
import os, sys
want_main = sys.argv[1] == "main"
dirs = {os.path.normpath(d) for d in sys.argv[2:]}
for entry in os.listdir("/proc"):
    if not entry.isdigit() or int(entry) == os.getpid():
        continue
    try:
        raw = open(f"/proc/{entry}/cmdline", "rb").read()
    except OSError:
        continue
    args = [a.decode("utf-8", "replace") for a in raw.split(b"\0") if a]
    profile = None
    for i, arg in enumerate(args):
        if arg.startswith("--user-data-dir="):
            profile = arg.split("=", 1)[1]
        elif arg == "--user-data-dir" and i + 1 < len(args):
            profile = args[i + 1]
    if profile is None or os.path.normpath(profile) not in dirs:
        continue
    if want_main and any(a.startswith("--type=") for a in args):
        continue
    print(entry)
PY
}

# Stop, then mask, before anything moves. The polkit rule lets the agent
# user start this unit, which is the whole point of that rule on an
# ordinary day and exactly the wrong thing mid-move.
systemctl stop "$UNIT"
systemctl mask --runtime "$UNIT"

if [ -n "$(chrome_pids all)" ]; then
  MAINS=$(chrome_pids main)
  echo "closing Chrome gracefully (pids ${MAINS:-$(chrome_pids all)})…"
  # shellcheck disable=SC2086
  kill -TERM ${MAINS:-$(chrome_pids all)} 2>/dev/null || true
  DEADLINE=$((SECONDS + QUIT_TIMEOUT))
  while [ -n "$(chrome_pids all)" ]; do
    if [ "$SECONDS" -ge "$DEADLINE" ]; then
      fail "Chrome wouldn't close within ${QUIT_TIMEOUT}s (pids $(chrome_pids all | tr '\n' ' ')), so nothing was moved. The unit stays masked; close Chrome or find out why it's wedged, then rerun."
    fi
    sleep 0.5
  done
fi
# Chrome wrote its final state on the way out; that's the copy that has
# to parse, not the one from before the quit.
validate_profile "$PROFILE"

# The state lands before the first move, so a crash after this point is a
# rerun rather than a puzzle.
if [ ! -f "$STATE" ]; then
  printf '%s\n' "$STAMP" > "$STATE.tmp"
  mv "$STATE.tmp" "$STATE"
fi

# ---- the moves, each one recognising itself already done ----
if [ -d "$LIVE" ]; then
  if [ -d "$CANON" ]; then
    [ ! -e "$OLD" ] || fail "$OLD already exists while both profiles are still in place; nothing was moved. Look by hand."
    mv "$CANON" "$OLD"
  fi
  mv "$LIVE" "$CANON"
fi
[ -d "$CANON" ] || fail "there's no profile at $CANON to finish migrating; rerunning won't invent one, so look by hand."

# ---- bookmarks and preferences, originals backed up once ----
if [ ! -f "$STATE_DIR/bookmarks-installed" ]; then
  if [ -f "$CANON/Default/Bookmarks" ] && [ ! -e "$CANON/Default/$BOOKMARKS_BACKUP_NAME" ]; then
    cp -p "$CANON/Default/Bookmarks" "$CANON/Default/$BOOKMARKS_BACKUP_NAME"
  fi
  install -m 600 -o "$AGENT_USER" -g "$AGENT_GROUP" "$MERGED" "$CANON/Default/Bookmarks"
  touch "$STATE_DIR/bookmarks-installed"
fi
if [ ! -e "$CANON/Default/$PREFERENCES_BACKUP_NAME" ]; then
  cp -p "$CANON/Default/Preferences" "$CANON/Default/$PREFERENCES_BACKUP_NAME"
fi
python3 - "$CANON/Default/Preferences" <<'PY'
import json, os, stat, sys, tempfile
path = sys.argv[1]
try:
    data = json.load(open(path))
except Exception as error:
    sys.exit(f"{path} won't parse ({error}); it hasn't been changed, and the backup beside it is the original")
if not isinstance(data, dict):
    sys.exit(f"{path} isn't a JSON object; it hasn't been changed")
data.setdefault("bookmark_bar", {})["show_on_all_tabs"] = True
data.setdefault("session", {})["restore_on_startup"] = 1  # continue where he left off
data.setdefault("profile", {})["exit_type"] = "Normal"
# Same directory, then replace: a crash mid-write leaves the old file or
# the new one, never half of each.
handle, temporary = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".Preferences.")
try:
    with os.fdopen(handle, "w") as out:
        json.dump(data, out)
        out.flush()
        os.fsync(out.fileno())
    os.chmod(temporary, stat.S_IMODE(os.stat(path).st_mode))
    os.replace(temporary, path)
except BaseException:
    if os.path.exists(temporary):
        os.unlink(temporary)
    raise
PY
chown -R "$AGENT_USER:$AGENT_GROUP" "$CANON"
rm -f "$CANON/SingletonLock" "$CANON/SingletonCookie" "$CANON/SingletonSocket"

# ---- the real service, verified through CDP before we call it done ----
systemctl unmask --runtime "$UNIT"
systemctl start "$UNIT"
DEADLINE=$((SECONDS + CDP_TIMEOUT))
until curl -fsS -m 3 "$CDP/json/version" >/dev/null 2>&1; do
  if [ "$SECONDS" -ge "$DEADLINE" ]; then
    fail "$UNIT started but CDP at $CDP didn't answer within ${CDP_TIMEOUT}s. The profile is in place and the state is kept, so rerunning this command stops the unit, rechecks everything and starts it again."
  fi
  sleep 0.5
done
curl -fsS -m 3 "$CDP/json/list" | python3 -c "
import json,sys
tabs=[t for t in json.load(sys.stdin) if t['type']=='page']
print('core browser up under systemd, tabs restored:', len(tabs))
for t in tabs: print(' -', t.get('title') or t['url'])"

# Only a verified browser clears the state.
rm -f "$STATE" "$STATE_DIR/bookmarks-installed"
trap - ERR
if [ -e "$OLD" ]; then
  echo "Done. Old Dec 13 profile: $OLD (delete it once Paul's happy)."
else
  echo "Done. There was no Dec 13 profile to move aside."
fi
