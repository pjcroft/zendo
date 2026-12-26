#!/bin/bash
# The migration script against temporary directories, a fake systemctl and
# curl, and a fake Chrome process. It never touches a real profile: every
# path the script uses is overridden into a scratch folder, and the fakes
# sit first on PATH.
#
#   bash server-config/browser/test-migrate-browser-profile.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(mktemp -d)
trap 'rm -rf "$ROOT"; kill $(jobs -p) 2>/dev/null' EXIT
FAILURES=0
check() { # check <name> <command...>
  local name=$1; shift
  if "$@" >/dev/null 2>&1; then echo "ok   $name"; else echo "FAIL $name"; FAILURES=$((FAILURES + 1)); fi
}
contains() { grep -q -- "$2" "$1"; }

# ---- the fakes ----
BIN="$ROOT/bin"; mkdir -p "$BIN"
cat > "$BIN/systemctl" <<'FAKE'
#!/bin/bash
echo "systemctl $*" >> "$FAKE_LOG"
exit 0
FAKE
cat > "$BIN/curl" <<'FAKE'
#!/bin/bash
# CDP answers only when the test says so, which is the whole point: the
# old script skipped closing Chrome whenever this didn't answer.
[ -f "$FAKE_CDP_UP" ] || exit 7
case "$*" in
  *json/version*) echo '{"Browser":"Chrome/fake"}' ;;
  *json/list*) echo '[{"type":"page","title":"Everest","url":"https://example.test/"}]' ;;
esac
FAKE
cat > "$ROOT/fake-chrome.py" <<'FAKE'
import signal, sys, time
# A real Chrome writes its session on SIGTERM. This one leaves a marker, so
# the test can prove it was closed gracefully rather than moved while live.
def close(signum, frame):
    open(sys.argv[1], "w").write("closed gracefully\n")
    sys.exit(0)
signal.signal(signal.SIGTERM, close)
while True:
    time.sleep(0.1)
FAKE
chmod +x "$BIN/systemctl" "$BIN/curl"

setup() { # a fresh home, state dir, log and merged bookmarks
  CASE="$ROOT/$1"; HOME_DIR="$CASE/home"; STATE_DIR="$CASE/state"
  LIVE="$HOME_DIR/.warroom/chrome-profile"; CANON="$HOME_DIR/.warroom-browser-profile"
  FAKE_LOG="$CASE/systemctl.log"; FAKE_CDP_UP="$CASE/cdp-up"; MERGED="$CASE/Bookmarks.merged"
  mkdir -p "$LIVE/Default/Network" "$CANON/Default"
  echo '{"os_crypt":{"encrypted_key":"x"}}' > "$LIVE/Local State"
  echo '{"profile":{"name":"Paul"},"extensions":{"settings":{"keep":"me"}}}' > "$LIVE/Default/Preferences"
  echo 'cookies' > "$LIVE/Default/Network/Cookies"
  echo '{"roots":{"bookmark_bar":{"children":[{"type":"url","name":"Old","url":"https://old.test/"}],"name":"Bookmarks bar","type":"folder"}},"version":1}' > "$LIVE/Default/Bookmarks"
  echo 'dec13' > "$CANON/Default/Preferences"
  cat > "$MERGED" <<'JSON'
{"roots": {
  "bookmark_bar": {"children": [{"type":"url","name":"Merged","url":"https://merged.test/"}], "name":"Bookmarks bar","type":"folder"},
  "other": {"children": [], "name":"Other bookmarks","type":"folder"},
  "synced": {"children": [{"type":"url","name":"Mobile","url":"https://mobile.test/"}], "name":"Mobile bookmarks","type":"folder"}
}, "version": 1}
JSON
  : > "$FAKE_LOG"
}
run_migration() {
  PATH="$BIN:$PATH" FAKE_LOG="$FAKE_LOG" FAKE_CDP_UP="$FAKE_CDP_UP" \
  WARROOM_BROWSER_HOME="$HOME_DIR" WARROOM_BROWSER_STATE_DIR="$STATE_DIR" \
  WARROOM_BROWSER_USER="$(id -un)" WARROOM_BROWSER_GROUP="$(id -gn)" \
  WARROOM_BROWSER_QUIT_TIMEOUT=5 WARROOM_BROWSER_CDP_TIMEOUT="${CDP_WAIT:-2}" \
    bash "$HERE/migrate-browser-profile.sh" "$MERGED"
}

# ---- 1. CDP wedged, Chrome live: it still closes before anything moves ----
setup wedged
python3 "$ROOT/fake-chrome.py" "$CASE/closed" --user-data-dir="$LIVE" &
CHROME=$!
sleep 0.5
touch "$FAKE_CDP_UP"   # the final verification will answer; the quit can't rely on it
# CDP down during the quit is the audit's case, so hide it until the move.
rm "$FAKE_CDP_UP"
( sleep 2; touch "$FAKE_CDP_UP" ) &
CDP_WAIT=15 run_migration > "$CASE/out" 2>&1; STATUS=$?
check "a live Chrome with wedged CDP is closed, not moved" test -f "$CASE/closed"
check "the run finishes" test "$STATUS" -eq 0
check "the improvised profile became the canonical one" contains "$CANON/Default/Network/Cookies" cookies
check "the Dec 13 profile moved aside whole" test -n "$(ls -d "$CANON".pre-b57-* 2>/dev/null)"
check "merged bookmarks went in, mobile root included" contains "$CANON/Default/Bookmarks" mobile.test
check "Paul's real preferences survived the edit" contains "$CANON/Default/Preferences" '"keep": "me"'
check "the bookmarks bar shows" contains "$CANON/Default/Preferences" show_on_all_tabs
check "Preferences were backed up first" test -n "$(ls "$CANON"/Default/Preferences.pre-b57-* 2>/dev/null)"
check "Bookmarks were backed up first" test -n "$(ls "$CANON"/Default/Bookmarks.pre-merge-* 2>/dev/null)"
check "the unit was masked for the move" contains "$FAKE_LOG" "mask --runtime"
check "and unmasked before the start" bash -c "grep -n 'unmask' '$FAKE_LOG' | head -1 | cut -d: -f1 | grep -qx \"\$(grep -n 'start' '$FAKE_LOG' | head -1 | cut -d: -f1 | awk '{print \$1-1}')\""
check "a verified run clears its state" test ! -f "$STATE_DIR/state"
kill "$CHROME" 2>/dev/null

