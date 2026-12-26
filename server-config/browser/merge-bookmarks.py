#!/usr/bin/env python3
"""Merge Chrome Bookmarks files into one unburied bookmarks bar.

    merge-bookmarks.py OUT IN [IN...]     (earlier inputs win ties)

Why this exists: the Dec 13 import landed Paul's 147 bookmarks two
folders deep (Bookmarks bar / "" / "Bookmarks Bar" / his real folders),
and the Dec 18 improvised Chrome imported the same set at the top level.
A merge that kept either shape blindly would either keep the burial or
double everything.

The rules are small enough to check by eye. Wrapper folders — empty
names and the bar's own names ("Bookmarks Bar", "Bookmarks bar",
"Bookmarks Toolbar" is NOT one; Paul has a real folder called that) —
are unwrapped wherever they sit above real content. Folders merge by
name at each level, bookmarks dedupe by URL within their folder, and
"Other bookmarks" and the synced (mobile) root each keep their own.
The synced root used to be replaced with an empty one, which would have
quietly dropped every mobile bookmark from the merged file. Dates and names come from the
first input that had the bookmark, so put the newest import first.
"""
import json, sys, copy

WRAPPERS = {"", "bookmarks bar", "bookmark bar", "favourites bar", "favorites bar"}

def unwrap(node):
    """Children of node, with wrapper folders flattened away."""
    out = []
    for child in node.get("children", []):
        if child.get("type") == "folder" and child.get("name", "").strip().lower() in WRAPPERS:
            out.extend(unwrap(child))
        else:
            out.append(child)
    return out

def merge_children(into, children):
    folders = {c["name"]: c for c in into if c.get("type") == "folder"}
    urls = {c["url"] for c in into if c.get("type") == "url"}
    for child in children:
        if child.get("type") == "url":
            if child["url"] not in urls:
                into.append({k: v for k, v in child.items() if k != "id"})
                urls.add(child["url"])
        elif child.get("type") == "folder":
            if child["name"] in folders:
                merge_children(folders[child["name"]].setdefault("children", []), unwrap(child))
            else:
                folder = {k: v for k, v in child.items() if k not in ("id", "children")}
                folder["children"] = []
                merge_children(folder["children"], unwrap(child))
                into.append(folder); folders[child["name"]] = folder

def count(node):
    return sum(1 if c.get("type") == "url" else count(c) for c in node.get("children", []))

def main():
    out_path, inputs = sys.argv[1], sys.argv[2:]
    roots = {}
    for path in inputs:
        data = json.load(open(path))
        for key in ("bookmark_bar", "other", "synced"):
            root = data["roots"].get(key)
            if not isinstance(root, dict): continue
            if key not in roots:
                roots[key] = {k: v for k, v in root.items() if k not in ("id", "children")}
                roots[key]["children"] = []
            merge_children(roots[key]["children"], unwrap(root))
            print(f"{path}: {key} contributed, running total {count(roots[key])}")
    roots.setdefault("synced", {"children": [], "name": "Mobile bookmarks", "type": "folder"})
    json.dump({"roots": roots, "version": 1}, open(out_path, "w"), indent=3)
    for key, root in roots.items():
        folders = [f"{c['name']} ({count(c)})" for c in root.get("children", []) if c.get("type") == "folder"]
        loose = sum(1 for c in root.get("children", []) if c.get("type") == "url")
        print(f"{key}: {count(root)} bookmarks, {loose} loose, folders: {', '.join(folders) or 'none'}")

if __name__ == "__main__":
    main()
