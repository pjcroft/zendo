#!/bin/bash
# warroom-server-browser.sh — open a page in the War Room SERVER browser
# (Chrome on the core host) and reveal it in Paul's app sidebar.
#
# Runs ON THE CORE host, as the agent user, in a cloud thread.
# It is the server-target counterpart of ~/.gui-cloudroom/warroom-browser.sh
# (the Mac route): that wrapper creates a tab through the desktop browser
# broker in the CALLING thread's scope and reveals it in the sidebar. This
# wrapper does the same final leg — a broker tab created with --reveal in
# the calling thread's scope — but the tab's URL is the server browser's
# live view (noVNC), so what Paul sees in the sidebar tab is the server
# browser itself, live and clickable. Pasting the watch link into chat is
# NOT a substitute and must never be the delivery.
#
# Usage:
#   bash warroom-server-browser.sh open <url>
#       Open <url> in the server Chrome (CDP http://127.0.0.1:9222),
#       verify the page target loaded (PAGE_VERIFIED=yes — a target
#       that never leaves a blank URL fails the open, exit 3, and is
#       NOT revealed), foreground it, then reveal the live view in a
#       sidebar tab in YOUR OWN thread's scope. Prints PAGE_TARGET_ID
#       and VIEW_TAB_ID. The view tab is remembered
#       (~/.warroom/server-view-tab): the next reveal closes the
#       previous one, so live-view tabs do not pile up.
#   bash warroom-server-browser.sh view
#       Reveal the live view in a sidebar tab without opening a page
#       (the server browser already shows what Paul should see).
#   bash warroom-server-browser.sh close <url>
#       Close server-Chrome page targets whose URL matches <url>.
#   bash warroom-server-browser.sh close-view <viewTabId>
#       Close a sidebar live-view tab created by `open`/`view`.
#
# Target guard: if the mirrored Agent browser preference
# (~/.warroom/browser-target, Tweak #23) says "mac", this script refuses —
# the Mac route (warroom-browser.sh via `room-cli mac run`) is the one
# Paul picked. A missing mirror means the default, "server".
#
# Overrides (environment):
#   WARROOM_CDP_URL                 default http://127.0.0.1:9222
#   WARROOM_SERVER_BROWSER_VIEW_URL no default — the noVNC live view of
#                                   your own core host, e.g.
#                                   https://core.example.ts.net:9863/vnc.html
#                                   Unset, open/view refuse plainly.
#   WARROOM_BROWSER_TARGET_FILE     default ~/.warroom/browser-target
#   WARROOM_SERVER_VIEW_TAB_FILE    default ~/.warroom/server-view-tab
set -u

fail() { local code=1; if [ $# -gt 1 ]; then code="${!#}"; fi; echo "warroom-server-browser: $1" >&2; exit "$code"; }

CDP="${WARROOM_CDP_URL:-http://127.0.0.1:9222}"
# No default: this address is a fact about one house, and a shipped
# guess would point a stranger's sidebar at somebody else's browser.
VIEW_BASE="${WARROOM_SERVER_BROWSER_VIEW_URL:-}"
TARGET_FILE="${WARROOM_BROWSER_TARGET_FILE:-$HOME/.warroom/browser-target}"
MAC_WRAPPER='~/.gui-cloudroom/warroom-browser.sh'

# --- target guard ------------------------------------------------------------
if [ -f "$TARGET_FILE" ]; then
  TARGET=$(tr -d '[:space:]' < "$TARGET_FILE" 2>/dev/null || true)
  if [ "$TARGET" = "mac" ]; then
    fail "Agent browser target is 'mac' — Paul picked the Mac browser. Use the Mac route instead: pipe the task to 'room-cli mac run' and drive ~/.gui-cloudroom/warroom-browser.sh there." 2
  fi
fi

# Live-view URL: ask noVNC to connect and scale as soon as the tab loads.
case "$VIEW_BASE" in
  *autoconnect=*) VIEW_URL="$VIEW_BASE" ;;
  *\?*) VIEW_URL="$VIEW_BASE&autoconnect=true&resize=scale" ;;
  *) VIEW_URL="$VIEW_BASE?autoconnect=true&resize=scale" ;;
esac

VIEW_TAB_STORE="${WARROOM_SERVER_VIEW_TAB_FILE:-$HOME/.warroom/server-view-tab}"

# IDs that get interpolated into commands on Paul's Mac (view tab IDs,
# control leases) must be plain identifier characters. Anything else —
# a single quote above all — is refused, never escaped-and-prayed: a
# quote would break out of the '...' in the mac-run command and run
# arbitrary shell on the Mac (F3).
valid_id() { [[ "$1" =~ ^[A-Za-z0-9._:-]+$ ]]; }

json_field() { # json_field <json> <python-expr-on-d>
  printf '%s' "$1" | python3 -c "
import json,sys
try:
    d = json.load(sys.stdin)
    print($2)
except Exception:
    print('')
" 2>/dev/null
}