# ---- 2. Preferences that won't parse: refuse, touch nothing ----
setup corrupt
echo '{"profile": {"name": "Paul"' > "$LIVE/Default/Preferences"
run_migration > "$CASE/out" 2>&1; STATUS=$?
check "unparseable Preferences refuse the run" test "$STATUS" -ne 0
check "the refusal says why" contains "$CASE/out" "won't parse"
check "the live profile is untouched" contains "$LIVE/Default/Preferences" '"Paul"'
check "the Dec 13 profile is untouched" contains "$CANON/Default/Preferences" dec13
check "Chrome was never stopped for a run that couldn't work" test ! -s "$FAKE_LOG"

# ---- 3. an empty profile isn't Paul's ----
setup empty
rm -rf "$LIVE"; mkdir -p "$LIVE/Default"
run_migration > "$CASE/out" 2>&1; STATUS=$?
check "an unpopulated profile refuses the run" test "$STATUS" -ne 0
check "and says it isn't populated" contains "$CASE/out" "populated"
check "nothing moved" contains "$CANON/Default/Preferences" dec13

# ---- 4. verification fails, the rerun resumes and keeps the originals ----
setup resume
run_migration > "$CASE/out1" 2>&1; STATUS=$?   # CDP never answers
check "a browser that doesn't verify fails the run" test "$STATUS" -ne 0
check "the failure says a rerun resumes" contains "$CASE/out1" "resumes"
check "the state is kept" test -f "$STATE_DIR/state"
STAMP=$(cat "$STATE_DIR/state")
cp "$CANON/Default/Preferences.pre-b57-$STAMP" "$CASE/prefs-original"
cp "$CANON/Default/Bookmarks.pre-merge-$STAMP" "$CASE/bookmarks-original"
# The profile is already moved and edited at this point, which is exactly
# where the old script refused to run again.
touch "$FAKE_CDP_UP"
run_migration > "$CASE/out2" 2>&1; STATUS=$?
check "the rerun finishes" test "$STATUS" -eq 0
check "it resumed the same migration" contains "$CASE/out2" "resuming the migration that started at $STAMP"
check "the Preferences backup is still the original" cmp -s "$CANON/Default/Preferences.pre-b57-$STAMP" "$CASE/prefs-original"
check "the Bookmarks backup is still the original" cmp -s "$CANON/Default/Bookmarks.pre-merge-$STAMP" "$CASE/bookmarks-original"
check "no second Dec 13 copy appeared" bash -c "[ \"\$(ls -d '$CANON'.pre-b57-* | wc -l)\" -eq 1 ]"
check "the state cleared once verified" test ! -f "$STATE_DIR/state"
run_migration > "$CASE/out3" 2>&1; STATUS=$?
check "running it again afterwards refuses" test "$STATUS" -ne 0

# ---- 5. the merge keeps mobile bookmarks ----
cat > "$ROOT/in1.json" <<'JSON'
{"roots": {
  "bookmark_bar": {"children": [{"type":"folder","name":"","children":[{"type":"folder","name":"Bookmarks Bar","children":[{"type":"url","name":"A","url":"https://a.test/"}]}]}], "name":"Bookmarks bar","type":"folder"},
  "other": {"children": [{"type":"url","name":"B","url":"https://b.test/"}], "name":"Other bookmarks","type":"folder"},
  "synced": {"children": [{"type":"url","name":"Phone","url":"https://phone.test/"}], "name":"Mobile bookmarks","type":"folder"}
}, "version": 1}
JSON
cat > "$ROOT/in2.json" <<'JSON'
{"roots": {
  "bookmark_bar": {"children": [{"type":"url","name":"A again","url":"https://a.test/"},{"type":"url","name":"C","url":"https://c.test/"}], "name":"Bookmarks bar","type":"folder"},
  "synced": {"children": [{"type":"url","name":"Tablet","url":"https://tablet.test/"}], "name":"Mobile bookmarks","type":"folder"}
}, "version": 1}
JSON
python3 "$HERE/merge-bookmarks.py" "$ROOT/merged.json" "$ROOT/in1.json" "$ROOT/in2.json" > "$ROOT/merge-out" 2>&1
check "mobile bookmarks survive the merge" bash -c "python3 -c \"
import json,sys
roots=json.load(open('$ROOT/merged.json'))['roots']
urls=lambda r:[c['url'] for c in r['children']]
assert urls(roots['synced'])==['https://phone.test/','https://tablet.test/'], roots['synced']
assert urls(roots['bookmark_bar'])==['https://a.test/','https://c.test/'], roots['bookmark_bar']
assert urls(roots['other'])==['https://b.test/']\""

echo
if [ "$FAILURES" -eq 0 ]; then echo "all migration checks passed"; else echo "$FAILURES check(s) failed"; exit 1; fi
