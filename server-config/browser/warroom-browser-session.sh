#!/bin/bash
# The one core browser session: a tiny window manager and one persistent
# Chrome on the virtual display. CDP (agents) and x11vnc (Paul's live
# view) attach to this same Chrome, so what an agent reads is what Paul
# watches. One profile, named here and nowhere else:
#   /home/cloudroom-agent/.warroom-browser-profile
# An agent that wants a browser gets this one through the browser tools;
# there is no second profile to split his bookmarks and logins across.
export DISPLAY=:99
export HOME=/home/cloudroom-agent
openbox >/dev/null 2>&1 &
exec google-chrome \
  --user-data-dir=/home/cloudroom-agent/.warroom-browser-profile \
  --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port=9222 \
  --remote-allow-origins=* \
  --no-first-run \
  --no-default-browser-check \
  --disable-dev-shm-usage \
  --restore-last-session \
  --hide-crash-restore-bubble \
  --window-position=0,0 \
  --window-size=1580,860 \
  about:blank
