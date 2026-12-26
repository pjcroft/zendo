#!/usr/bin/env python3
"""Refuse a tree the smoke suite didn't pass, exactly as it stands.

Build 70 tested clean and broke starting a chat, so a passing suite
can't stay a habit somebody remembers. This is the gate both ends
call: smoke/package.py before it cuts a tarball, and build-on-mac.sh
after it unpacks one. The proof has to exist, name this build, carry
every required case with a pass, and match the digest of the tree in
front of it — so editing one file after the run, or unpacking an
older tarball under a new name, stops here with the reason named.

It runs under whatever python3 a Mac has, so it stays plain.
Usage: python3 smoke/verify_proof.py [ROOT]
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from digest import digest  # noqa: E402

# Every case a full run produces. A partial run never writes a proof,
# but a hand-edited or truncated one shouldn't pass either, and this
# list is what "the whole suite ran" means in checkable form.
REQUIRED = [
    "skills-panel-on-main-page",
    "picker-harness-logos-stay-coloured",
    # Build 72 passed everything below and died at typecheck on Paul's
    # MacBook, so the installer's own build is a case like any other.
    "installer-build-and-typecheck",
    "free-limit-ends-the-turn",
    "core-makes-the-chats-parent",
    "guard-classifies-every-route",
    "deletes-do-not-repopulate",
    "gone-check-copy-keeps-its-identity",
    # These three ran in build 73's proof without being required here,
    # which meant a truncated proof could have lost them quietly.
    "build72-removals-stay-removed",
    # Build 76: App itself, with its old shapes seeded by hand.
    "build76-removals-stay-removed",
    "pickers-offer-only-the-server",
    # Build 74's regressions: the pill that cached a provisioning null,
    # and the share that became a Mac folder.
    "fresh-thread-gets-its-boundary-pill",
    "volumes-share-is-not-a-mac-folder",
    "volumes-guard-words-and-ways-out",
    # Build 75: the Zendo share itself, and Everest's adopted record.
    "zendo-share-is-the-server-itself",
    "check-copy-gets-no-sync",
    "picker-reads-the-core",
    "new-chat-claude",
    "new-chat-codex",
    "new-chat-antigravity",
    "new-chat-opencode-qwen",
    "new-chat-pi-qwen",
    "fresh-thread-boundary-answers",
    "add-folder-server",
    "add-folder-linked",
    "add-folder-existing",
    "add-folder-grant",
    "zendo-share-grant-pick",
    "zendo-share-grant-second-mac",
    "linked-sync-both-ways",
    "model-switch-mid-thread",
    # Build 74: a mistaken pick stranded Paul's thread in an empty
    # project, because Add a folder was gone and Move to project only
    # listed what already existed.
    "change-folder-server",
    "change-folder-mac",
    "change-folder-away-from-linked",
    # Build 79: the widen Paul asked for on 2026-12-22 — denied in a
    # sibling project, widened through the app's route, writing on the
    # next turn, the grant still on the record after the restart.
    "mid-thread-widen",
    # Build 76's absence, live: no capability, no routes, and the
    # project delete a stopped sidecar used to block.
    "app-is-gone-live",
    "project-delete-without-app",
    "second-mac-sees-the-threads",
    "delete-stays-deleted",
]


def refuse(reason):
    sys.stderr.write(
        "SMOKE GATE REFUSED: %s\n"
        "No installer gets built from a tree the suite didn't pass. "
        "Run python3 smoke/run.py on this exact tree, then package again.\n" % reason
    )
    return 1


def main():
    root = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
    proof_path = root / "SMOKE-PROOF.json"
    if not proof_path.is_file():
        return refuse("there's no SMOKE-PROOF.json in %s" % root)
    try:
        proof = json.loads(proof_path.read_text())
    except Exception as error:
        return refuse("SMOKE-PROOF.json doesn't parse (%s)" % error)
    build_file = root / "gui/apps/desktop/zendo-build.txt"
    build = build_file.read_text().strip() if build_file.is_file() else "?"
    if proof.get("build") != build:
        return refuse(
            "the proof is for build %r and this tree is build %r"
            % (proof.get("build"), build)
        )
    cases = {c.get("case"): c for c in proof.get("cases", [])}
    missing = [name for name in REQUIRED if name not in cases]
    if missing:
        return refuse("the proof is missing cases: %s" % ", ".join(missing))
    failed = [name for name, c in cases.items() if not c.get("passed")]
    if failed:
        return refuse("the proof records failures: %s" % ", ".join(sorted(failed)))
    value, count = digest(root)
    if proof.get("treeDigest") != value:
        return refuse(
            "this tree isn't the one that passed (tree %s, %d files; "
            "proof %s, %s files). Something changed after the run"
            % (value[:12], count, str(proof.get("treeDigest"))[:12],
               proof.get("sourceFiles"))
        )
    print(
        "Smoke gate: build %s, %d/%d cases passed on this exact tree "
        "(%s, %d files, run %s)."
        % (build, len(cases), len(cases), value[:12], count, proof.get("run"))
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
