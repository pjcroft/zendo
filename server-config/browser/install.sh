#!/bin/bash
# Install the one-core-browser pieces on warroom. Root, at deploy time.
# Safe while the improvised Chrome is live: this does NOT start, stop or
# restart any browser, because that Chrome holds Paul's customer login
# and its CDP port. It only puts files in place; the migration script
# (Paul's moment) does the restart, and Restart=always takes over from
# there. Deploy order: install.sh, then whenever Paul says, migrate.
set -euo pipefail
cd "$(dirname "$0")"
install -m 755 warroom-browser.mjs /usr/local/bin/warroom-browser
install -m 755 warroom-browser-session.sh /usr/local/bin/warroom-browser-session.sh
install -m 644 warroom-browser.service warroom-xvfb.service warroom-vnc.service warroom-novnc.service /etc/systemd/system/
install -m 644 49-warroom-browser.rules /etc/polkit-1/rules.d/49-warroom-browser.rules
systemctl daemon-reload
systemctl enable warroom-xvfb warroom-browser warroom-vnc warroom-novnc
echo "installed; no browser was touched. Migration waits for Paul's word."

# The skill, into every harness that reads skills — Antigravity included.
# Its ~/.gemini/skills never got the browser skill, which is part of why a
# Gemini thread improvised. The browser TOOLS are the real fix (the core
# offers them to every harness); the skill is what explains the sidebar
# reveal and the never-launch-your-own rule.
SKILL_SRC="$(dirname "$0")/../../skills/server-browser"
if [ -d "$SKILL_SRC" ]; then
  for dir in /home/cloudroom-agent/skills-library \
             /home/cloudroom-agent/.claude/skills \
             /home/cloudroom-agent/.agents/skills \
             /home/cloudroom-agent/.codex/skills \
             /home/cloudroom-agent/.pi/agent/skills \
             /home/cloudroom-agent/.gemini/skills \
             /home/cloudroom-agent/.config/opencode/skills; do
    mkdir -p "$dir/war-room-server-browser"
    cp "$SKILL_SRC/SKILL.md" "$SKILL_SRC/warroom-server-browser.sh" "$dir/war-room-server-browser/"
    chown -R cloudroom-agent:cloudroom-agent "$dir/war-room-server-browser"
  done
  echo "browser skill installed for every harness, Antigravity included"
fi
