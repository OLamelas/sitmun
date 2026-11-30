#!/usr/bin/env python3
"""releases/1.2.2.yaml is what the generator writes from the 1.2.1 stack tag and the measured differences."""

from __future__ import annotations

import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/bin"))

import generate_release_1_2_2 as generator  # noqa: E402
import generate_release_1_2_8 as release_128  # noqa: E402


def generator_legacy():
    import generate_legacy_upgrade

    return generate_legacy_upgrade


class GenerateRelease122Test(unittest.TestCase):
    def shipped(self) -> str:
        return (generator.RELEASES / "1.2.2.yaml").read_text(encoding="utf-8")

    def test_shipped_entry_is_the_generated_one(self) -> None:
        tag = release_128.TAG + "1.2.1"
        found = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "-q", "--verify", tag], capture_output=True)
        self.assertEqual(0, found.returncode, f"fetch the tag {tag}")
        self.assertEqual(generator.release(), self.shipped())

    def test_it_runs_only_on_the_1_1_1_changelog(self) -> None:
        guard = release_128.guard(generator.NEVER, generator.BEFORE_1_2_2)
        self.assertIn("b.id = '8'", guard)
        self.assertIn("c.id = '21'", guard)
        self.assertIn("NOT EXISTS (SELECT 1 FROM databasechangelog d WHERE d.id = '33'", guard)
        self.assertNotIn("filename", guard.lower())
        blocks = re.split(r"(?m)^  - changeSet:\n", self.shipped())[1:]
        self.assertEqual(43, len(blocks))
        for block in blocks:
            name = re.search(r"(?m)^      id: (\S+)$", block).group(1)
            self.assertRegex(name, r"^1\.2\.2-[a-z0-9-]+-(postgresql|oracle)$")
            self.assertIn("b.id = '8' AND b.author = 'sitmun' AND EXISTS", block, name)
            for line in ("logicalFilePath: master.xml", "runOrder: first", "- onFail: CONTINUE"):
                self.assertIn(f"{line}\n", block, name)

    def test_it_refuses_first_and_converts_the_changelog_last(self) -> None:
        for dialect in generator.DIALECTS:
            ids = [i for i in re.findall(r"(?m)^      id: (\S+)$", self.shipped()) if i.endswith(dialect)]
            self.assertEqual(f"1.2.2-preflight-{dialect}", ids[0])
            self.assertEqual(f"1.2.2-changelog-{dialect}", ids[-1])
            self.assertLess(ids.index(f"1.2.2-32-1-{dialect}"), ids.index(f"1.2.2-schema-{dialect}"))

    def test_preflight_lists_empty_values_in_columns_that_become_required(self) -> None:
        for dialect in generator.DIALECTS:
            entry = generator.preflight(dialect, generator.facts("columns", dialect))
            self.assertIn("validCheckSum: ANY\n", entry)
            self.assertIn("fix STM_CONF or the variable", entry)
            self.assertIn("'stm_app_bckg', 'abc_appid'", entry)
            self.assertIn("upgrade from 1.2.1 or earlier: fix these columns first", entry)
            self.assertNotIn("longer than", entry)

    def test_no_column_gets_shorter(self) -> None:
        widened = {(t, c): size for t, c, size in generator_legacy().ORA_WIDEN}
        for dialect in generator.DIALECTS:
            columns = generator.facts("columns", dialect)
            entry = generator.schema(dialect, columns, generator.facts("constraints", dialect))
            for column in columns:
                if column["length"] and int(column["length"]) < int(column["length_1_2_1"]):
                    key = (column["table"], column["column"])
                    self.assertEqual(int(column["length_1_2_1"]), widened.get(key), f"{dialect} {key}")
                    self.assertNotIn(f"{column['column']} TYPE varchar({column['length']})", entry)
                    self.assertNotIn(f"'{column['column'].upper()}', {column['length']})", entry)

    def test_schema_replaces_every_key_with_the_1_2_2_one(self) -> None:
        for dialect in generator.DIALECTS:
            columns, constraints = generator.facts("columns", dialect), generator.facts("constraints", dialect)
            entry = generator.schema(dialect, columns, constraints)
            for constraint in constraints:
                self.assertEqual(1, entry.count(f"ADD CONSTRAINT {constraint['name']} "), constraint["name"])
            self.assertNotIn("stm_log_fk", entry.lower())
        postgres = generator.schema("postgresql", generator.facts("columns", "postgresql"), generator.facts("constraints", "postgresql"))
        self.assertIn("contype IN ('f', 'u')", postgres)
        self.assertIn("ALTER TABLE stm_codelist ALTER COLUMN cod_list TYPE varchar(250);", postgres)
        self.assertIn("ALTER TABLE stm_app ALTER COLUMN app_name SET NOT NULL;", postgres)
        self.assertLess(postgres.index("ADD CONSTRAINT stm_ggi_gi_pkey"), postgres.index("ADD CONSTRAINT stm_app_fk_use"))
        oracle = generator.schema("oracle", generator.facts("columns", "oracle"), generator.facts("constraints", "oracle"))
        self.assertIn("constraint_type IN ('R', 'U')", oracle)
        self.assertIn("require('STM_APP_BCKG', 'ABC_APPID');", oracle)

    def test_each_statement_ends_once_and_a_block_stays_whole(self) -> None:
        lines = ["ALTER TABLE a ADD b int;", "DO $$", "BEGIN", "  PERFORM 1;", "END $$;", "COMMENT ON TABLE a IS NULL;"]
        self.assertEqual(
            ["ALTER TABLE a ADD b int;", "@end", "DO $$", "BEGIN", "  PERFORM 1;", "END $$;", "@end", "COMMENT ON TABLE a IS NULL;", "@end"],
            generator.statements(lines),
        )

    def test_built_in_rows_rename_only_a_name_1_2_1_shipped(self) -> None:
        entry = generator.built_in_rows("postgresql")
        self.assertIn("SELECT 0, 'edit', 'Edit', 1, 3 FROM dual", generator.built_in_rows("oracle"))
        self.assertIn("SET TTY_NAME = 'basic' WHERE TTY_ID = 1 AND TTY_NAME = 'básica'", entry)
        self.assertIn("SELECT 0, 'edit', 'Edit', TRUE, 3", entry)
        self.assertEqual(3, entry.count("UPDATE STM_TSK_TYP"))

    def test_changelog_sets_the_old_rows_aside_and_records_the_baseline(self) -> None:
        entry = generator.changelog("postgresql")
        self.assertIn("SET id = 'before-1.2.2-' || id", entry)
        self.assertIn("id NOT LIKE '1.%'", entry)
        for position, name in enumerate(generator.BASELINE_FILES, 1):
            self.assertIn(f"SELECT '{position}', 'sitmun', '{name.format(dialect='postgresql')}'", entry)

    def test_the_master_runs_it_before_the_1_2_8_entry(self) -> None:
        master = (generator.RELEASES.parent / "db.changelog-master.yaml").read_text(encoding="utf-8")
        self.assertLess(master.index("releases/1.2.2.yaml"), master.index("releases/1.2.8.yaml"))


if __name__ == "__main__":
    unittest.main()