# The one core browser, started properly if it's down. This wrapper used
# to just ask "is Chrome running?", and a thread answered by launching
# its own. A polkit rule lets the agent user start exactly this unit.
ensure_up() {
  curl -fsS -m 3 "$CDP/json/version" >/dev/null 2>&1 && return 0
  systemctl start warroom-browser.service >/dev/null 2>&1 || true
  local i
  for i in $(seq 1 40); do
    curl -fsS -m 3 "$CDP/json/version" >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  fail "the core browser service (warroom-browser) is down and would not start. Do NOT launch a Chrome of your own — a second browser splits Paul's bookmarks and logins. Tell Paul the service needs a look." 3
}

cdp_open() { # cdp_open <url> -> prints target id
  ensure_up
  local url="$1" enc resp tid
  enc=$(python3 -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1], safe=''))" "$url") \
    || fail "could not URL-encode $url" 2
  # Modern Chrome wants PUT for /json/new; older builds only accept GET.
  resp=$(curl -fsS -X PUT "$CDP/json/new?$enc" 2>/dev/null) \
    || resp=$(curl -fsS "$CDP/json/new?$enc" 2>/dev/null) \
    || fail "the core browser answered its version check but refused a new tab at $CDP. Do not launch a substitute browser; tell Paul." 3
  tid=$(json_field "$resp" "d.get('id','')")
  [ -n "$tid" ] || fail "CDP /json/new returned no target id: $resp" 3
  # create returns before the page settles — poll the target list until
  # the page target carries a real URL (redirects may rewrite it; any
  # non-blank URL is enough to know our tab landed).
  local i list state="" url=""
  for i in 1 2 3 4 5 6 7 8; do
    list=$(curl -fsS "$CDP/json/list" 2>/dev/null) || list=""
    state=$(printf '%s' "$list" | TARGET_ID="$tid" python3 -c "
import json,sys,os
try:
    ts = json.load(sys.stdin)
    t = next((x for x in ts if x.get('id') == os.environ['TARGET_ID']), None)
    print((t.get('url','') + ' | ' + (t.get('title') or '')) if t else '')
except Exception:
    print('')
" 2>/dev/null)
    url="${state%% | *}"
    # Keep polling while the target is missing or still blank: a tab
    # that never leaves about:blank has not landed (F10).
    if [ -n "$state" ] && [ -n "$url" ] && [ "$url" != "about:blank" ]; then break; fi
    sleep 1
  done
  echo "PAGE_TARGET_ID=$tid"
  echo "PAGE_STATE=${state:-unknown}"
  if [ -z "$state" ] || [ -z "$url" ] || [ "$url" = "about:blank" ]; then
    echo "PAGE_VERIFIED=no"
    fail "page target $tid never showed a loaded page (last state: ${state:-none}) — not revealing an unverified view" 3
  fi
  echo "PAGE_VERIFIED=yes"
  # Foreground the new tab, so the live view shows this page and not
  # whatever had focus on the server screen (F9). Best-effort: not every
  # Chrome build offers the endpoint.
  curl -fsS "$CDP/json/activate/$tid" >/dev/null 2>&1 || true
}

# Reveal the live view in a sidebar tab in the CALLING thread's scope.
# The Mac-side wrapper resolves host/instance/generation/thread from the
# desktop broker file and ROOM_THREAD_ID, which the mac-run helper exports
# for the calling thread — the tab is created with --reveal through the
# same broker machinery as the Mac route. The control lease the wrapper
# acquires on the viewer tab is released immediately: the tab is a live
# view of the server browser, not a page to drive from the Mac side.
reveal_view() {
  [ -n "$VIEW_BASE" ] \
    || fail "WARROOM_SERVER_BROWSER_VIEW_URL isn't set, so there's no live view to reveal. Set it to your core host's noVNC page (the server-side browser service isn't part of this repository — see the README)." 2
  command -v room-cli >/dev/null 2>&1 \
    || fail "room-cli not found on PATH — this script must run in a cloud thread on the core" 2
  # F3: VIEW_URL is interpolated inside single quotes in the mac-run
  # command below. It comes from the environment or the default above;
  # a single quote in it would break out into arbitrary shell on Paul's
  # Mac, so refuse to use it at all.
  case "$VIEW_URL" in
    *"'"*) fail "view URL contains a single quote — refusing to use it: $VIEW_URL" 2 ;;
  esac
  local out tab lease previous=""
  if [ -f "$VIEW_TAB_STORE" ]; then
    previous=$(tr -d '[:space:]' < "$VIEW_TAB_STORE" 2>/dev/null || true)
    valid_id "$previous" || previous=""
  fi
  out=$(room-cli mac run --write "bash $MAC_WRAPPER open '$VIEW_URL'" 2>&1) \
    || fail "sidebar reveal failed (is Zendo open on Paul's Mac?): $out" 3
  tab=$(printf '%s' "$out" | sed -n 's/^TAB_ID=//p' | head -1)
  [ -n "$tab" ] || fail "reveal returned no TAB_ID: $out" 3
  valid_id "$tab" \
    || fail "reveal returned a malformed TAB_ID — refusing to store or reuse it: $tab" 3
  lease=$(printf '%s' "$out" | sed -n 's/^LEASE_ID=//p' | head -1)
  if [ -n "$lease" ]; then
    # F3: the lease is interpolated the same way; only a well-formed ID
    # is ever released — anything else is dropped, never interpolated.
    if valid_id "$lease"; then
      room-cli mac run --write "bash $MAC_WRAPPER release '$lease'" >/dev/null 2>&1 || true
    else
      echo "warroom-server-browser: ignoring a malformed LEASE_ID from the Mac wrapper" >&2
    fi
  fi
  # F11: one live-view tab at a time. Remember the new tab for the next
  # reveal, and close the previous reveal's tab (it showed the same live
  # view), so view tabs do not pile up in Paul's sidebar.
  mkdir -p "$(dirname "$VIEW_TAB_STORE")" 2>/dev/null || true
  printf '%s\n' "$tab" > "$VIEW_TAB_STORE" 2>/dev/null || true
  if [ -n "$previous" ] && [ "$previous" != "$tab" ]; then
    room-cli mac run --write "bash $MAC_WRAPPER close '$previous'" >/dev/null 2>&1 || true
  fi
  echo "VIEW_TAB_ID=$tab"
  echo "VIEW_URL=$VIEW_URL"
}

