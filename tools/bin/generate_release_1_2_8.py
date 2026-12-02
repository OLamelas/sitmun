#!/usr/bin/env python3
"""Write releases/1.2.8.yaml of the shipped tree from the stack release tags.

A database installed at 1.2.2 to 1.2.7 has the seven base changesets and none of
the 1.2.8 ones, and the frozen 1.3.0 version check refuses it. This entry gives
it what 1.2.8 has and it lacks:

- the built-in rows later 1.2.x releases added by editing the seed files in
  place: two task types and two viewer controls. Nothing else in the seed is
  loaded again, so the installation keeps its own values;
- the 1.2.8 changesets 08 to 18;
- the 1.2.8 changelog rows, so the version check reads a 1.2.8 database.

Every changeset has `runOrder: first`: the 1.3.1 restore changesets run the
version check first, and this entry must run before them. Its first changeset
refuses the database for the reasons later steps would, before anything changes.

Needs the tags legacy/sitmun-application-stack/sitmun-application-stack/1.2.8 and 1.2.9.
"""

from __future__ import annotations

import csv
import io
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RELEASES = ROOT / "sitmun-backend/src/main/resources/db/changelog/releases"
TAG = "legacy/sitmun-application-stack/sitmun-application-stack/"
PROFILE = {"postgresql": "postgres", "oracle": "oracle"}
DIALECTS = ("postgresql", "oracle")
# Built-in rows that 1.2.3 and 1.2.7 added to the seed CSVs, which a database installed earlier lacks.
# Measured across the tags: no other seed row or value an older database needs differs from 1.2.9.
TASK_TYPES = ("moreInfo", "localizador")
TASK_UIS = ("sitmun.moreInfo", "sitmun.locator")
# 1.2.3 to 1.2.5 shipped the More Info control under this name.
TASK_UI_RENAMED = ("sitna.moreInfo", "sitmun.moreInfo")
STEPS = (
    "08_application_responsible_institution.sql",
    "09_language_order_enabled_and_labels.yaml",
    "10_add_template_task_type.yaml",
    "11_add_template_reference_alias.yaml",
    "12_add_more_info_advanced_ui_control.yaml",
    "13_add_more_info_advanced_task_type.yaml",
    "14_add_literal_translations.sql",
    "15_add_literal_translation_source_language.sql",
    "16_add_translation_sequences.sql",
    "17_literal_translations_varchar.sql",
    "18_mia_chrome_literals.sql",
)
# The last changeset of the 1.2.8 master, per dialect.
LAST = "18-seed-mia-chrome-binary-placeholder-{dialect}"
# CONTINUE records nothing: these run before the version check, and a database it refuses stays as it was.
# The guard comes first, so a release precondition never reads a table an empty database lacks.
ON_FAIL = "        - onFail: CONTINUE\n"
HEADER = (
    "# Written by tools/bin/generate_release_1_2_8.py from the 1.2.8 and 1.2.9 stack tags.\n"
    "# Runs on a database installed at 1.2.2 to 1.2.7. See docs/database-changelogs.md.\n"
    "databaseChangeLog:\n"
    # releases/1.2.9.yaml declares the same default, but it is read after this file.
    '  - property:\n      name: upgrade.defaultLanguage\n      value: ""\n'
)


def show(dialect: str, version: str, name: str) -> str:
    path = f"{TAG}{version}:profiles/{PROFILE[dialect]}/liquibase/changelog/{name}"
    return subprocess.run(
        ["git", "-C", str(ROOT), "show", path], check=True, capture_output=True, text=True
    ).stdout


# Row 1 by `sitmun` marks the 1.2.2 baseline. 1.1.0 to 1.2.1 also have it, with a row 8 the baseline never had.
BASELINE_1_2_2 = (
    "b.id = '1' AND b.author = 'sitmun'"
    " AND NOT EXISTS (SELECT 1 FROM databasechangelog a WHERE a.id = '8' AND a.author = 'sitmun')"
)


