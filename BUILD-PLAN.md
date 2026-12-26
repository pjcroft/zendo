# War Room — macOS build plan

Builds **War Room.app** (personal fork of Cloudroom, Apache 2.0) from this
repo on Paul's MacBook. Framework: **Electron** (electron-builder 26),
React + Tailwind web UI, pnpm 10.34.9 / Turborepo monorepo in `gui/`.

The easy path is `build-on-mac.sh` (in this folder), which runs exactly the
steps below and stops with a clear message if a prerequisite is missing.

## 1. Get the source onto the Mac

Download **`war-room-build.tar.gz`** from:

```
~/workspace/goals/war-room-personal-ai-command-centre/files/war-room-build.tar.gz
```

(on Muse's VM — the parent agent will hand Paul the actual download link.)
Put it in `~/Downloads`. The script unpacks it to `~/war-room-build`
(the tarball includes the `.git` repo, so the Mac copy is a full clone).

This repo will live on GitHub as **github.com/pjcroft/war-room** for
ongoing tweaks. Repo creation and the first push are handled separately —
nothing in this plan or the script pushes anywhere. Once the remote
exists, the Mac copy joins it with:

```sh
cd ~/war-room-build
git remote add origin git@github.com:pjcroft/war-room.git
git push -u origin main   # only if the remote is still empty
# …or, if the remote already has main: git pull --rebase origin main
```

## 2. Prerequisites (all checkable in Terminal)

| Need | Version | Check | If missing |
|---|---|---|---|
| macOS on Apple Silicon | 13+ | `uname -m` → `arm64` | — |
| Xcode Command Line Tools | any current | `xcode-select -p` | `xcode-select --install` |
| Node.js | ≥ 22.19 (repo `.nvmrc` pins 22.23.4) | `node --version` | nodejs.org LTS installer, or `nvm install 22.23.4` |
| Bun | 1.4.4 (used for typecheck scripts) | `bun --version` | install from bun.sh |
| pnpm | 10.34.9 | `pnpm --version` | `corepack enable && corepack prepare pnpm@10.34.9 --activate` (or the script falls back to `npx pnpm@10.34.9`) |
| Python | ≥ 3.11 | `python3 --version` | Xcode CLT / python.org |

No Cloudroom account, no signing certificate, no Apple Developer ID needed.

## 3. Build commands (what the script runs)

```sh
cd ~/war-room-build/gui

# 1) Dependencies (native modules' install scripts are allow-listed in
#    pnpm-workspace.yaml — needed for SQLite, file watching, terminals)
pnpm install --frozen-lockfile

# 2) Clean, then build + typecheck the web app, local server and desktop
#    shell. The clean + --force are load-bearing: the v13 build
#    (2026-12-14) packaged a stale turbo-cached web bundle under a fresh
#    version stamp. Outputs packaging can pick up and turbo's cache are
#    deleted first (node_modules itself stays).
rm -rf apps/app/dist apps/app/bundle-stats.json apps/server/dist \
  apps/desktop/dist apps/desktop/release.noindex \
  packages/room-runtime/app packages/room-runtime/server \
  packages/room-runtime/host-daemon packages/room-runtime/dist \
  node_modules/.cache/turbo
pnpm exec turbo run build typecheck \
  --filter=@cloudroom/app --filter=@cloudroom/server --filter=@cloudroom/desktop \
  --concurrency=2 --force

# 3) Package the macOS DMG (stamps the version, builds room-runtime,
#    downloads/bundles the core + Pi + Python + git runtimes, then runs
#    electron-builder --mac --arm64 --publish never)
cd apps/desktop
pnpm run dist

# 4) Bundle-content gate: the script greps the packaged app.asar for
#    marker strings from the current web UI ("typeface for War Room",
#    "plugin_frontend") and stops with "Do NOT install" if any is
#    missing. A version stamp is not proof of contents.
```

Step 3 needs internet once: the packaging script fetches the bundled
runtimes (Cloudroom core binary, Pi, Python, git) from upstream release
URLs — that's upstream's own packaging step, the same components the
stock app ships.

**Versioning:** each `pnpm run dist` bumps `apps/desktop/.cloudroom-version`
(v1, v2, v3…; bundle version becomes N.0.0). The number in the app's corner
is that stamp — expect **v1** on the first War Room build.

**Expected time:** roughly **10–20 minutes** for the first build on an
M-series MacBook (dependency install 3–8 min, turbo build 3–6 min,
packaging 2–5 min). Rebuilds are faster.

## 4. Output and install

Output lands in `gui/apps/desktop/release.noindex/`:

- **`War Room-v1-arm64.dmg`** ← the installer
- `War Room-v1-arm64.zip` (same app, zip form)

Install:

1. Open the DMG, drag **War Room** into **Applications**.
2. It installs **alongside** the stock Cloudroom app — different name,
   different bundle id (`com.pjcroft.warroom`), separate profile. Nothing
   about the stock app or its data is touched. Keep the stock app until
   War Room is proven; delete it later if you like.
3. **First launch (unsigned build):** the source build is not signed or
   notarised (upstream's own source build isn't either), so Gatekeeper
   will refuse a plain double-click. **Right-click the app → Open**, then
   confirm **Open** in the dialog. (If macOS still refuses: System
   Settings → Privacy & Security → "Open Anyway".) This is a one-time
   step per build.
4. First run is a **fresh profile**: connect it to your core exactly like
   the stock app — Settings → Cloudroom account → **Connect your own
   Core**, with the warroom core's Tailscale Serve URL and the token read
   on the server from `/etc/cloudroom/core.env`. Your threads/history
   live on the core, so they all reappear. The theme defaults to
   Catppuccin (Latte light / Frappé dark) out of the box; the switch is
   in Settings → Appearance.

## 5. Updates — deliberately off

The fork's update feed points at a dead loopback address (see
PATCH-NOTES.md), and the builder config publishes nowhere
(`"publish": null`, `--publish never`). War Room can never silently
update itself into a stock Cloudroom build. New War Room versions are
made by rebuilding here and reinstalling the DMG — your core, settings
and history are server-side and survive every reinstall.

## 6. Risks / known unknowns

- **Unsigned app** → the Gatekeeper right-click dance above, and macOS
  may re-ask for permissions (files, local network, Apple Events) under
  the new bundle id. Expected, one-time.
- **First-build surprises are possible.** The patch was syntax-checked
  and statically verified on Linux, but the full typecheck/bundle/package
  chain only runs on the Mac. If step 2 or 3 fails, save the last screen
  of Terminal output — that's the diagnostic Muse needs.
- **Upstream tests that assert the old identity fail by design**
  (product name, update URL — listed in PATCH-NOTES.md). They are not
  part of the build path; do not "fix" them by reverting the patch.
- **Bundled-runtime downloads** in step 3 come from upstream's release
  infrastructure; if a download fails, re-running `pnpm run dist` is
  safe and idempotent.
- The `.cloudroom-version` stamp increments on every packaging run,
  including failed ones — version numbers may skip. Cosmetic only.
