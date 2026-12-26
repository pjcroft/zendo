# War Room — current state (single source of truth, updated 2026-12-12 ~16:10 CST)

## Where it runs
- Core: Cloudroom core 0.1.157 (upstream release, checksum-verified) on the **warroom** box (Ubuntu 26.04, ProDesk G5), LAN **192.168.2.123** (pfSense static mapping; the box originally came up on .64 — .64 is STALE), Tailscale node `warroom` 100.88.255.90, Serve URL https://warroom.tail697576.ts.net. Loopback-only :9840, token auth (token in /etc/cloudroom/core.env ON THE BOX ONLY — never copy it into chat/files).
- gmtek staging core: STOPPED + DISABLED (files kept for rollback). Rakazo untouched on gmtek.
- App: Paul's own War Room build v2 (fork: github.com/pjcroft/war-room, private) installed on the MacBook. Mac Studio still runs the stock Cloudroom app (Paul: leave for now).

## Harnesses (on the core)
- claude-code: signed in (Pro), login EXPIRES 2027-01-10. Reminders set for Jan 3 + Jan 9.
- antigravity: signed in officially (pjpcroft75@gmail.com), 8 models incl. Gemini 4 Neon. agy is symlinked at /usr/local/bin/agy (the app's model-load spawns it by name — do not remove the symlink).
- pi: OpenRouter via Paul's dedicated "War Room" key (in agent auth.json). Default model openrouter/anthropic/claude-sonnet-4.5. enabledModels allowlist = sonnet-4.5, gpt-5.1, gemini-3-pro-preview, deepseek-chat, grok-4. Core reports pi models: 0 (upstream quirk — the app picker therefore shows only the default; Tweak #1 curator fixes the picker).
- opencode: local models primary. Providers: deb-gpu-qwen ONLY (Gemma/Ollama provider REMOVED 2026-12-12 at Paul's direction — redundant; gemma4:12b still exists in Ollama on deb-gpu for other uses, just not in War Room).
- codex: installed, dormant (no account — deliberate).

## deb-gpu (192.168.2.121, sleeps when idle; wake: ~/bin/gpuwake ON GMTEK)
- Qwen: http://192.168.2.121:8081/v1, model qwen4-35b-abliterated, 4 parallel slots, ~77 tok/s.
- Ollama :11434 — NOT wired into War Room anymore (see above).

## Decisions locked 2026-12-12 afternoon
- OpenRouter spend: Paul watches it himself — no caps/warnings to build.
- Curator selection (Tweak #1) must be stored SERVER-SIDE.
- NAS grants: APPROVED, mount/ACL-enforced (Phase A building). UX: per-folder session/forever prompt (Phase B).
- Core fork: Paul APPROVED in principle (not sharing War Room; accepts owning the fork since fixes/updates come from Muse/bots anyway). Sequenced later — NAS enforcement is the likely trigger.
- Curveballs APPROVED in principle, discuss-before-build: Sonnet's "Receipts mode", Grok's "Oracle Mode".
- Tweaks in flight: #1 curator, #2 de-Cloudrooming, #3 slimming, #4 self-hosted voice (Speaches on deb-gpu).
- Sonnet F1 CLOSED: two-tier backup BUILT 2026-12-12 evening (see Backups below).

## Backups (built 2026-12-12 evening, Paul approved two-tier)
- **Tier 1 — GitHub config mirror:** nightly 02:30 America/Chicago (systemd timer `warroom-backup-config.timer` on warroom). Script `/usr/local/bin/warroom-backup-config` collects non-secret config (Pi models/settings, OpenCode/Gemini/Codex configs, skills library, core.env REDACTED, systemd units, /etc/warroom tables, fstab, STATE.md mirror from /etc/warroom/STATE.md), greps for secret patterns and ABORTS the push on any hit, then rsyncs to the clone `~/war-room-backup-clone` on bluedeb and pushes to github.com/pjcroft/war-room under `server-config/`. Log: /var/log/warroom-config-backup.log. First snapshot commit 694a995 (2026-12-12). NO credential stores ever enter this tier.
- **Tier 2 — encrypted full state to NAS:** nightly 03:00 America/Chicago (`warroom-backup-state.timer`). restic 0.18.1, repo on the QNAP `web` share at `ServerBackups/warroom-backups/restic-repo`, mounted root-only at /mnt/warroom-backup (fstab automount; cloudroom-agent gets Permission denied — verified). Set: /var/lib/cloudroom (incl. history), /etc/cloudroom, /home/cloudroom-agent (incl. credential stores — this tier is where they belong), /etc/warroom; excludes .cache and node_modules. Retention: keep-daily 14 + prune. First snapshot d46fffda (2026-12-12, 765 MiB, repo 248 MiB stored). **Restore test PASSED** same day (history 1,758 records, auth.json, skills library all restored to scratch and verified).
- **Restic password:** on warroom ONLY at /etc/warroom/restic-password (root 0600) and /home/paul/warroom-restic-password.txt (paul 0600) — Paul must copy it into his password manager and delete the pickup file; without it the Tier-2 repo is unrecoverable.
- Restore order is documented in the snapshot's server-config/README.md.

## Claude re-login on warroom (when it expires)
1. Muse starts the login for the agent account on the box (pty + FIFO method used 2026-12-12: `claude` OAuth flow as cloudroom-agent).
2. Paul opens the auth link, approves, pastes the code back in chat.
3. Muse feeds the code, verifies `claude auth status` → loggedIn: true, restarts the core, confirms capabilities list claude-code models.
Same pattern for Antigravity if it ever drops: `agy acp --login` as cloudroom-agent.