def guard(legacy_id: str, base: str = BASELINE_1_2_2) -> str:
    """Count 1 on a database of the `base` lineage that has no row for legacy_id."""
    return (
        f"SELECT COUNT(*) FROM databasechangelog b WHERE {base}"
        f" AND NOT EXISTS (SELECT 1 FROM databasechangelog d WHERE d.id = '{legacy_id}' AND d.author = 'sitmun')"
    )


def sql_check(expected: str, sql: str) -> str:
    return f'        - sqlCheck:\n            expectedResult: "{expected}"\n            sql: {json.dumps(sql)}\n'


def release_id(topic: str, dialect: str, version: str = "1.2.8") -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", topic.lower()).strip("-")
    slug = re.sub(r"-(postgresql|oracle)$", "", slug)
    return f"{version}-{slug}-{dialect}"


def header(topic: str, dialect: str, version: str = "1.2.8") -> str:
    return (
        f"  - changeSet:\n      id: {release_id(topic, dialect, version)}\n      author: sitmun\n      dbms: {dialect}\n"
        "      logicalFilePath: master.xml\n      runOrder: first\n"
    )


def from_yaml(text: str, dialect: str) -> list[tuple[str, str]]:
    """The changesets of a release YAML file as (legacy id, entry), each guarded, with its own preconditions kept."""
    found = []
    for block in re.split(r"(?m)^  - changeSet:\n", text)[1:]:
        block = block.rstrip("\n") + "\n"
        legacy_id = re.search(r"(?m)^      id: (.+)$", block).group(1).strip().strip('"')
        dbms = re.search(r"(?m)^      dbms: (.+)$", block)
        if dbms and dialect not in dbms.group(1):
            continue
        body = block[re.search(r"(?m)^      (preConditions|changes):", block).start() :]
        body = re.sub(r"(?m)^      rollback:\n(?:(?:        .*)?\n)*", "", body)
        body = re.sub(
            r"(?m)^        - on(?:Fail|Error): \S+\n(          )?", lambda m: "        - " if m.group(1) else "", body
        )
        mine = ON_FAIL + sql_check("1", guard(legacy_id))
        if body.startswith("      preConditions:\n"):
            body = body.replace("      preConditions:\n", "      preConditions:\n" + mine, 1)
        else:
            body = "      preConditions:\n" + mine + body
        found.append((legacy_id, header(legacy_id, dialect) + body))
    return found


def from_sql(
    text: str, dialect: str, *, version: str = "1.2.8", base: str = BASELINE_1_2_2
) -> list[tuple[str, str]]:
    """The changesets of a release formatted-SQL file as (legacy id, entry), with the SQL inline."""
    found = []
    for chunk in re.split(r"(?m)^--changeset ", text)[1:]:
        first, _, rest = chunk.partition("\n")
        ident, *pairs = first.split()
        legacy_id = ident.split(":", 1)[1]
        attrs = dict(pair.split(":", 1) for pair in pairs)
        if "dbms" in attrs and dialect not in attrs["dbms"].split(","):
            continue
        conditions, sql = [], []
        for line in rest.splitlines():
            if line.startswith(("--preconditions", "--rollback")):
                continue
            if check := re.match(r"--precondition-sql-check expectedResult:(\S+) (.+)", line):
                conditions.append(sql_check(check.group(1), check.group(2)))
            elif table := re.match(r"--precondition-table-exists table:(\S+)", line):
                conditions.append(f"        - tableExists:\n            tableName: {table.group(1)}\n")
            elif line.startswith("--precondition"):
                raise ValueError(f"{legacy_id}: unread precondition {line}")
            else:
                sql.append(line)
        split = attrs.get("splitStatements", "true")
        delimiter = attrs.get("endDelimiter")
        while sql and (not sql[-1].strip() or (split == "false" and sql[-1].strip() == delimiter)):
            sql.pop()
        while sql and not sql[0].strip():
            sql.pop(0)
        body = "      preConditions:\n" + ON_FAIL + sql_check("1", guard(legacy_id, base)) + "".join(conditions)
        body += f"      changes:\n        - sql:\n            splitStatements: {split}\n"
        body += f"            stripComments: {attrs.get('stripComments', 'true')}\n"
        if delimiter and split != "false":
            body += f"            endDelimiter: {json.dumps(delimiter)}\n"
        body += "            sql: |\n" + "".join(f"              {line}".rstrip() + "\n" for line in sql)
        found.append((legacy_id, header(legacy_id, dialect, version) + body))
    return found


