#!/usr/bin/env python3
"""Write releases/1.2.2.yaml of the shipped tree: what a 1.1.1 to 1.2.1 database needs to count as 1.2.2.

1.2.2 started again from a new baseline, and no release converted a 1.2.1 database to it. The two have
the same tables and columns. They differ in column settings, in keys, and in the changelog rows. This
entry, on a database that has the 1.1.1 changelog (rows 8 and 21 by `sitmun`):

- refuses first, for the reasons the later steps would and for an empty value in a column that becomes required;
- runs the changesets 22 to 32 that 1.2.0 added, on a 1.1.1 database;
- aligns the columns and the keys with 1.2.2, from tools/seed-data/upgrade/1.2.1-to-1.2.2/;
- renames the three task types 1.2.2 renamed, and adds the `edit` type;
- sets the old changelog rows aside and records the seven rows of the 1.2.2 baseline.

After it, releases/1.2.8.yaml sees a 1.2.2 database. Every changeset has `runOrder: first`.

Needs the tag legacy/sitmun-application-stack/sitmun-application-stack/1.2.1.
"""

from __future__ import annotations

import csv
import subprocess
from pathlib import Path

import generate_release_1_2_8 as release_128

ROOT = Path(__file__).resolve().parents[2]
RELEASES = ROOT / "sitmun-backend/src/main/resources/db/changelog/releases"
FACTS = ROOT / "tools/seed-data/upgrade/1.2.1-to-1.2.2"
VERSION = "1.2.2"
DIALECTS = ("postgresql", "oracle")
# Row 8 is in every 1.1.0 to 1.2.1 changelog and never in a 1.2.2 one. Row 21 came with 1.1.1:
# a 1.1.0 install stops before it. Row 33 is only in the stack development profile, which shares
# rows 1 to 32-1 with these releases and has no upgrade.
BEFORE_1_2_2 = (
    "b.id = '8' AND b.author = 'sitmun'"
    " AND EXISTS (SELECT 1 FROM databasechangelog c WHERE c.id = '21' AND c.author = 'sitmun')"
    " AND NOT EXISTS (SELECT 1 FROM databasechangelog d WHERE d.id = '33' AND d.author = 'sitmun')"
)
# A row no release wrote: present once this entry has converted the changelog.
NEVER = "1.2.2-not-a-release-row"
ADDED_IN_1_2_0 = (
    "22_add_additional.data.sql",
    "23_update_recovery_token.sql",
    "24_update_control_names.sql",
    "25_replace_silme_with_standard_controls.sql",
    "26_update_task_names.sql",
    "27_align_controls_with_viewer.sql",
    "28_update_search_task_params.sql",
    "29_align_task_names_with_core.sql",
    "30_align_task_ids_with_core.sql",
    "31_align_task_ui_with_core.sql",
    "32_remove_div_from_task_params.sql",
)
BASELINE_FILES = (
    "changelog/01_schema.{dialect}.sql",
    "changelog/02_codelists.yaml",
    "changelog/03_task_types.yaml",
    "changelog/04_seed_data.yaml",
    "changelog/05_translations.yaml",
    "changelog/06_params.yaml",
    "changelog/07_sequences.yaml",
)
# id, the name 1.2.1 shipped, the name from 1.2.2 on. The application finds a task type by name.
TASK_TYPES_RENAMED = ((1, "básica", "basic"), (5, "consulta", "query"), (6, "mas info", "moreInfo"))
HEADER = (
    "# Written by tools/bin/generate_release_1_2_2.py from tools/seed-data/upgrade/1.2.1-to-1.2.2/\n"
    "# and the 1.2.1 stack tag. Runs on a database installed at 1.1.1 to 1.2.1. See docs/database-changelogs.md.\n"
    "databaseChangeLog:\n"
    # releases/1.2.9.yaml declares the same default, but it is read after this file.
    '  - property:\n      name: upgrade.defaultLanguage\n      value: ""\n'
)


