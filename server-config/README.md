# War Room server-config snapshot

Nightly Tier-1 backup of the War Room server (host `warroom`, 192.168.2.123):
configuration only, **no secrets** — credential stores (Pi `auth.json`, Claude
credentials, Antigravity/Google stores) are never in this tier; they live only
in the encrypted Tier-2 restic backup. The collector script
(`/usr/local/bin/warroom-backup-config` on warroom) redacts `core.env` and
greps the snapshot for token/key patterns before pushing; any hit aborts.

## What is here
- `core/core.env.redacted` — core settings with secret values blanked
- `core/storage.json` — core storage policy
- `etc-warroom/` — NAS grant registry (`grants.tsv`) and share registry (`shares.tsv`)
- `etc/fstab` — NAS vault mounts + backup mount
- `systemd/` — cloudroom unit + drop-ins, warroom grant-sweep and backup units
- `agent/` — Pi `models.json`/`settings.json`, OpenCode config, Gemini config, Codex `config.toml`
- `skills-library/` — the shared agent skills library
- `STATE.md` — the War Room current-state file (mirror of the goal record)

## Restore order (bare metal)
1. Reinstall Ubuntu + Cloudroom core (version pinned in `PATCH-NOTES.md` /
   the goal's PHASE2 report, in this repo and the goal workspace).
2. **Preferred: restore Tier 2** (restic repo on the QNAP `web` share,
   `ServerBackups/warroom-backups/restic-repo`, mounted at `/mnt/warroom-backup`).
   It contains the full state: history, `/etc/cloudroom`, the whole agent home
   including credential stores, `/etc/warroom`. Restic password: on warroom at
   `/etc/warroom/restic-password` and `/home/paul/warroom-restic-password.txt`
   (Paul also keeps it in his password manager — without it the repo is
   unrecoverable).
3. If Tier 2 is unavailable, rebuild config from this snapshot by hand:
   `core/` → `/etc/cloudroom` (re-enter the real `CLOUDROOM_TOKEN` — it exists
   only in Tier 2 and Paul's records), `systemd/` → `/etc/systemd/system`
   (+ `daemon-reload`), `etc/fstab` → `/etc/fstab`, `etc-warroom/` →
   `/etc/warroom`, `agent/` files → `/home/cloudroom-agent`, `skills-library/`
   → `/home/cloudroom-agent/skills-library/`.
4. Logins may still need renewal after a restore — Claude's server login
   expires (see `STATE.md`); Antigravity is `agy acp --login` as
   `cloudroom-agent`.

## Not in this snapshot

The backup scripts themselves aren't mirrored here — only their systemd units
are, and both units just point at `/usr/local/bin/warroom-backup-config` and
`/usr/local/bin/warroom-backup-state` on warroom. A bare-metal restore from
this snapshot alone gets the timers back without anything for them to run, so
those two scripts have to come from Tier 2 or be rewritten. (Noted
2026-12-21, when build 76 removed App and the fstab bind for
`/var/lib/warroom-app-threads` went with it; the live mount, unit, token and
state on warroom are removed there, not by this tree.)