def record(dialect: str, rows: list[tuple[str, str]]) -> str:
    """Record each 1.2.8 row the database lacks, under the file the version check reads."""
    statements = []
    for position, (legacy_id, filename) in enumerate(rows, 1):
        statements += [
            "INSERT INTO databasechangelog (id, author, filename, dateexecuted, orderexecuted, exectype, md5sum,"
            " description, comments, liquibase, deployment_id)",
            f"SELECT '{legacy_id}', 'sitmun', '{filename}', CURRENT_TIMESTAMP,"
            f" (SELECT MAX(orderexecuted) FROM databasechangelog) + {position}, 'MARK_RAN', NULL,"
            " 'sql', 'applied by releases/1.2.8.yaml', r.liquibase, r.deployment_id",
            "FROM databasechangelog r WHERE r.id = '1' AND r.author = 'sitmun'",
            f"  AND NOT EXISTS (SELECT 1 FROM databasechangelog d WHERE d.id = '{legacy_id}' AND d.author = 'sitmun');",
        ]
    return (
        header("record-changelog-rows", dialect)
        + "      preConditions:\n"
        + ON_FAIL
        + sql_check("1", guard(LAST.format(dialect=dialect)))
        + "      changes:\n        - sql:\n            splitStatements: true\n            stripComments: false\n"
        + "            sql: |\n"
        + "".join(f"              {line}\n" for line in statements)
    )


def app_tree_columns() -> str:
    """Oracle: the frozen 1.2.9 catch-up names ATR_ID in static SQL, so its block compiles only when the column exists.

    A 1.2.8 install has the column from its schema file. A 1.2.2 to 1.2.7 one does not.
    """
    return (
        header("app-tree-columns", "oracle")
        + "      preConditions:\n"
        + ON_FAIL
        + sql_check("1", guard(LAST.format(dialect="oracle")))
        + sql_check(
            "0",
            "SELECT COUNT(*) FROM user_tab_columns WHERE table_name = 'STM_APP_TREE' AND column_name = 'ATR_ID'",
        )
        + "      changes:\n        - sql:\n"
        + "            sql: ALTER TABLE STM_APP_TREE ADD (ATR_ID NUMBER(10, 0), ATR_ORDER NUMBER(10, 0))\n"
    )


def inline(
    dialect: str,
    topic: str,
    guard_id: str,
    sql: str,
    *,
    split: bool,
    any_checksum: bool = False,
    version: str = "1.2.8",
    base: str = BASELINE_1_2_2,
) -> str:
    """A changeset of an entry with its SQL inline, run when the database lacks the row guard_id."""
    return (
        header(topic, dialect, version)
        + ("      validCheckSum: ANY\n" if any_checksum else "")
        + "      preConditions:\n"
        + ON_FAIL
        + sql_check("1", guard(guard_id, base))
        + f"      changes:\n        - sql:\n            splitStatements: {'true' if split else 'false'}\n"
        + "            stripComments: false\n            sql: |\n"
        + "".join(f"              {line}".rstrip() + "\n" for line in sql.strip("\n").splitlines())
    )


SHARED_STYLES = (
    "FROM stm_geoinfo WHERE geo_styid IN"
    " (SELECT geo_styid FROM stm_geoinfo WHERE geo_styid IS NOT NULL GROUP BY geo_styid HAVING COUNT(*) > 1);"
)
NO_LANGUAGE = (
    "set SITMUN_UPGRADE_DEFAULT_LANGUAGE to the language the database text is written in,"
    " and set STM_CONF language.default to the same value"
)