def facts(name: str, dialect: str) -> list[dict[str, str]]:
    """The measured difference between a 1.2.1 and a 1.2.2 install on one server: `columns` or `constraints`."""
    with (FACTS / f"{name}.{dialect}.csv").open(newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def show(name: str) -> str:
    path = f"{release_128.TAG}1.2.1:back/backend/config/liquibase/changelog/{name}"
    return subprocess.run(
        ["git", "-C", str(ROOT), "show", path], check=True, capture_output=True, text=True
    ).stdout


def inline(dialect: str, topic: str, sql: str, *, split: bool, any_checksum: bool = False) -> str:
    return release_128.inline(
        dialect, topic, NEVER, sql, split=split, any_checksum=any_checksum, version=VERSION, base=BEFORE_1_2_2
    )


def longer(column: dict[str, str]) -> bool:
    """1.2.2 shortened a few columns, and the 1.2.9 catch-up widens each back to its 1.2.1 length. Those stay as they are."""
    return bool(column["length"]) and int(column["length"]) > int(column["length_1_2_1"])


def preflight(dialect: str, columns: list[dict[str, str]]) -> str:
    """Refuse before anything changes: the later refusals, and an empty value in a column that becomes required."""
    required = [c for c in columns if c["required"]]
    message = "upgrade from 1.2.1 or earlier: fix these columns first:"
    if dialect == "postgresql":
        empty = ", ".join(f"('{c['table']}', '{c['column']}')" for c in required)
        declare = "  target record;\n  found bigint;\n  problems text := '';\n"
        checks = f"""  FOR target IN SELECT * FROM (VALUES {empty}) AS t(tab, col) LOOP
    EXECUTE format('SELECT COUNT(*) FROM %I WHERE %I IS NULL', target.tab, target.col) INTO found;
    IF found > 0 THEN
      problems := problems || ' ' || target.tab || '.' || target.col || ' (' || found || ' empty)';
    END IF;
  END LOOP;
  IF problems <> '' THEN
    RAISE EXCEPTION '{message}%', problems;
  END IF;
"""
    else:
        declare = (
            "  found NUMBER;\n  problems VARCHAR2(4000);\n"
            "  PROCEDURE note(tab VARCHAR2, col VARCHAR2, filter VARCHAR2, what VARCHAR2) IS\n"
            "  BEGIN\n"
            "    EXECUTE IMMEDIATE 'SELECT COUNT(*) FROM ' || tab || ' WHERE ' || filter INTO found;\n"
            "    IF found > 0 AND NVL(LENGTH(problems), 0) < 3800 THEN\n"
            "      problems := problems || ' ' || tab || '.' || col || ' (' || found || ' ' || what || ')';\n"
            "    END IF;\n"
            "  END;\n"
        )
        calls = [f"  note('{c['table']}', '{c['column']}', '{c['column']} IS NULL', 'empty');" for c in required]
        checks = (
            "\n".join(calls)
            + f"\n  IF problems IS NOT NULL THEN\n    RAISE_APPLICATION_ERROR(-20005, '{message}' || problems);\n  END IF;\n"
        )
    return inline(
        dialect, "preflight", release_128.preflight_block(dialect, declare, checks), split=False, any_checksum=True
    )


def oracle_schema(columns: list[dict[str, str]], constraints: list[dict[str, str]]) -> str:
    """One block: Oracle refuses to set a rule a column already has, so each change looks first."""
    lines = [
        "DECLARE",
        "  PROCEDURE run(statement VARCHAR2) IS",
        "  BEGIN",
        "    EXECUTE IMMEDIATE statement;",
        "  END;",
        "  PROCEDURE resize(tab VARCHAR2, col VARCHAR2, wanted NUMBER) IS",
        "    current_size NUMBER;",
        "  BEGIN",
        "    SELECT char_length INTO current_size FROM user_tab_columns WHERE table_name = tab AND column_name = col;",
        "    IF current_size <> wanted THEN",
        "      run('ALTER TABLE ' || tab || ' MODIFY ' || col || ' VARCHAR2(' || wanted || ' CHAR)');",
        "    END IF;",
        "  END;",
        "  PROCEDURE require(tab VARCHAR2, col VARCHAR2) IS",
        "    optional VARCHAR2(1);",
        "  BEGIN",
        "    SELECT nullable INTO optional FROM user_tab_columns WHERE table_name = tab AND column_name = col;",
        "    IF optional = 'Y' THEN",
        "      run('ALTER TABLE ' || tab || ' MODIFY ' || col || ' NOT NULL');",
        "    END IF;",
        "  END;",
        "BEGIN",
        "  FOR key IN (SELECT table_name, constraint_name FROM user_constraints",
        "              WHERE SUBSTR(table_name, 1, 4) = 'STM_' AND constraint_type IN ('R', 'U')",
        "              ORDER BY constraint_type) LOOP",
        "    run('ALTER TABLE ' || key.table_name || ' DROP CONSTRAINT \"' || key.constraint_name || '\"');",
        "  END LOOP;",
    ]
    for column in columns:
        table, name = column["table"].upper(), column["column"].upper()
        if longer(column):
            lines.append(f"  resize('{table}', '{name}', {column['length']});")
        if column["default"]:
            lines.append(f"  run('ALTER TABLE {table} MODIFY {name} DEFAULT {column['default']}');")
        if column["required"]:
            lines.append(f"  require('{table}', '{name}');")
    order = {"UNIQUE": 0, "FOREIGN": 1}
    for constraint in sorted(constraints, key=lambda c: order[c["definition"].split()[0]]):
        lines.append(
            f"  run('ALTER TABLE {constraint['table']} ADD CONSTRAINT {constraint['name']} {constraint['definition']}');"
        )
    lines.append("END;")
    return inline("oracle", "schema", "\n".join(lines), split=False)


def schema(dialect: str, columns: list[dict[str, str]], constraints: list[dict[str, str]]) -> str:
    """Give the columns and keys the 1.2.2 definition. Every foreign key and unique key is replaced."""
    if dialect == "oracle":
        return oracle_schema(columns, constraints)
    lines = []
    for column in columns:
        target = f"ALTER TABLE {column['table']} ALTER COLUMN {column['column']}"
        if longer(column):
            lines.append(f"{target} TYPE varchar({column['length']});")
        if column["default"]:
            lines.append(f"{target} SET DEFAULT {column['default']};")
        if column["required"]:
            lines.append(f"{target} SET NOT NULL;")
    lines += [
        "DO $$",
        "DECLARE",
        "  key record;",
        "BEGIN",
        "  FOR key IN SELECT conrelid::regclass AS tab, conname FROM pg_constraint",
        "    WHERE connamespace = current_schema()::regnamespace AND conrelid::regclass::text LIKE 'stm\\_%'",
        "      AND (contype IN ('f', 'u') OR (contype = 'p' AND conrelid = 'stm_ggi_gi'::regclass))",
        "    ORDER BY contype",
        "  LOOP",
        "    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', key.tab, key.conname);",
        "  END LOOP;",
        # 1.2.2 declares its timestamps as timestamp(6). The value kept is the same.
        "  FOR key IN SELECT attrelid::regclass AS tab, attname AS conname FROM pg_attribute",
        "    WHERE attrelid::regclass::text LIKE 'stm\\_%' AND atttypid = 'timestamp'::regtype AND atttypmod = -1",
        "      AND attnum > 0 AND NOT attisdropped",
        "      AND attrelid IN (SELECT oid FROM pg_class WHERE relkind = 'r' AND relnamespace = current_schema()::regnamespace)",
        "  LOOP",
        "    EXECUTE format('ALTER TABLE %s ALTER COLUMN %I TYPE timestamp(6)', key.tab, key.conname);",
        "  END LOOP;",
        "END $$;",
    ]
    order = {"PRIMARY": 0, "UNIQUE": 1, "FOREIGN": 2}
    for constraint in sorted(constraints, key=lambda c: order[c["definition"].split()[0]]):
        lines.append(
            f"ALTER TABLE {constraint['table']} ADD CONSTRAINT {constraint['name']} {constraint['definition']};"
        )
    lines += [
        "COMMENT ON COLUMN stm_territory.ter_description IS NULL;",
        "COMMENT ON COLUMN stm_tree_nod.tno_mapping IS NULL;",
    ]
    return (
        release_128.header("schema", "postgresql", VERSION)
        + "      preConditions:\n"
        + release_128.ON_FAIL
        + release_128.sql_check("1", release_128.guard(NEVER, BEFORE_1_2_2))
        + "      changes:\n        - sql:\n            splitStatements: true\n            stripComments: false\n"
        + '            endDelimiter: "\\n@end"\n'
        + "            sql: |\n"
        + "".join(f"              {line}\n" for line in statements(lines))
    )


def statements(lines: list[str]) -> list[str]:
    """One `@end` after each statement: the block holds semicolons of its own."""
    out, block = [], False
    for line in lines:
        out.append(line)
        if line == "DO $$":
            block = True
        if (block and line == "END $$;") or (not block and line.endswith(";")):
            out.append("@end")
            block = False
    return out


def built_in_rows(dialect: str) -> str:
    renames = [
        f"UPDATE STM_TSK_TYP SET TTY_NAME = '{new}' WHERE TTY_ID = {type_id} AND TTY_NAME = '{old}'\n"
        f"  AND NOT EXISTS (SELECT 1 FROM STM_TSK_TYP WHERE TTY_NAME = '{new}');"
        for type_id, old, new in TASK_TYPES_RENAMED
    ]
    enabled, one_row = ("1", " FROM dual") if dialect == "oracle" else ("TRUE", "")
    edit = (
        "INSERT INTO STM_TSK_TYP (TTY_ID, TTY_NAME, TTY_TITLE, TTY_ENABLED, TTY_ORDER)\n"
        f"SELECT 0, 'edit', 'Edit', {enabled}, 3{one_row}\n"
        "WHERE NOT EXISTS (SELECT 1 FROM STM_TSK_TYP WHERE TTY_ID = 0 OR TTY_NAME = 'edit');"
    )
    return inline(dialect, "built-in-rows", "\n".join([*renames, edit]), split=True)


def changelog(dialect: str) -> str:
    """Set the 1.1.1 to 1.2.1 rows aside and record the seven baseline rows.

    The old ids 14, 15 and 16 are also ids of 1.2.8 changesets, and the version check counts rows by id.
    """
    lines = [
        "UPDATE databasechangelog SET id = 'before-1.2.2-' || id, comments = 'renamed by releases/1.2.2.yaml'",
        "WHERE author = 'sitmun' AND id NOT LIKE '1.%' AND id NOT LIKE 'before-1.2.2-%';",
    ]
    for position, filename in enumerate(BASELINE_FILES, 1):
        lines += [
            "INSERT INTO databasechangelog (id, author, filename, dateexecuted, orderexecuted, exectype, md5sum,"
            " description, comments, liquibase, deployment_id)",
            f"SELECT '{position}', 'sitmun', '{filename.format(dialect=dialect)}', CURRENT_TIMESTAMP,"
            f" MAX(orderexecuted) + {position}, 'MARK_RAN', NULL, 'sql',"
            " 'converted from 1.2.1 by releases/1.2.2.yaml', MAX(liquibase), MAX(deployment_id)",
            "FROM databasechangelog;",
        ]
    return inline(dialect, "changelog", "\n".join(lines), split=True)


def release(read=show) -> str:
    entries = []
    for dialect in DIALECTS:
        columns, constraints = facts("columns", dialect), facts("constraints", dialect)
        entries.append(preflight(dialect, columns))
        for name in ADDED_IN_1_2_0:
            entries += [
                entry
                for _, entry in release_128.from_sql(read(name), dialect, version=VERSION, base=BEFORE_1_2_2)
            ]
        entries += [schema(dialect, columns, constraints), built_in_rows(dialect), changelog(dialect)]
    return HEADER + "".join(entries)


def main() -> None:
    (RELEASES / "1.2.2.yaml").write_text(release(), encoding="utf-8")
    print(f"wrote {RELEASES / '1.2.2.yaml'}")


if __name__ == "__main__":
    main()
