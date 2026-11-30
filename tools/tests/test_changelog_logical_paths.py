#!/usr/bin/env python3
"""Changeset identity rules. See docs/database-changelogs.md.

Every shipped changeset pins its logicalFilePath (#404). In every Liquibase
tree, changes after 1.3.0 live in `releases/<version>.yaml`: inline changesets
that pin `master.xml`, have author `sitmun`, and an id
`<version>-<issue>-<topic>[-<dbms>]` unique across the trees. The SQL is inline:
a version file calls no file and has no folder.

The shipped 1.2.9 and 1.3.0 files predate that policy. They keep their ids,
their own logical paths and their SQL files, which sit in `releases/<version>/`
and are all called.

A version file is read by a strict reader: anything it does not recognise
fails the test instead of being skipped.
"""

from __future__ import annotations

import re
import tempfile
import unittest
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CHANGELOG = ROOT / "sitmun-backend/src/main/resources/db/changelog"
TREES = (
    CHANGELOG,
    ROOT / "sitmun-backend/src/test/resources/db/changelog-test",
    ROOT / "profiles/showcase/liquibase",
    ROOT / "profiles/development/backend/liquibase",
    ROOT / "profiles/postgres/liquibase",
    ROOT / "profiles/oracle/liquibase",
)
RELEASE_PATH = "master.xml"
# The first version written under the policy. Earlier version files were moved as they shipped.
POLICY_FROM = (1, 3, 1)
VERSION = r"\d+\.\d+\.\d+"
VERSION_FILE = re.compile(rf"^({VERSION})\.yaml$")
TOPIC = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
# Liquibase's formatted SQL header, `\s*--[\s]*changeset\s+`, case-insensitive.
SQL_CHANGESET = re.compile(r"^\s*--\s*changeset\s+([^:\s]+):(\S+)(.*)$", re.M | re.I)
YAML_CHANGESET = re.compile(r"^(\s*)- changeSet:\s*$", re.M)
TOP_ITEM = re.compile(r"^  - (\w+):\s*(?:#.*)?$")
FIELD = re.compile(r"^      (\w+):\s*(.*?)\s*$")
REFERENCE = re.compile(r"^\s+(?:- )?(?:path|file):\s*(\S+)\s*$")


@dataclass(frozen=True)
class Changeset:
    id: str
    author: str
    path: str | None


def _scalar(value: str) -> str:
    value = re.sub(r"\s+#.*$", "", value)
    return value.strip("\"'")


def sql_changesets(text: str) -> list[Changeset]:
    found = []
    for match in SQL_CHANGESET.finditer(text):
        path = re.search(r"logicalFilePath:(\S+)", match.group(3), re.I)
        found.append(Changeset(match.group(2), match.group(1), path.group(1) if path else None))
    return found


def yaml_changesets(text: str) -> list[Changeset]:
    """Changesets of a pre-policy YAML changelog, read loosely to collect ids."""
    found = []
    for match in YAML_CHANGESET.finditer(text):
        indent = match.group(1)
        end = re.compile(rf"^{re.escape(indent)}- ", re.M).search(text, match.end())
        block = text[match.end() : end.start() if end else len(text)]
        inner = len(indent) + 4

        def field(name: str, block: str = block, inner: int = inner) -> str | None:
            value = re.search(rf"^ {{{inner}}}{name}:\s*(\S+)", block, re.M)
            return _scalar(value.group(1)) if value else None

        found.append(Changeset(field("id") or "?", field("author") or "?", field("logicalFilePath")))
    return found


def changesets(path: Path) -> list[Changeset]:
    text = path.read_text(encoding="utf-8")
    if path.suffix == ".sql":
        return sql_changesets(text)
    if path.suffix in (".yaml", ".yml"):
        return yaml_changesets(text)
    return []