def preflight_block(dialect: str, declare: str = "", checks: str = "") -> str:
    """The block that refuses a database for the reasons later steps would, before an entry changes anything.

    The version check refuses a wrong default language and shared styles. It runs after this entry,
    which would leave a refused database half changed. The messages are its own. The language is a property, so the checksum follows it: validCheckSum ANY.
    """
    if dialect == "postgresql":
        sql = f"""DO $$
DECLARE
  confirmed text := NULLIF(TRIM('${{upgrade.defaultLanguage}}'), '');
  stored text;
  shared_styles text;
{declare}BEGIN
  SELECT cnf_value INTO stored FROM stm_conf WHERE cnf_name = 'language.default';
  IF confirmed IS NULL THEN
    RAISE EXCEPTION '{NO_LANGUAGE}';
  END IF;
  IF stored IS NULL THEN
    RAISE EXCEPTION 'STM_CONF language.default is missing and SITMUN_UPGRADE_DEFAULT_LANGUAGE is %; set STM_CONF language.default to that value', confirmed;
  END IF;
  IF stored <> confirmed THEN
    RAISE EXCEPTION 'SITMUN_UPGRADE_DEFAULT_LANGUAGE is % but STM_CONF language.default is %; fix STM_CONF or the variable', confirmed, stored;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM stm_language WHERE lan_shortname = confirmed) THEN
    RAISE EXCEPTION 'SITMUN_UPGRADE_DEFAULT_LANGUAGE % is not in STM_LANGUAGE; fix STM_CONF or the variable', confirmed;
  END IF;
  SELECT string_agg(geo_id::text, ', ' ORDER BY geo_id) INTO shared_styles {SHARED_STYLES}
  IF shared_styles IS NOT NULL THEN
    RAISE EXCEPTION 'shared geo_styid on cartography ids %', shared_styles;
  END IF;
{checks}END $$;"""
    else:
        sql = f"""DECLARE
  confirmed VARCHAR2(250) := TRIM('${{upgrade.defaultLanguage}}');
  stored VARCHAR2(250);
  known NUMBER;
  shared_styles VARCHAR2(4000);
{declare}BEGIN
  BEGIN
    SELECT cnf_value INTO stored FROM stm_conf WHERE cnf_name = 'language.default';
  EXCEPTION
    WHEN NO_DATA_FOUND THEN
      stored := NULL;
  END;
  IF confirmed IS NULL THEN
    RAISE_APPLICATION_ERROR(-20003, '{NO_LANGUAGE}');
  END IF;
  IF stored IS NULL THEN
    RAISE_APPLICATION_ERROR(-20003, 'STM_CONF language.default is missing and SITMUN_UPGRADE_DEFAULT_LANGUAGE is ' || confirmed || '; set STM_CONF language.default to that value');
  END IF;
  IF stored <> confirmed THEN
    RAISE_APPLICATION_ERROR(-20003, 'SITMUN_UPGRADE_DEFAULT_LANGUAGE is ' || confirmed || ' but STM_CONF language.default is ' || stored || '; fix STM_CONF or the variable');
  END IF;
  SELECT COUNT(*) INTO known FROM stm_language WHERE lan_shortname = confirmed;
  IF known = 0 THEN
    RAISE_APPLICATION_ERROR(-20003, 'SITMUN_UPGRADE_DEFAULT_LANGUAGE ' || confirmed || ' is not in STM_LANGUAGE; fix STM_CONF or the variable');
  END IF;
  SELECT LISTAGG(geo_id, ', ') WITHIN GROUP (ORDER BY geo_id) INTO shared_styles {SHARED_STYLES}
  IF shared_styles IS NOT NULL THEN
    RAISE_APPLICATION_ERROR(-20002, 'shared geo_styid on cartography ids ' || shared_styles);
  END IF;
{checks}END;"""
    return sql


def preflight(dialect: str) -> str:
    return inline(
        dialect, "preflight", LAST.format(dialect=dialect), preflight_block(dialect), split=False, any_checksum=True
    )


def seed_row(text: str, name_column: str, name: str) -> dict[str, str]:
    rows = [{key.strip().upper(): value.strip() for key, value in row.items()} for row in csv.DictReader(io.StringIO(text))]
    found = [row for row in rows if row[name_column] == name]
    if len(found) != 1:
        raise ValueError(f"{name_column} {name}: {len(found)} rows in the 1.2.9 seed")
    return found[0]


