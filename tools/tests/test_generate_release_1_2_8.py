#!/usr/bin/env python3
"""releases/1.2.8.yaml is what the generator writes from the 1.2.8 and 1.2.9 stack tags."""

from __future__ import annotations

import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/bin"))

import generate_release_1_2_8 as generator  # noqa: E402

SQL = """--liquibase formatted sql
--changeset sitmun:14
CREATE TABLE STM_LITERAL_TRANSLATION (LTR_ID INT4 NOT NULL);
--rollback DROP TABLE STM_LITERAL_TRANSLATION;

--changeset sitmun:17-varchar-oracle dbms:oracle splitStatements:false endDelimiter:/
--preconditions onFail:MARK_RAN
--precondition-table-exists table:STM_LITERAL_TRANSLATION
BEGIN
  NULL;
END;
/

--changeset sitmun:18-seed-postgresql dbms:postgresql
--preconditions onFail:MARK_RAN
--precondition-sql-check expectedResult:0 SELECT COUNT(*) FROM STM_LITERAL_TRANSLATION WHERE LTR_LITERAL = 'No data'
INSERT INTO STM_LITERAL_TRANSLATION VALUES (1);
"""

YAML = """databaseChangeLog:
  - changeSet:
      id: 3
      author: sitmun
      runOnChange: true
      changes:
        - loadUpdateData:
            file: 03_task_types/STM_TSK_TYP.csv
            relativeToChangelogFile: true
  - changeSet:
      id: 11_template_reference_alias
      author: sitmun
      preConditions:
        - onFail: MARK_RAN
          not:
            - columnExists:
                tableName: STM_TASKREL
                columnName: TAR_ALIAS
      changes:
        - addColumn:
            tableName: STM_TASKREL
      rollback:
        - dropColumn:
            tableName: STM_TASKREL
            columnName: TAR_ALIAS
"""


