#!/usr/bin/env python3
"""Cut a Zendo package, but only from a tree the smoke suite passed.

This replaces the hand-run tar that packaged every build through 70.
The gate runs first and there's no flag around it: no proof, a proof
for another build, a missing case, or one edited file after the run
all stop the package here. build-on-mac.sh runs the same gate after
unpacking, so a tarball cut some other way doesn't sneak past either.

The tarball carries the digest's own file list plus SMOKE-PROOF.json,
which is what makes the digest the Mac computes equal to the one the
suite recorded. The installer's source sentinel also runs here,
against this tree, because build 71 nearly shipped sentinels naming
lines the guard table had replaced — the installer would have refused
its own tarball at Paul's chair, which is exactly the failure class
this whole gate exists to move earlier.

Usage: python3 smoke/package.py OUT_DIR BUILD_ID
  e.g. python3 smoke/package.py ../hidden_files/b71-package 71-20261220
"""
import hashlib
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from digest import source_files  # noqa: E402
import verify_proof  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def sentinel(root, build_id):
    script = (root / "build-on-mac.sh").read_text()
    match = re.search(r"sentinel_ok\(\) \{.*?\n\}\n", script, re.S)
    if not match:
        raise SystemExit("build-on-mac.sh has no sentinel_ok to check")
    check = (
        'DEST="$1"\nBUILD_ID="%s"\n%s'
        "sentinel_ok\n" % (build_id, match.group(0))
    )
    outcome = subprocess.run(
        ["bash", "-c", check, "sentinel", str(root)], capture_output=True, text=True
    )
    if outcome.returncode:
        raise SystemExit(
            "the installer's source sentinel refuses this tree, so the "
            "installer would refuse its own tarball on Paul's Mac. Fix "
            "the stale sentinel lines in build-on-mac.sh — which changes "
            "the tree, so the smoke suite runs again after."
        )
    print("Installer sentinel: this tree passes the check the Mac will run.")


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    out, build_id = Path(sys.argv[1]), sys.argv[2]
    if not out.is_absolute():
        out = (Path.cwd() / out).resolve()
    build = (ROOT / "gui/apps/desktop/zendo-build.txt").read_text().strip()
    if build_id.split("-")[0] != build:
        raise SystemExit("BUILD_ID %s doesn't name build %s" % (build_id, build))
    installer = (ROOT / "build-on-mac.sh").read_text()
    if 'BUILD_ID="%s"' % build_id not in installer:
        raise SystemExit(
            "build-on-mac.sh doesn't carry BUILD_ID=%s, so the package "
            "names and the installer would disagree" % build_id
        )

    sys.argv = ["verify_proof.py", str(ROOT)]
    if verify_proof.main():
        raise SystemExit(1)
    sentinel(ROOT, build_id)

    out.mkdir(parents=True, exist_ok=True)
    tarball = out / ("zendo-build-%s.tar.gz" % build_id)
    prefix = "zendo-build-%s" % build_id
    names = source_files(ROOT) + ["SMOKE-PROOF.json"]
    with tarfile.open(tarball, "w:gz", compresslevel=6) as tar:
        for name in names:
            tar.add(ROOT / name, arcname="%s/%s" % (prefix, name))
    # The Mac computes the digest by walking, not from git, so
    # prove the two listings agree on the tarball just cut rather
    # than finding out from a refusal at Paul's chair.
    with tempfile.TemporaryDirectory() as scratch:
        with tarfile.open(tarball) as tar:
            tar.extractall(scratch)
        unpacked = Path(scratch) / prefix
        sys.argv = ["verify_proof.py", str(unpacked)]
        if verify_proof.main():
            tarball.unlink()
            raise SystemExit("the unpacked tarball fails the gate the repo passed; the two digest listings disagree")
        sentinel(unpacked, build_id)
    script = out / ("install-zendo-%s.sh" % build_id)
    shutil.copyfile(ROOT / "build-on-mac.sh", script)
    script.chmod(0o755)
    lines = []
    for path in (tarball, script):
        lines.append("%s  %s" % (hashlib.sha256(path.read_bytes()).hexdigest(), path.name))
    (out / ("zendo-%s.sha256" % build_id)).write_text("\n".join(lines) + "\n")
    print("Packaged %d files:" % len(names))
    for path in (tarball, script, out / ("zendo-%s.sha256" % build_id)):
        print("  %s (%d bytes)" % (path, path.stat().st_size))


if __name__ == "__main__":
    main()
