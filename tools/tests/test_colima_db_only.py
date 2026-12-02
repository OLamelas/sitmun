"""On macOS the Colima oracle-xe profile runs the database container only.

Its x86_64 VM is emulated: Liquibase, the backend, Gradle and `docker commit`
inside it take several times longer than on the host, so they run in the host's
Docker against the database's published port (tools/bin/check_release_installs.sh).
"""

import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FORBIDDEN = re.compile(r"liquibase/|ghcr\.io/sitmun/backend|sitmun-backend[\w.-]*\.jar|\bgradlew\b")
ARRAY = re.compile(r"^\s*(?:local\s+(?:-a\s+)?)?(\w+)\+?=\((.*)\)\s*$")
FUNCTION = re.compile(r"^\s*(?:function\s+)?(\w+)\s*\(\)\s*\{(.*)\}\s*;?\s*$")


def call(function):
    """A call of a shell function; `command docker` bypasses a `docker` function."""
    return rf"(?<![\w./-])(?<!command ){function}\b"


def logical_lines(text):
    """Comment-free lines with backslash continuations joined."""
    out, buf = [], ""
    for raw in text.splitlines():
        if raw.lstrip().startswith("#"):
            continue
        if raw.endswith("\\"):
            buf += raw[:-1] + " "
            continue
        out.append(buf + raw)
        buf = ""
    if buf:
        out.append(buf)
    return out


def violations(text):
    lines = logical_lines(text)
    arrays, functions = set(), set()

    def colima_ref(body):
        return (
            re.search(r"\bcolima\s+ssh\b.*\bdocker\b", body)
            or any(f'"${{{a}[@]}}"' in body for a in arrays)
            or any(re.search(call(f), body) for f in functions)
        )

    # Two passes so an array derived from a later-defined one is still seen.
    for _ in range(2):
        for line in lines:
            if (m := FUNCTION.match(line)) and colima_ref(m.group(2)):
                functions.add(m.group(1))
            elif (m := ARRAY.match(line)) and colima_ref(m.group(2)):
                arrays.add(m.group(1))

    found = []
    for line in lines:
        if FUNCTION.match(line) or ARRAY.match(line):
            continue
        refs = [rf'"\${{{a}\[@\]}}"' for a in arrays] + [
            call(f) for f in functions
        ]
        for ref in refs:
            m = re.search(ref + r"(.*)", line)
            if not m:
                continue
            rest = m.group(1)
            if FORBIDDEN.search(rest) or re.match(r"\s+commit\b", rest):
                found.append(line.strip())
                break
    return found


def tracked_scripts():
    out = subprocess.run(
        ["git", "-C", str(ROOT), "ls-files", "tools/*.sh", "tools/**/*.sh"],
        capture_output=True, text=True, check=True,
    ).stdout
    return sorted(set(out.split()))


class ColimaRunsDatabaseOnlyTest(unittest.TestCase):
    def test_no_tracked_script_runs_non_database_work_in_colima(self):
        bad = {}
        for rel in tracked_scripts():
            hits = violations((ROOT / rel).read_text())
            if hits:
                bad[rel] = hits
        if bad:
            self.fail("run Liquibase, the backend, Gradle and docker commit on the host:\n" + "\n".join(
                f"{rel}: {hit[:100]}" for rel, hits in bad.items() for hit in hits))

    def test_detector_sees_arrays_derived_arrays_and_functions(self):
        array = 'DOCKER=(colima ssh --profile oracle-xe -- sudo docker)\n'
        self.assertTrue(violations(array + 'lb=("${DOCKER[@]}" run --rm)\n"${lb[@]}" \\\n  liquibase/liquibase:4.29 update\n'))
        self.assertTrue(violations(array + '"${DOCKER[@]}" commit "$NAME" img\n'))
        self.assertTrue(violations(array + '"${DOCKER[@]}" run -d ghcr.io/sitmun/backend:1.3.0\n'))
        fn = 'docker() { colima ssh --profile oracle-xe -- sudo docker "$@"; }\n'
        self.assertTrue(violations(fn + 'local -a cmd=(docker run --rm)\n"${cmd[@]}" liquibase/liquibase:4.29\n'))

    def test_detector_allows_database_in_colima_and_liquibase_on_host(self):
        db = 'DB=(colima ssh --profile oracle-xe -- sudo docker)\n"${DB[@]}" run -d -p 15332:1521 gvenzl/oracle-xe:11\n'
        self.assertEqual([], violations(db + 'lb=(docker run --rm --add-host=host.docker.internal:host-gateway)\n"${lb[@]}" liquibase/liquibase:4.31.1\n'))
        fn = 'docker() { colima ssh --profile oracle-xe -- sudo docker "$@"; }\n'
        self.assertEqual([], violations(fn + 'cmd=(command docker run --rm)\n"${cmd[@]}" liquibase/liquibase:4.29\n'))


if __name__ == "__main__":
    unittest.main()
