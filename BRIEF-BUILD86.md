# Brief — Build 86: the Codex login switch must work in self-hosted mode

Base: hub tag build-85 (a5f8969f). Version stamps: 86 / 86-20261230.

## Paul's words (the whole scope)

Paul approved this build on 2026-12-30 with "yes" to Muse's summary, quoted here:

> "The fix is a build: point the switch and its status at your own core's route
> (the one I queried directly — it answers correctly) instead of the Cloudroom
> account channel."

And the standing rule behind it (HANDOFF §10, Paul, 2026-12-30): a capability's
adjacent surfaces are in scope — here the switch, its status read, and the
Accounts-page entry are one surface, not three separate features.

## Verified diagnosis (do not rediscover it)

Build 85's core half is correct and live on warroom:

- `GET /v1/accounts/codex` on the core returns
  `{"state":"connected","email":...,"plan":"plus","auth_method":"subscription"}`.
- `POST /v1/accounts/codex/method` with `{"method":"subscription"|"api_key"}`
  switches the login in use (202 with status; 409 while Codex work is active).

The GUI half is wired to the wrong channel for Paul's setup:

- The switch's status read goes through the app server's hosted-Cloudroom
  account service: `useCloudLogin("codex")` (gui/apps/app/src/components/
  CodexConnectionPanel.tsx) → `gui/apps/server/src/services/cloudroom/
  codex-accounts.ts`, which throws "Sign in to Cloudroom to add Codex
  accounts" (HTTP 503) when there is no hosted-Cloudroom account session.
- Paul's app runs **self-hosted**: Settings → Analytics shows "Connected to
  your own Core… no Cloudroom account needed." There is no Cloudroom account
  session, by design.
- Result, confirmed from Paul's chair (four screenshots, build 85, MacBook):
  the status never arrives, `CodexLoginSetting` in
  `gui/apps/app/src/components/settings/ProvidersSettingsSection.tsx` (renders
  only when `auth.data?.auth_method` exists) returns null, the "Codex login in
  the Cloud" switch is invisible, and Accounts → Codex → Add returns the 503.
- The build-85 report admitted: "The Settings and server changes were not
  exercised in a running app." That gap is what this build must not repeat
  (see acceptance item 4).

## Numbered items — the whole scope

1. **Status read (self-hosted):** when the app is connected to its own
   (self-hosted) core, the Codex login status behind the Harness switch must
   be read from the connected core's `GET /v1/accounts/codex`, so the switch
   renders with the core's current `auth_method` whenever the core reports
   one. (Same data the threads already flow over — the app's existing core
   connection, not a new channel.)
2. **Switch action (self-hosted):** choosing "ChatGPT subscription" or
   "API key" in that mode must call the connected core's
   `POST /v1/accounts/codex/method` and take effect — the core's saved method
   changes and the switch then shows the new method. A 409 from the core
   (Codex work active) must surface as the existing refusal message, not a
   silent failure.
3. **Accounts page (self-hosted):** Accounts → Codex must no longer 503 in
   self-hosted mode; the cloud Codex account entry shows from the core's
   status (state / plan / selected method as the core reports them).
4. **Hosted mode unchanged:** when the app is signed in to a hosted Cloudroom
   account (no self-hosted core), the existing Cloudroom-account channel
   behaviour is preserved exactly.
5. **Stamps:** version 86 / 86-20261230 in the usual places (same files build
   85 stamped).

## Out of scope

- No core (Rust) changes are expected — the core routes already exist and are
  live. If you believe a core change is required, that is a §9.3 blocker:
  stop and report, do not improvise one.
- No other settings surfaces, no redesign, no new features (reliability
  freeze). The build-85 usage-popover overlay already follows the core login;
  do not touch it beyond not breaking it.

## Acceptance (coordinator verifies; items 1–3 also need the running-app check)

1. App connected to a self-hosted core with both Codex logins present:
   Settings → Agents → Harness shows "Codex login in the Cloud" with the
   current method; switching changes the core's saved method (verified via
   the core route).
2. Accounts → Codex shows the cloud Codex account from the core, no 503.
3. Hosted-Cloudroom behaviour unchanged.
4. The settings wiring is exercised in a **running app** against a
   self-hosted core before packaging (coordinator runs this check; unit
   tests alone do not close the build).
