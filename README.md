<p align="center">
  <img src="assets/zendo-logo.png" width="128" alt="Zendo — a brush-stroke Z in an ensō circle, with a small red seal">
</p>

<h1 align="center">Zendo</h1>

<p align="center">
  My own agent app. Every AI subscription I pay for, in one picker,
  with threads that follow me between my Macs and a server at home doing the work.
</p>

![A thread in Zendo, in the Gothic theme](assets/zendo-1-thread.png)

> **Read this first:** Zendo is one person's app, built for one person's home
> setup. There's no installer for strangers, no hosted service, and no support
> on offer. I'm publishing it because the code might be useful to read or steal
> ideas from — not because it's a product. If you run it, you're on your own,
> and you'll want to be comfortable with Rust, Electron, and your own server.

## Why I built it

I had good agent tools scattered across half a dozen windows, each with its own
login, its own idea of where my files were, and its own way of forgetting what
I'd said on the other machine. I didn't need another model. I needed one quiet
place where a thread belongs to a project, the agent can see exactly the folders
I said it could see, and picking a different model is one click instead of a
different app.

[Cloudroom](https://github.com/davidondrej/cloudroom) by David Ondrej was most of the way there, so
Zendo is a fork of it rather than a fresh start. The name is mine; a lot of the
foundation isn't, and the attribution below says so plainly.

## What it does

- **One picker for every subscription.** Claude Code, Codex, Pi, OpenCode, and
  Antigravity sit side by side, each signed in with the subscription I already
  have, plus local models running on a machine at home. A long mechanical job
  gets a cheap model; the checking gets a strong one. Switching doesn't mean
  starting over.
- **Server threads that actually sync.** Threads live on my home server, so
  titles, pins, archive state, and the chosen model show up the same on both
  Macs. Local Mac threads stay local. Delete means gone forever — archive is
  the way to keep something.
- **Folders with a boundary.** An agent works in its project folder. Anything
  beyond that is a folder I granted on purpose, read-only or read-write, and
  nothing else on the server is visible to it.
- **Linked Mac folders.** Pick a folder on a Mac and the work runs on the
  server, with files coming back to that Mac. If both sides changed, Zendo
  stops and asks. It never deletes anything from the Mac.
- **Voice that stays home.** Dictation uses a bundled local Whisper model, so
  audio never leaves the machine I'm sitting at.
- **One browser, kept signed in.** The agent browser keeps its profile and
  bookmarks, so I'm not re-logging into the same sites every week.
- **A theme I can look at all day.** Gothic: a warm centre, a cool grey frame,
  cream text, and bright yellow where OpenCode appears. One font choice covers
  my text, the replies, and the interface; code stays monospace.

| | |
|---|---|
| ![The agent picker](assets/zendo-2-picker.png) | ![Folder grants and the project boundary](assets/zendo-3-folders.png) |
| Every subscription in one picker | Folders a thread can reach — and no further |

![The same thread on the other Mac, with local voice dictation](assets/zendo-4-voice-sync.png)

*The screenshots show the real interface and theme with demo projects. My actual
threads are my business.*

## What I removed, and why

The most useful work in this fork was subtraction. In December 2026 I froze
features and spent the time on reliability, because an app I use every day has
to be boring in the right places.

Out went the gated "App" builder (interesting, and the single biggest source of
moving parts), Teleport, the built-in git interface, duplicate local pickers,
and the upstream telemetry, polls, and sales cards. In their place, in my private tree, is an
end-to-end smoke suite that runs through the app's own path, and no installer
reaches me until it passes. Server-side "it works" doesn't count. It has to
work from my chair, in the installed app, on both Macs. That suite isn't in
this repository — it narrates my own machines, accounts, and folders in
detail — so a build from here gets the source sentinel and bundle gates in
`build-on-mac.sh`, and the script says plainly that the smoke gate didn't
run. I'd rather tell you that than ship a redacted suite that proves nothing.

That's also the honest status. Zendo is in daily use and I'm keeping it simple
on purpose. If a feature isn't earning its keep, it goes.

## What's not in here, and defaults to off

Some of what Zendo does at my house depends on small root services on my
server, and I haven't published those. They're written for one specific
machine, they run as root, and cleaning them up for strangers is a bigger
promise than I want to make. The clients are here because ripping them out
would make the diff lie about what I actually run, but every one of them
ships with an empty URL and an empty token, and a blank URL means off —
a plain message or a gate that never blocks, never a fetch at nothing.

- **Receipts and the usage popover** talk to a receipts service that writes
  a plain-language receipt per thread and collects subscription quotas
  server-side. Not published. Until you point Settings at a compatible
  service of your own, the Receipt button says Receipts are switched off
  and the usage source says it isn't configured.
- **Wake-on-pick** asks a wake service to send a sleeping GPU box its
  Wake-on-LAN packet and wait until the model servers answer. Not
  published. With no URL configured the composer never blocks on it, so a
  local model that's asleep will simply fail the way it would anywhere else.
  The detection rule is a naming convention, by the way: OpenCode providers
  named `gpu-box-*`.
- **Folder grants** are split down the middle. The edit boundary itself —
  Landlock in the core, the boundary pill, the command guard — is here and
  works. Creating and revoking NAS grants goes through a privileged sidecar
  and a share registry that aren't here, so without them the core answers
  that grants are unavailable rather than inventing shares.
- **The server browser** needs a supervised Chrome, a noVNC live view, and
  the browser tools on the core host. The wrapper script in
  `skills/server-browser/` is here; the service behind it isn't, and the
  script has no default view URL. Set `WARROOM_SERVER_BROWSER_VIEW_URL` to
  your own, or it refuses plainly.
- **Voice** is the exception worth naming. The default engine is a bundled
  on-device Whisper model and needs nothing. The optional endpoint engine
  ships empty, because there's no transcription server here to point at;
  any OpenAI-compatible speech server will do if you run one.

A few smaller things follow the same rule. `build-on-mac.sh` fetches its
pinned runtimes from upstream unless you set `ZENDO_RUNTIME_MIRRORS` to
mirrors of your own. Which grant folders hold someone else's data, and which
ones your file sharing hides, come from `ZENDO_PROTECTED_SHARES` and
`ZENDO_HIDDEN_GRANT_FOLDERS` rather than from names baked into the code.
Names, addresses, and paths in the tests are invented — Northwind, Acme,
`192.168.50.x`, `/Users/alex` — because the originals were my customers and
my house, and neither belongs in a public fixture.

## How it's put together

```
   Mac app (Electron)          Mac app (Electron)
          \                           /
           \      private network    /
            +----------  +  --------+
                         |
                  Rust core, at home
                  ├── threads, projects, sync
                  ├── agent harnesses (Claude Code, Codex,
                  │   Pi, OpenCode, Antigravity, local models)
                  ├── folder grants and the project boundary
                  ├── linked-folder sync, with conflict stop
                  └── one persistent agent browser
```

The Mac app is the window; the Rust core on a home server holds the threads and
runs the agents, so closing a laptop doesn't stop the work and opening the other
Mac picks the thread up where it left off. The two talk over a private network —
nothing here is exposed to the internet, and I'd recommend you keep it that way.

A rough setup, if you're determined:

1. Build and run the core on a Linux box you control, and sign in there to each
   agent CLI you want in the picker. Subscriptions live with their own CLIs;
   Zendo doesn't collect or broker credentials.
2. Build the desktop app on Apple Silicon (the `gui/` README has the toolchain
   versions and commands), point it at your core, and pair it.
3. Create projects in the app first, then put files in them. Grant extra folders
   deliberately — the boundary only helps if you respect it.
4. Back the server up, and test a restore. A backup you haven't restored is a
   hope, not a backup.

Expect to read code and adapt paths. There are no defaults in here that know
about your house, and none left that know about mine. Internal identifiers
still say `cloudroom` and `warroom` all over — Zendo was called War Room for
most of its life, and renaming internals for appearances would have broken
settings and storage for no benefit. This repository starts with the pristine
Cloudroom import as its first commit, so `git diff HEAD~1` is the honest
answer to "what did he actually change?"

## Attribution and license

Zendo is a fork of **Cloudroom by David Ondrej**, licensed under the
[Apache License 2.0](LICENSE). The GUI in turn builds on
[BB](https://github.com/get-bb/bb) by Michael Yong (MIT), with icons from
[Lucide](https://lucide.dev) (ISC) and Feather (MIT). All of those notices are
retained in full in [`NOTICE`](NOTICE), as they should be.

My changes are under the same Apache 2.0 terms. Take what's useful. A mention
is appreciated, and the upstream authors deserve theirs more than I do.

---

*Built and used daily by [Paul Croft](https://pjcroft.com). One font, one picker,
one quiet room.*
