# Build 85 — scope addition (Paul, 2026-12-30 10:35 CST)

Paul's words: the ChatGPT subscription usage display is "an obvious required function of the feature just built."

## What is added

The provider-usage popover / receipts must show the Codex login actually in use:

- **Subscription selected (and signed in):** the Codex entry shows the ChatGPT/Codex limits — the 5-hour and weekly windows, in the same shape as the Claude entries — read live via the subscription login on warroom.
- **API key selected:** the Codex entry shows whatever the key side honestly supports, or is marked as API-key mode without quota windows. No invented numbers, ever.
- **Subscription selected but not signed in:** consistent with build 85's sign-in state — no fake numbers.

## Notes

- Build 84 made the core proxy the receipts /usage-quotas data; the Codex figures must flow through the same honest path. Where the live subscription limits are read from (the codex app-server account/rate-limits surface is the obvious candidate) is the builder's call — verify against real codex 0.179.0 behaviour, do not assume.
- Tests cover both modes (subscription windows present; API-key mode without windows) and print no credential values.
- This addition rides the same build: new commit(s) on branch build-85 on top of 4e2557e8, DeepSeek 1017 reviews the new diff, and the shippable smoke gate is the one that runs on the final tree.
