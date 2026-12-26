#!/usr/bin/env python3
"""The digest that ties a smoke proof to one exact source tree.

In the repo the file list comes from git (tracked plus untracked, with
the ignore rules applied), because that's the source a package is cut
from. In an unpacked tarball there's no git, so the same list is found
by walking and skipping the things a build creates. SMOKE-PROOF.json
is excluded in both places: the proof can't be part of the thing it
proves, and including it would make every proof invalidate itself.
"""
import hashlib
import os
import subprocess
import sys
from pathlib import Path

EXCLUDE_DIRS = {
    ".git", "node_modules", "dist", "target", ".turbo", "release.noindex",
    ".bundled-runtimes", ".bundled-runtime", "__pycache__", ".next",
}
EXCLUDE_FILES = {"SMOKE-PROOF.json", ".DS_Store", "bundle-stats.json"}


def source_files(root: Path):
    if (root / ".git").exists():
        out = subprocess.run(
            ["git", "-C", str(root), "ls-files", "-co", "--exclude-standard", "-z"],
            check=True, capture_output=True,
        ).stdout
        names = [n.decode() for n in out.split(b"\0") if n]
        return sorted(
            n for n in names
            if Path(n).name not in EXCLUDE_FILES
            and not EXCLUDE_DIRS.intersection(Path(n).parts)
            and not n.endswith(".log") and (root / n).is_file()
            and not (root / n).is_symlink()
        )
    names = []
    for dirpath, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in EXCLUDE_DIRS]
        for name in files:
            if name in EXCLUDE_FILES or name.endswith(".log"):
                continue
            path = Path(dirpath) / name
            if path.is_symlink():
                continue
            names.append(path.relative_to(root).as_posix())
    return sorted(names)


def digest(root: Path):
    h = hashlib.sha256()
    files = source_files(root)
    for name in files:
        data = (root / name).read_bytes()
        h.update(name.encode())
        h.update(b"\0")
        h.update(str(len(data)).encode())
        h.update(b"\0")
        h.update(hashlib.sha256(data).digest())
    return h.hexdigest(), len(files)


if __name__ == "__main__":
    root = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
    value, count = digest(root)
    print(f"{value} {count}")