class GenerateRelease128Test(unittest.TestCase):
    def test_guard_matches_by_id_and_author_and_leaves_1_1_and_1_2_1_out(self) -> None:
        guard = generator.guard("14")
        self.assertNotIn("filename", guard.lower())
        self.assertIn("b.id = '1' AND b.author = 'sitmun'", guard)
        self.assertIn("a.id = '8'", guard)
        self.assertIn("d.id = '14'", guard)

    def test_sql_changesets_become_inline_guarded_entries_of_their_dialect(self) -> None:
        postgres = dict(generator.from_sql(SQL, "postgresql"))
        oracle = dict(generator.from_sql(SQL, "oracle"))
        self.assertEqual(["14", "18-seed-postgresql"], list(postgres))
        self.assertEqual(["14", "17-varchar-oracle"], list(oracle))
        entry = postgres["14"]
        self.assertIn("id: 1.2.8-14-postgresql\n", entry)
        self.assertIn("dbms: postgresql\n      logicalFilePath: master.xml\n      runOrder: first\n", entry)
        self.assertIn("CREATE TABLE STM_LITERAL_TRANSLATION", entry)
        self.assertNotIn("rollback", entry)
        self.assertIn("id: 1.2.8-18-seed-postgresql\n", postgres["18-seed-postgresql"])

    def test_the_guard_comes_before_a_release_precondition(self) -> None:
        entry = dict(generator.from_sql(SQL, "postgresql"))["18-seed-postgresql"]
        self.assertLess(entry.index("databasechangelog b"), entry.index("LTR_LITERAL = 'No data'"))
        entry = dict(generator.from_yaml(YAML, "oracle"))["11_template_reference_alias"]
        self.assertLess(entry.index("databasechangelog b"), entry.index("columnExists"))

    def test_an_unsplit_block_loses_its_closing_delimiter(self) -> None:
        entry = dict(generator.from_sql(SQL, "oracle"))["17-varchar-oracle"]
        self.assertIn("splitStatements: false", entry)
        self.assertIn("tableExists:\n            tableName: STM_LITERAL_TRANSLATION\n", entry)
        self.assertTrue(entry.rstrip().endswith("END;"), entry)
        self.assertNotIn("endDelimiter", entry)

    def test_yaml_changesets_keep_their_changes_and_drop_what_made_them_run_again(self) -> None:
        found = dict(generator.from_yaml(YAML, "oracle"))
        seed = found["3"]
        self.assertIn("id: 1.2.8-3-oracle\n", seed)
        self.assertNotIn("runOnChange", seed)
        self.assertIn("preConditions:\n        - onFail: CONTINUE\n        - sqlCheck:", seed)
        alias = found["11_template_reference_alias"]
        self.assertNotIn("rollback", alias)
        self.assertIn("        - not:\n            - columnExists:", alias)
        self.assertEqual(1, alias.count("onFail"))

    def test_record_writes_each_row_once_under_its_release_file(self) -> None:
        entry = generator.record("postgresql", [("14", "changelog/14_add_literal_translations.sql")])
        self.assertIn("SELECT '14', 'sitmun', 'changelog/14_add_literal_translations.sql'", entry)
        self.assertIn("NOT EXISTS (SELECT 1 FROM databasechangelog d WHERE d.id = '14'", entry)
        self.assertIn("'MARK_RAN'", entry)

    def test_oracle_gets_the_app_tree_columns_the_frozen_catch_up_compiles_against(self) -> None:
        entry = generator.app_tree_columns()
        self.assertIn("id: 1.2.8-app-tree-columns-oracle\n", entry)
        self.assertIn("ADD (ATR_ID NUMBER(10, 0), ATR_ORDER NUMBER(10, 0))", entry)
        self.assertIn("column_name = 'ATR_ID'", entry)
        text = (generator.RELEASES / "1.2.8.yaml").read_text(encoding="utf-8")
        self.assertEqual(1, text.count("1.2.8-app-tree-columns-"))
        self.assertLess(text.index("1.2.8-app-tree-columns-oracle"), text.index("1.2.8-record-changelog-rows-oracle"))

    def test_built_in_rows_are_added_only_when_missing_and_never_overwrite(self) -> None:
        types = "TTY_ID,TTY_NAME,TTY_TITLE,TTY_ENABLED,TTY_PARENTID,TTY_ORDER\n4,localizador,Locator,1,,6\n6,moreInfo,More Info,true,,4\n"
        controls = "TUI_ID,TUI_NAME,TUI_TOOLTIP,TUI_ORDER,TUI_TYPE\n31,sitmun.moreInfo,More Info,0,moreInfo\n32,sitmun.locator,Locator,0,locator\n"
        read = lambda dialect, version, name: types if "TSK_TYP" in name else controls  # noqa: E731
        postgres = generator.built_in_rows("postgresql", read)
        oracle = generator.built_in_rows("oracle", read)
        self.assertIn("SELECT 6, 'moreInfo', 'More Info', TRUE, 4\n", postgres)
        self.assertIn("SELECT 4, 'localizador', 'Locator', 1, 6 FROM dual\n", oracle)
        self.assertIn("WHERE NOT EXISTS (SELECT 1 FROM STM_TSK_TYP WHERE TTY_ID = 6 OR TTY_NAME = 'moreInfo');", postgres)
        self.assertIn("WHERE NOT EXISTS (SELECT 1 FROM STM_TSK_UI WHERE TUI_NAME = 'sitmun.locator');", postgres)
        self.assertIn("THEN (SELECT MAX(TUI_ID) + 1 FROM STM_TSK_UI) ELSE 32 END", postgres)
        self.assertEqual(1, postgres.count("UPDATE STM_TSK_UI"))
        self.assertIn("WHERE SEQ_NAME = 'TUI_ID' AND SEQ_COUNT <= (SELECT MAX(TUI_ID) FROM STM_TSK_UI);", postgres)
        self.assertIn("WHERE SEQ_NAME = 'TTY_ID' AND SEQ_COUNT <= (SELECT MAX(TTY_ID) FROM STM_TSK_TYP);", postgres)
        self.assertIn("WHERE TUI_NAME = 'sitna.moreInfo'", postgres)

    def test_the_entry_loads_no_seed_file_and_touches_no_setting_or_user(self) -> None:
        text = (generator.RELEASES / "1.2.8.yaml").read_text(encoding="utf-8")
        for gone in ("loadUpdateData", "loadData", ".csv", "TMP_TRA_UPLOAD", "DELETE FROM STM_LANGUAGE"):
            self.assertNotIn(gone, text)
        self.assertFalse((generator.RELEASES / "1.2.8").exists())
        writes = re.findall(r"(?im)^\s*(?:INSERT INTO|UPDATE|DELETE FROM|MERGE INTO)\s+(\w+)", text)
        self.assertNotIn("STM_CONF", {table.upper() for table in writes})
        self.assertNotIn("STM_USER", {table.upper() for table in writes})

    def test_preflight_refuses_first_with_the_messages_of_the_later_steps(self) -> None:
        text = (generator.RELEASES / "1.2.8.yaml").read_text(encoding="utf-8")
        for dialect in generator.DIALECTS:
            entry = generator.preflight(dialect)
            self.assertIn("validCheckSum: ANY\n", entry)
            self.assertIn("${upgrade.defaultLanguage}", entry)
            for message in ("fix STM_CONF or the variable", "shared geo_styid on cartography ids"):
                self.assertIn(message, entry, dialect)
            self.assertNotIn("stm_log", entry.lower())
            first = re.search(rf"(?m)^      id: (1\.2\.8-\S+-{dialect})$", text).group(1)
            self.assertEqual(f"1.2.8-preflight-{dialect}", first)
        self.assertLess(text.index("name: upgrade.defaultLanguage"), text.index("  - changeSet:"))

    def test_shipped_entry_is_the_generated_one(self) -> None:
        for version in ("1.2.8", "1.2.9"):
            tag = generator.TAG + version
            found = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "-q", "--verify", tag], capture_output=True)
            self.assertEqual(0, found.returncode, f"fetch the tag {tag}")
        self.assertEqual(generator.release(), (generator.RELEASES / "1.2.8.yaml").read_text(encoding="utf-8"))

    def test_every_shipped_changeset_runs_first_under_master_xml(self) -> None:
        text = (generator.RELEASES / "1.2.8.yaml").read_text(encoding="utf-8")
        blocks = re.split(r"(?m)^  - changeSet:\n", text)[1:]
        self.assertEqual(50, len(blocks))
        ids = [re.search(r"(?m)^      id: (\S+)$", block).group(1) for block in blocks]
        self.assertEqual(len(ids), len(set(ids)))
        for name, block in zip(ids, blocks):
            self.assertRegex(name, r"^1\.2\.8-[a-z0-9-]+-(postgresql|oracle)$")
            for line in ("author: sitmun", "logicalFilePath: master.xml", "runOrder: first", "- onFail: CONTINUE"):
                self.assertIn(f"{line}\n", block, name)
            self.assertRegex(block, r"(?m)^      dbms: (postgresql|oracle)$", name)
            self.assertNotIn("runOnChange", block, name)
            self.assertNotIn("runAlways", block, name)
            self.assertNotIn("onFail: MARK_RAN", block, name)
            self.assertNotIn("onError", block, name)


if __name__ == "__main__":
    unittest.main()
