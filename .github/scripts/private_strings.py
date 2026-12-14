#!/usr/bin/env python3
"""Search the repository for strings that must stay out of it.

The strings come from the environment variable PRIVATE_STRINGS, one per line (the workflow takes it
from the repository secret of that name; the list itself is never in the repository). Every tracked
file, every file name and every commit message reachable from HEAD is searched, without regard to
case. A string counts where it stands on its own: not inside a longer run of letters and digits, so
that hashes and encoded data do not match by chance.

A match is reported as a place and the number of the string in the list, never as text.
Exit status: 0 nothing found (or no list), 1 something found.
"""
import os
import re
import subprocess
import sys


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True).stdout


def patterns(raw):
    out = []
    for n, line in enumerate((line.strip() for line in raw.splitlines()), start=1):
        if line:
            body = re.escape(line.lower().encode("utf-8"))
            out.append((n, re.compile(rb"(?<![a-z0-9])" + body + rb"(?![a-z0-9])")))
    return out


def main():
    pats = patterns(os.environ.get("PRIVATE_STRINGS", ""))
    if not pats:
        # a fork or a pull request from one has no secrets: nothing to compare with
        print("::warning::PRIVATE_STRINGS is not set: nothing was searched")
        return 0
    found = []
    files = [f for f in git("ls-files", "-z").split(b"\0") if f]
    for name in files:
        shown = name.decode("utf-8", "replace")
        for n, pat in pats:
            if pat.search(name.lower()):
                found.append(f"file name {shown}: string #{n}")
        try:
            with open(name, "rb") as f:
                data = f.read()
        except OSError:
            continue  # a submodule or a deleted file
        for lineno, line in enumerate(data.lower().split(b"\n"), start=1):
            for n, pat in pats:
                if pat.search(line):
                    found.append(f"{shown}:{lineno}: string #{n}")
    log = git("log", "--format=%H%x00%B%x00%x01").split(b"\x01")
    commits = 0
    for entry in log:
        commit, _, message = entry.strip(b"\n").partition(b"\0")
        if not commit:
            continue
        commits += 1
        for n, pat in pats:
            if pat.search(message.lower()):
                found.append(f"commit message {commit[:7].decode()}: string #{n}")
    print(f"searched {len(files)} files and {commits} commit messages for {len(pats)} strings")
    for place in found:
        print(f"::error::{place}")
    if found:
        print(f"{len(found)} place(s) hold a string that must stay out of the repository.")
        print("Take it out; what was already pushed stays in the history until that is rewritten.")
        return 1
    print("nothing found")
    return 0


if __name__ == "__main__":
    sys.exit(main())
