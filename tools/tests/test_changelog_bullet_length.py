#!/usr/bin/env python3
"""Changelog bullets in `## [Unreleased]` stay short.

A bullet says what the user sees now, plus the issue link, in about 250
characters. A second sentence is only for an operator action. Cause and
mechanism go in the PR description and the commit body. The cap below leaves
room for that second sentence; released sections are not read.
"""

from __future__ import annotations

import re
import subprocess
import unittest
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CAP = 500
HEADING = re.compile(r"^## ")
UNRELEASED = re.compile(r"^## \[Unreleased\]", re.I)
BULLET = re.compile(r"^[-*] (.*)$")


@dataclass(frozen=True)
class Bullet:
    line: int
    text: str


def unreleased_bullets(text: str) -> list[Bullet]:
    """Top-level bullets of the `[Unreleased]` section, continuation lines joined."""
    found: list[Bullet] = []
    inside = False
    current: list[str] = []
    start = 0

    def flush() -> None:
        if current:
            found.append(Bullet(start, " ".join(current)))
            current.clear()

    for number, line in enumerate(text.splitlines(), start=1):
        if HEADING.match(line):
            flush()
            if inside:
                break
            inside = bool(UNRELEASED.match(line))
            continue
        if not inside:
            continue
        bullet = BULLET.match(line)
        if bullet:
            flush()
            start = number
            current.append(bullet.group(1).strip())
        elif current and line.startswith(" ") and line.strip():
            current.append(line.strip())
        else:
            flush()
    flush()
    return found


def changelogs() -> list[Path]:
    listed = subprocess.run(
        ["git", "ls-files", "--", "CHANGELOG.md", "*/CHANGELOG.md"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split()
    return [ROOT / p for p in listed]


def offenders(paths: list[Path], cap: int = CAP) -> list[str]:
    return [
        f"{p.relative_to(ROOT).as_posix()}:{b.line}: {len(b.text)} chars (cap {cap}): {b.text[:80]}…"
        for p in paths
        for b in unreleased_bullets(p.read_text(encoding="utf-8"))
        if len(b.text) > cap
    ]


class BulletLengthTest(unittest.TestCase):
    def test_reader_takes_only_unreleased_bullets(self) -> None:
        text = (
            "# Changelog\n\n"
            "## [Unreleased]\n\n"
            "### Fixed\n\n"
            "- **Map**: one\n"
            "  wrapped\n"
            "- **Map**: two\n\n"
            "## [1.3.0] - 2026-01-01\n\n"
            "- **Map**: released\n"
        )
        self.assertEqual([Bullet(7, "**Map**: one wrapped"), Bullet(9, "**Map**: two")], unreleased_bullets(text))

    def test_reader_without_unreleased_finds_nothing(self) -> None:
        self.assertEqual([], unreleased_bullets("## [1.3.0]\n\n- **Map**: released\n"))

    def test_reader_ignores_nested_lists_and_link_definitions(self) -> None:
        text = "## [Unreleased]\n\n- a\n\n  - nested\n[unreleased]: https://example.org\n"
        self.assertEqual([Bullet(3, "a")], unreleased_bullets(text))

    def test_unreleased_bullets_stay_under_the_cap(self) -> None:
        found = offenders(changelogs())
        if found:
            self.fail(f"{len(found)} bullets over {CAP} characters; shorten them as this file's docstring says\n" + "\n".join(found))


if __name__ == "__main__":
    unittest.main()