def read_version_file(text: str) -> tuple[list[Changeset], list[str], list[str]]:
    """Changesets, referenced paths, and problems of a releases/<version>.yaml file."""
    lines = text.splitlines()
    problems: list[str] = []
    if not lines or lines[0].rstrip() != "databaseChangeLog:":
        return [], [], ["first line is not `databaseChangeLog:`"]
    items: list[tuple[str, list[str], int]] = []
    for number, line in enumerate(lines[1:], start=2):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        item = TOP_ITEM.match(line)
        if item:
            items.append((item.group(1), [], number))
        elif line.startswith("      ") and items:
            items[-1][1].append(line)
        else:
            problems.append(f"line {number}: write entries as block-style `  - changeSet:`")
    found: list[Changeset] = []
    references: list[str] = []
    for kind, body, number in items:
        if kind == "property":
            continue
        if kind != "changeSet":
            problems.append(f"line {number}: `{kind}` is not allowed; a version file holds changesets only")
            continue
        fields: dict[str, str] = {}
        for line in body:
            field = FIELD.match(line)
            if field and field.group(1) in fields:
                problems.append(f"line {number}: `{field.group(1)}` repeated")
            if field:
                fields[field.group(1)] = _scalar(field.group(2))
            reference = REFERENCE.match(line)
            if reference:
                references.append(_scalar(reference.group(1)))
        if any("${" in line for line in body) and fields.get("validCheckSum") != "ANY":
            problems.append(f"line {number}: SQL with a ${{property}} needs `validCheckSum: ANY`; its checksum follows the value")
        found.append(Changeset(fields.get("id", "?"), fields.get("author", "?"), fields.get("logicalFilePath")))
    return found, references, problems


def release_problems(version: str, changeset: Changeset) -> list[str]:
    problems = []
    if changeset.path != RELEASE_PATH:
        problems.append(f"logicalFilePath is {changeset.path}, not {RELEASE_PATH}")
    topic = changeset.id.removeprefix(f"{version}-")
    if topic == changeset.id or not TOPIC.match(topic):
        problems.append(f"id is not {version}-<issue>-<topic>[-<dbms>]")
    if changeset.author != "sitmun":
        problems.append(f"author is {changeset.author}, not sitmun")
    return problems


def shown(path: Path) -> str:
    return path.relative_to(ROOT).as_posix() if path.is_relative_to(ROOT) else path.as_posix()


def predates_policy(version: str) -> bool:
    return tuple(int(part) for part in version.split(".")) < POLICY_FROM


def moved_release_problems(releases: Path, path: Path, version: str) -> list[str]:
    """A version file from before the policy: every file it names is in its folder, and the folder holds nothing else."""
    named = {_scalar(m.group(1)) for line in path.read_text(encoding="utf-8").splitlines() if (m := REFERENCE.match(line))}
    problems = [f"names {n}, which is not in releases/{version}/" for n in sorted(named) if not n.startswith(f"{version}/")]
    problems += [f"names {n}, which does not exist" for n in sorted(named) if not (releases / n).is_file()]
    folder = releases / version
    kept = {p.relative_to(releases).as_posix() for p in folder.rglob("*") if p.is_file()} if folder.is_dir() else set()
    problems += [f"{n} is in the folder and not named" for n in sorted(kept - named)]
    return problems


def version_files(tree: Path) -> list[Path]:
    releases = tree / "releases"
    return sorted(p for p in releases.glob("*.yaml")) if releases.is_dir() else []


def release_tree_problems(tree: Path) -> list[str]:
    """Problems with the releases/ folder of one tree."""
    releases = tree / "releases"
    if not releases.is_dir():
        return []
    rel = shown(tree)
    master = next((tree / name for name in ("db.changelog-master.yaml", "master.xml") if (tree / name).is_file()), None)
    master_text = master.read_text(encoding="utf-8") if master else ""
    problems: list[str] = []
    for path in sorted(releases.iterdir()):
        name = path.name
        if name == ".gitkeep" or path.is_dir():
            continue
        match = VERSION_FILE.match(name)
        if not match:
            problems.append(f"{rel}/releases/{name}: not <version>.yaml")
            continue
        if f"releases/{name}" not in master_text:
            problems.append(f"{rel}/releases/{name}: not included by the master")
    for path in version_files(tree):
        match = VERSION_FILE.match(path.name)
        if not match:
            continue
        version = match.group(1)
        if predates_policy(version):
            problems += [f"{rel}/releases/{path.name}: {p}" for p in moved_release_problems(releases, path, version)]
            continue
        found, references, read = read_version_file(path.read_text(encoding="utf-8"))
        problems += [f"{rel}/releases/{path.name}: {p}" for p in read]
        problems += [
            f"{rel}/releases/{path.name}: {c.id}: {p}" for c in found for p in release_problems(version, c)
        ]
        problems += [
            f"{rel}/releases/{path.name}: calls {r}; write the SQL inline in a `sql:` change"
            for r in references
        ]
    problems += [
        f"{rel}/releases/{p.relative_to(releases).as_posix()}: no releases/<version>/ folder; write the SQL inline"
        for p in sorted(releases.rglob("*"))
        if p.is_file() and p.parent != releases and not predates_policy(p.relative_to(releases).parts[0])
    ]
    return problems


