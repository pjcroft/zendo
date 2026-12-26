#!/usr/bin/env bash
# Build 66 deploy-time repair, run once on the G5 as root BEFORE the new core
# serves project deletes. It deletes nothing.
#
# Why: warroom-receipts runs as root and creates <project>/.warroom/receipts
# without handing it to cloudroom-agent (its browser-target code does chown;
# write_receipt doesn't). The agent owns /code and every project folder, so a
# root-owned 0755 receipts tree is the one thing in a project it can't empty.
# That's half of why Paul's old test folder wouldn't delete on 2026-12-19 —
# the other half is the [Zendo] share vetoing .warroom with
# `delete veto files = no`, which stays as it is: the veto keeps Finder out of
# service state, and project delete is now the supported way to remove a folder.
#
# Two steps: hand the existing trees to the agent, then patch write_receipt so
# new ones are born right. The patch is exact-match and refuses rather than
# guessing if the service has moved on.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this as root on the G5." >&2; exit 1; }
SERVICE=/usr/local/bin/warroom-receipts-service
AGENT=cloudroom-agent

for tree in /code/*/.warroom; do
  [ -d "$tree" ] || continue
  [ -L "$tree" ] && { echo "Skipping $tree: it's a link." >&2; continue; }
  chown -R "$AGENT:$AGENT" "$tree"
  echo "Handed $tree to $AGENT"
done

if grep -q "zendo: receipts belong to the agent" "$SERVICE"; then
  echo "Receipts service already patched."
else
  cp -a "$SERVICE" "$SERVICE.pre-build66"
  python3 - "$SERVICE" <<'PY'
import pathlib, sys
path = pathlib.Path(sys.argv[1])
text = path.read_text()
old = """        try:
            os.makedirs(dest_dir, exist_ok=True)
            dest = os.path.join(dest_dir, events_name)
            with open(dest, "w") as fh:
                fh.write(markdown)
            written.append(dest)"""
new = """        try:
            os.makedirs(dest_dir, exist_ok=True)
            # zendo: receipts belong to the agent. This service is root and the
            # project folders are the agent's; a root-owned .warroom is the one
            # tree in a project the agent can't empty, which blocked both Finder
            # and project deletion (2026-12-19).
            import pwd as _pwd
            _agent = _pwd.getpwnam("cloudroom-agent")
            for _made in (os.path.dirname(dest_dir), dest_dir):
                try:
                    os.chown(_made, _agent.pw_uid, _agent.pw_gid)
                except OSError:
                    pass
            dest = os.path.join(dest_dir, events_name)
            with open(dest, "w") as fh:
                fh.write(markdown)
            try:
                os.chown(dest, _agent.pw_uid, _agent.pw_gid)
            except OSError:
                pass
            written.append(dest)"""
if text.count(old) != 1:
    sys.exit("write_receipt doesn't look the way build 66 left it; patch it by hand. Nothing was changed in the service.")
path.write_text(text.replace(old, new))
print("Patched write_receipt to hand receipts to cloudroom-agent.")
PY
  python3 -m py_compile "$SERVICE"
  systemctl restart warroom-receipts.service
  echo "Receipts service restarted. The core wasn't touched."
fi
