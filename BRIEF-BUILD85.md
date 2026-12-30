# Brief — Build 85: Codex ChatGPT subscription in Zendo, alongside the API key

Base: hub tag build-84 (a8edebae). Branch: build-85. Tree: /mnt/storage/zendo-b85-build

## Paul's words (the acceptance — nothing outside this list is in scope)

1. "I just added a ChatGPT subscription. I don't think it's already wired into Zendo. Is it?"
2. "We can leave both in there because I don't know that I'll always have a ChatGPT subscription. I may want to use the Codex API from time to time."
3. "Yes, I want it built because I want to use Zendo and add my ChatGPT subscription into it right now."

## Verified current state (coordinator, 2026-12-30 — facts, not scope)

- warroom Codex harness: codex 0.179.0, run as cloudroom-agent. "codex login status" reports: API key configured. The effective auth.json holds auth_mode "apikey" plus an OPENAI_API_KEY entry (values never printed anywhere).
- The core launches codex with CODEX_HOME set to the Codex harness profile home taken from core config (see core/src/runtime/codex.rs).
- Auth-related core code lives in core/src/runtime/auth.rs. It already contains ChatGPT credential handling (auth_mode "chatgpt" token extraction, and a device-code login start via account/login/start with type chatgptDeviceCode) used by another path — determine what is reusable before writing new machinery.
- No ChatGPT sign-in exists yet. Paul has NOT signed in, and nobody signs in for him.

## Design requirements

- Wire the ChatGPT subscription in ALONGSIDE the existing API key. The API key is never removed, overwritten, or invalidated; it stays configured and usable at all times.
- A settings-level switch selects which auth Zendo's Codex uses, following the existing harness-settings pattern. Default is the subscription once Paul has signed in; the API key remains selectable.
- Paul's only part is ONE Codex ChatGPT login on warroom (device/browser flow), performed by Paul himself. The build does not perform the login, does not touch his account, and does not need the login to exist before the gate (chair proof stays Paul's).
- Determine and state in the final report: (a) whether Paul's login can be done before and without the core swap — i.e. whether it writes state the new build simply picks up; (b) the exact single step he runs, and where.
- If subscription auth is selected but absent or expired, the state must be visible as a sign-in state — not a silent fallthrough to the API key and not a dead harness. Reuse existing auth-state surfaces where they exist.
- Scope: the auth wiring, the switch, its settings surface, and tests for the above. Nothing else. No unrelated changes.
- Version stamps: 85 and BUILD_ID 85-20261230 (gui/apps/desktop/zendo-build.txt, build-on-mac.sh, and wherever the registry pattern puts them).
- Production warroom is NOT touched by this build: no core swap, no restart, no config change, no login. This build changes the core, so it stops at swap readiness; the coordinator handles any swap under Paul's window.

## Acceptance

- After Paul signs in, Zendo's Codex runs on his ChatGPT subscription (chair proof: Paul's, after install).
- Switching to the API key in settings restores API-key Codex using the preserved key — no re-entry of the key anywhere.
- Tests prove both auth states are constructed correctly (subscription selected with tokens present; apikey selected behaves exactly as build 84) without printing any credential value.