class LogicalPathTest(unittest.TestCase):
    def test_sql_reader_matches_liquibase_headers(self) -> None:
        text = "--changeset sitmun:a\n-- changeset bob:b\n  --ChangeSet c:d logicalFilePath:x\n-- a changeset note\n"
        self.assertEqual(
            [Changeset("a", "sitmun", None), Changeset("b", "bob", None), Changeset("d", "c", "x")],
            sql_changesets(text),
        )

    def test_version_reader_takes_block_changesets_and_their_own_fields(self) -> None:
        text = (
            "databaseChangeLog:\n"
            "  - changeSet:  # why\n"
            "      id: '1.3.1-375-legend-type'\n"
            "      author: sitmun\n"
            "      logicalFilePath: master.xml\n"
            "      changes:\n"
            "        - loadData:\n"
            "            columns:\n"
            "              - column:\n"
            "                  id: nested\n"
            "            file: 1.3.1/rows.csv\n"
            "        - sqlFile:\n"
            "            path: 1.3.1/01-fix.sql\n"
        )
        found, references, problems = read_version_file(text)
        self.assertEqual([Changeset("1.3.1-375-legend-type", "sitmun", "master.xml")], found)
        self.assertEqual(["1.3.1/rows.csv", "1.3.1/01-fix.sql"], references)
        self.assertEqual([], problems)

    def test_sql_with_a_property_needs_any_checksum(self) -> None:
        text = (
            "databaseChangeLog:\n"
            "  - changeSet:\n"
            "      id: 9.9.9-1-fix\n"
            "      author: sitmun\n"
            "      logicalFilePath: master.xml\n"
            "      changes:\n"
            "        - sql:\n"
            "            sql: UPDATE t SET x = '${upgrade.defaultLanguage}'\n"
        )
        self.assertEqual(1, len(read_version_file(text)[2]))
        pinned = text.replace("      changes:\n", "      validCheckSum: ANY\n      changes:\n")
        self.assertEqual([], read_version_file(pinned)[2])

    def test_version_reader_rejects_what_it_cannot_read(self) -> None:
        for text in (
            "databaseChangeLog:\n  - changeSet: {id: x, author: me}\n",
            "databaseChangeLog:\n  - include:\n      file: ../changelog/05_x.yaml\n",
            "databaseChangeLog:\n  - includeAll:\n      path: x/\n",
            "databaseChangeLog:\n  -   changeSet:\n        id: x\n",
            "databaseChangeLog: []\n",
        ):
            with self.subTest(text=text):
                self.assertNotEqual([], read_version_file(text)[2])

    def test_release_rules(self) -> None:
        self.assertEqual([], release_problems("1.3.1", Changeset("1.3.1-375-legend-type", "sitmun", "master.xml")))
        self.assertEqual([], release_problems("1.3.1", Changeset("1.3.1-403-restore-postgresql", "sitmun", "master.xml")))
        self.assertEqual(1, len(release_problems("1.3.1", Changeset("1.3.1--", "sitmun", "master.xml"))))
        self.assertEqual(3, len(release_problems("1.3.1", Changeset("legend-type", "other", "releases/1.3.1.yaml"))))

    def test_version_file_calls_no_sql_file(self) -> None:
        inline = (
            "databaseChangeLog:\n"
            "  - changeSet:\n"
            "      id: 9.9.9-1-fix-postgresql\n"
            "      author: sitmun\n"
            "      dbms: postgresql\n"
            "      logicalFilePath: master.xml\n"
            "      changes:\n"
            "        - sql:\n"
            "            splitStatements: false\n"
            "            stripComments: false\n"
            "            sql: SELECT 1\n"
        )
        called = inline.replace(
            "        - sql:\n",
            "        - sqlFile:\n            path: 9.9.9/01-fix.postgresql.sql\n            relativeToChangelogFile: true\n",
        ).replace("            sql: SELECT 1\n", "")
        for text, sql_file, expected in (
            (inline, False, []),
            (called, True, ["releases/9.9.9.yaml: calls 9.9.9/01-fix.postgresql.sql", "releases/9.9.9/01-fix.postgresql.sql"]),
            (inline, True, ["releases/9.9.9/01-fix.postgresql.sql"]),
        ):
            with self.subTest(sql_file=sql_file, calls=text is called), tempfile.TemporaryDirectory() as directory:
                tree = Path(directory)
                (tree / "releases").mkdir()
                (tree / "master.xml").write_text('<include file="releases/9.9.9.yaml"/>\n', encoding="utf-8")
                (tree / "releases/9.9.9.yaml").write_text(text, encoding="utf-8")
                if sql_file:
                    (tree / "releases/9.9.9").mkdir()
                    (tree / "releases/9.9.9/01-fix.postgresql.sql").write_text("SELECT 1;\n", encoding="utf-8")
                problems = release_tree_problems(tree)
                self.assertEqual(len(expected), len(problems), problems)
                for want, got in zip(expected, problems):
                    self.assertIn(want, got)

    def test_a_version_file_from_before_the_policy_keeps_its_folder(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            tree = Path(directory)
            (tree / "releases/1.3.0/baseline").mkdir(parents=True)
            (tree / "master.xml").write_text('<include file="releases/1.3.0.yaml"/>\n', encoding="utf-8")
            (tree / "releases/1.3.0/baseline/01.sql").write_text("SELECT 1;\n", encoding="utf-8")
            (tree / "releases/1.3.0/loose.sql").write_text("--changeset sitmun:a logicalFilePath:master.xml\n", encoding="utf-8")
            version = tree / "releases/1.3.0.yaml"
            body = (
                "databaseChangeLog:\n"
                "  - changeSet:\n"
                "      id: baseline-schema\n"
                "      author: sitmun\n"
                "      logicalFilePath: db/changelog/baseline/01.sql\n"
                "      changes:\n"
                "        - sqlFile:\n"
                "            path: 1.3.0/baseline/01.sql\n"
            )
            include = "  - include:\n      file: 1.3.0/loose.sql\n"
            version.write_text(body + include, encoding="utf-8")
            self.assertEqual([], release_tree_problems(tree))
            version.write_text(body, encoding="utf-8")
            self.assertEqual(1, len(release_tree_problems(tree)))
            version.write_text(body + include.replace("1.3.0/loose.sql", "../loose.sql"), encoding="utf-8")
            self.assertEqual(3, len(release_tree_problems(tree)))

    def test_every_shipped_changeset_names_its_logical_path(self) -> None:
        missing = [
            f"{p.relative_to(CHANGELOG)}: {c.id}"
            for p in sorted(CHANGELOG.rglob("*"))
            if p.is_file()
            for c in changesets(p)
            if c.path is None
        ]
        self.assertEqual([], missing, "\n".join(missing))

    def test_every_release_folder_follows_the_policy(self) -> None:
        problems = [p for tree in TREES for p in release_tree_problems(tree)]
        self.assertEqual([], problems, "\n".join(problems))

    def test_release_changeset_ids_are_unique_across_the_trees(self) -> None:
        seen: dict[str, list[str]] = {}
        releases: set[str] = set()
        for tree in TREES:
            in_releases = {p for p in version_files(tree) if not predates_policy(p.stem)}
            for path in sorted(p for p in tree.rglob("*") if p.is_file()):
                found = read_version_file(path.read_text(encoding="utf-8"))[0] if path in in_releases else changesets(path)
                for c in found:
                    seen.setdefault(c.id, []).append(path.relative_to(ROOT).as_posix())
                    if path in in_releases:
                        releases.add(c.id)
        clashes = [f"{i}: {', '.join(seen[i])}" for i in sorted(releases) if len(seen[i]) > 1]
        self.assertEqual([], clashes, "\n".join(clashes))


if __name__ == "__main__":
    unittest.main()