def built_in_rows(dialect: str, read=show) -> str:
    """Add the task types and viewer controls that 1.2.3 and 1.2.7 added to the seed, when the database lacks them.

    A task type keeps its shipped id, which tasks refer to, and is skipped when another row holds the id or the name.
    A control is matched by name and takes its shipped id when free, else the next one. No existing row is updated,
    except the More Info control that still has its 1.2.3 name.
    """
    one_row = " FROM dual" if dialect == "oracle" else ""
    statements = []
    types = read(dialect, "1.2.9", "03_task_types/STM_TSK_TYP.csv")
    for name in TASK_TYPES:
        row = seed_row(types, "TTY_NAME", name)
        enabled = row["TTY_ENABLED"].lower() in ("true", "1")
        flag = ("1" if enabled else "0") if dialect == "oracle" else ("TRUE" if enabled else "FALSE")
        statements.append(
            "INSERT INTO STM_TSK_TYP (TTY_ID, TTY_NAME, TTY_TITLE, TTY_ENABLED, TTY_ORDER)\n"
            f"SELECT {int(row['TTY_ID'])}, '{name}', '{row['TTY_TITLE']}', {flag}, {int(row['TTY_ORDER'])}{one_row}\n"
            f"WHERE NOT EXISTS (SELECT 1 FROM STM_TSK_TYP WHERE TTY_ID = {int(row['TTY_ID'])} OR TTY_NAME = '{name}');"
        )
    old, new = TASK_UI_RENAMED
    statements.append(
        f"UPDATE STM_TSK_UI SET TUI_NAME = '{new}'\n"
        f"WHERE TUI_NAME = '{old}' AND NOT EXISTS (SELECT 1 FROM STM_TSK_UI WHERE TUI_NAME = '{new}');"
    )
    controls = read(dialect, "1.2.9", "04_seed_data/STM_TSK_UI.csv")
    for name in TASK_UIS:
        row = seed_row(controls, "TUI_NAME", name)
        shipped = int(row["TUI_ID"])
        statements.append(
            "INSERT INTO STM_TSK_UI (TUI_ID, TUI_NAME, TUI_TOOLTIP, TUI_ORDER, TUI_TYPE)\n"
            f"SELECT CASE WHEN EXISTS (SELECT 1 FROM STM_TSK_UI WHERE TUI_ID = {shipped})"
            f" THEN (SELECT MAX(TUI_ID) + 1 FROM STM_TSK_UI) ELSE {shipped} END,\n"
            f"       '{name}', '{row['TUI_TOOLTIP']}', {int(row['TUI_ORDER'])}, '{row['TUI_TYPE']}'{one_row}\n"
            f"WHERE NOT EXISTS (SELECT 1 FROM STM_TSK_UI WHERE TUI_NAME = '{name}');"
        )
    # The 1.2.8 changesets take new ids from these counters. A counter never moves back.
    for counter, column, table in (("TTY_ID", "TTY_ID", "STM_TSK_TYP"), ("TUI_ID", "TUI_ID", "STM_TSK_UI")):
        statements.append(
            f"UPDATE STM_SEQUENCE SET SEQ_COUNT = (SELECT MAX({column}) + 1 FROM {table})\n"
            f"WHERE SEQ_NAME = '{counter}' AND SEQ_COUNT <= (SELECT MAX({column}) FROM {table});"
        )
    return inline(dialect, "built-in-rows", LAST.format(dialect=dialect), "\n".join(statements), split=True)


def release(read=show) -> str:
    entries: list[str] = []
    for dialect in DIALECTS:
        entries += [preflight(dialect), built_in_rows(dialect, read)]
        rows: list[tuple[str, str]] = []
        for name in STEPS:
            text = read(dialect, "1.2.8", name)
            found = from_yaml(text, dialect) if name.endswith(".yaml") else from_sql(text, dialect)
            entries += [entry for _, entry in found]
            rows += [(legacy_id, f"changelog/{name}") for legacy_id, _ in found]
        if dialect == "oracle":
            entries.append(app_tree_columns())
        entries.append(record(dialect, rows))
    return HEADER + "".join(entries)


def main() -> None:
    (RELEASES / "1.2.8.yaml").write_text(release(), encoding="utf-8")
    print(f"wrote {RELEASES / '1.2.8.yaml'}")


if __name__ == "__main__":
    main()