cmd="${1:-help}"
case "$cmd" in
  open)
    url="${2:-}"
    [ -n "$url" ] || fail "usage: warroom-server-browser.sh open <url>" 2
    case "$url" in http://*|https://*) ;; *) fail "url must be http(s): $url" 2 ;; esac
    cdp_open "$url"
    reveal_view
    echo "NOTE: the page is open in the server browser and its live view is revealed in Paul's sidebar. Do not paste the watch link in chat. Close the page with 'warroom-server-browser.sh close $url' when done."
    ;;
  view)
    reveal_view
    ;;
  close)
    url="${2:-}"
    [ -n "$url" ] || fail "usage: warroom-server-browser.sh close <url>" 2
    ensure_up
    list=$(curl -fsS "$CDP/json/list" 2>/dev/null) \
      || fail "the core browser didn't list its tabs at $CDP" 3
    # Closing the last tab quits Chrome, which is how this browser died
    # on 2026-12-16. The service restarts it now, but Paul's session
    # shouldn't be churned for tidiness.
    pages=$(printf '%s' "$list" | python3 -c "import json,sys; print(sum(1 for t in json.load(sys.stdin) if t.get('type')=='page'))" 2>/dev/null || echo 0)
    [ "$pages" -gt 1 ] || fail "that is the only tab in the core browser, so it stays open — closing the last tab quits Chrome" 3
    ids=$(printf '%s' "$list" | TARGET_URL="$url" python3 -c "
import json,sys,os
try:
    ts = json.load(sys.stdin)
    print(' '.join(x['id'] for x in ts if x.get('type') == 'page' and x.get('url') == os.environ['TARGET_URL']))
except Exception:
    print('')
" 2>/dev/null)
    [ -n "$ids" ] || fail "no server-browser page target with URL $url" 3
    for id in $ids; do
      curl -fsS "$CDP/json/close/$id" >/dev/null 2>&1 \
        || fail "CDP close failed for target $id" 3
      echo "CLOSED_TARGET=$id"
    done
    ;;
  close-view)
    tab="${2:-}"
    [ -n "$tab" ] || fail "usage: warroom-server-browser.sh close-view <viewTabId>" 2
    # F3: the tab ID is agent-supplied and interpolated inside single
    # quotes in the mac-run command; an ID carrying a quote would break
    # out into arbitrary shell on Paul's Mac. Only well-formed IDs are
    # ever used.
    valid_id "$tab" || fail "malformed view tab id — refusing to use it: $tab" 2
    room-cli mac run --write "bash $MAC_WRAPPER close '$tab'" 2>&1 \
      || fail "close-view failed for tab $tab" 3
    if [ -f "$VIEW_TAB_STORE" ] && [ "$(tr -d '[:space:]' < "$VIEW_TAB_STORE" 2>/dev/null || true)" = "$tab" ]; then
      rm -f "$VIEW_TAB_STORE" 2>/dev/null || true
    fi
    echo "CLOSED_VIEW_TAB=$tab"
    ;;
  help|--help|-h|"")
    sed -n '2,37p' "$0" | sed 's/^# \{0,1\}//'
    ;;
  *)
    fail "unknown subcommand '$cmd' — try: open, view, close, close-view" 2
    ;;
esac
