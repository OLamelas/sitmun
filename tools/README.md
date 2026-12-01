# SITMUN tools

Helpers for codelists, Liquibase changelogs, seed data, and translations.

## Layout

Run a file in `bin` with `python3` or `node`. Run a file in `scripts` with `bash`. A purpose folder holds one whole job. `tools/monorepo/` and `tools/i18n-utils/` are purpose folders. The seed is CSV. `bin` has no database importer.

`bin/dump_1_2_9_databasechangelog.sh` is a bash script. It stays in `bin`, next to the upgrade generators.

```
tools/
├── seed-data/        source-of-truth CSV (do not edit generated SQL)
├── bin/              tools run with python3 or node
├── scripts/          tools run with bash
├── tests/            Liquibase and seed checks
├── examples/         illustrative ops samples (not production ETL)
├── monorepo/         pins and message rewrite for a later import
├── i18n-utils/       one job for frontend i18n JSON
└── dictionary/       authored column contract
```

`tools/monorepo/` stays so a later import can reuse `pins.txt`, `tag-map.tsv`, and `rewrite_message.py` in one place. This folder does not run the import.

`tools/i18n-utils/` stays because sorting frontend JSON keys and filling missing keys is one job, separate from the database seed CSV.

`tools/tests/test_liquibase_codelist_auth_mode_swap.sh` stays as the local check for the 1.2.6 to 1.2.7 auth-mode id swap. The shipped master does not include changeset `25-fix-auth-mode-swap`, so CI does not run the script.

## Scenario selection

- **Environment**: `SITMUN_PROFILE` (values: discovered from `profiles/*/liquibase/`).
- **CLI**: Many tools accept `--scenario <name>`. CLI overrides the environment.
- **Default**: `postgres` when neither is set.

Paths by scenario:

- `postgres` → `profiles/postgres/liquibase`
- `oracle` → `profiles/oracle/liquibase`
- `development` → `profiles/development/backend/liquibase`

---

## Liquibase execution: backend vs tests

- **Backend (Spring)**  
  When the app runs with a profile (e.g. in Docker), Liquibase uses the profile changelog (e.g. `file:/usr/src/config/liquibase/master.xml`), which is the same as `profiles/postgres/liquibase/master.xml` or `profiles/oracle/liquibase/master.xml` when that path is mounted. So production and Docker run the same profile changelogs (01–07, etc.).

- **Shell tests** (`tools/tests/test_liquibase_scenarios.sh`, `test_liquibase_scenarios_oracle.sh`)  
  They mount `profiles/<scenario>/liquibase` and run `liquibase update` with `changelog/master.xml`. So they run the same changelog as production for that profile. Behaviour matches the backend when it uses that profile.

- **JUnit tests**  
  They use `classpath:/db/changelog-test/db.changelog-master.yaml`: the H2 schema, the shipped master, then fixture rows. That is the test database, not a production profile run.

---

## tools/scripts/ — Operational

| Script | Purpose |
|--------|---------|
| **apply-seed-data.sh** | Generate seed files then apply the Liquibase changelog to a remote database. `--db-type postgres\|oracle`; `--baseline` selects i18n language. |
| **validate-liquibase-changelogs.sh** | List changelogs by last modification (newest first). Not an immutability gate. Pass `[liquibase_dir]` as first argument (default: development). |
| **compare-schema-drift.sh** | Apply development vs postgres/oracle Liquibase (Docker), report PROBLEM/INFO drift, write **draft fix YAML** under `tools/out/schema-drift/`. Optional `--against jpa`. Target `dev-dialects` compares development postgresql vs oracle. Target `fresh-vs-upgraded <engine> [source-tag]` compares a fresh 1.3.0 database with a tagged database upgraded by the shipped master. The source tag defaults to `1.2.9`. Engines are `postgres-16`, `postgres-12`, `oracle-23`, `oracle-21`, and `oracle-11`. Workflow `Fresh versus upgraded` runs that target. |
| **bump-version.sh** | Copy the platform version from root `gradle.properties` into admin and viewer `package.json`, README badges, and lockfiles. See [Version and release](#version-and-release). |
| **publish-images.sh** | Build and push the four images for amd64 and arm64 under one tag. See [RELEASE.md](../RELEASE.md#images). |

```bash
# Apply seed data to a remote PostgreSQL database (English baseline)
bash tools/scripts/apply-seed-data.sh \
  --db-type postgres \
  --url jdbc:postgresql://db.example.com:5432/sitmun \
  --username sitmun3 --password secret

# Apply with Spanish as the display language
bash tools/scripts/apply-seed-data.sh \
  --db-type postgres \
  --url jdbc:postgresql://db.example.com:5432/sitmun \
  --username sitmun3 --password secret \
  --baseline es

# Apply to Oracle
bash tools/scripts/apply-seed-data.sh \
  --db-type oracle \
  --url "jdbc:oracle:thin:@//oracle.example.com:1521/sitmun" \
  --username sitmun3 --password secret

# Dry run (print SQL, no changes)
bash tools/scripts/apply-seed-data.sh \
  --db-type postgres \
  --url jdbc:postgresql://db.example.com:5432/sitmun \
  --username sitmun3 --password secret \
  --dry-run

# Check changelog immutability (PR diff / working tree). Exit 1 if an old include is edited.
python3 tools/bin/check_changelog_immutability.py
python3 tools/tests/test_changelog_immutability.py

# List changelog mtimes (not a checksum gate)
bash tools/scripts/validate-liquibase-changelogs.sh
bash tools/scripts/validate-liquibase-changelogs.sh profiles/postgres/liquibase
bash tools/scripts/validate-liquibase-changelogs.sh profiles/oracle/liquibase

# Schema drift → draft fix changelogs (development = reference, profile = fixable)
bash tools/scripts/compare-schema-drift.sh postgres --fail-on none
# Review tools/out/schema-drift/postgres/22_schema_drift_fix.yaml
# then add the line from MASTER_INCLUDE.txt to profiles/postgres/liquibase/master.xml
bash tools/scripts/compare-schema-drift.sh oracle --fail-on none
bash tools/scripts/compare-schema-drift.sh postgres --against jpa --fail-on none
```

Drafts are **not** auto-wired into `master.xml`. Do not rewrite `sitmun:1`; only add incremental changesets after review. Default draft prefix is `22_schema_drift_fix`. Java field defaults / Bean Validation are annotated as INFO via `extract_jpa_column_hints.py`. They do not invent SQL `DEFAULT` clauses.

Applied profile/schema changesets are frozen. `check_changelog_immutability.py` fails a diff that edits a shipped include numbered below the HEAD tip. Includes that were not on the diff base (new incrementals in the same PR) are allowed. Allowlisted exceptions are generated production seeds `02`–`06` (`runOnChange`), production Postgres `07_sequences.yaml` (`runOnChange`), and development `04_initial_data_dev` (`validCheckSum: ANY`). Adding only `--validCheckSum` lines to `01_schema.*` is also allowed so historical `sitmun:1` hashes can be accepted without rewriting the schema. `check_changelog_integrity.py` is a git-ancestry report on the development changelog. It does not fail CI.

### Version and release

The platform version lives in root `gradle.properties` (`version=`). Propagation and status:

```bash
# Show current version across consumers
bash tools/scripts/bump-version.sh --status

# Set coordinated version (e.g. release cut or SNAPSHOT bump)
bash tools/scripts/bump-version.sh 1.2.9
bash tools/scripts/bump-version.sh --status
```

Updates admin and viewer `package.json` and README badges, and regenerates those lockfiles when needed. Gradle, OpenAPI, and the frontend environment files take the version from that source at build time. Full cut/tag/merge sequence is in root [RELEASE.md](../RELEASE.md).

---

## tools/tests/ — Integration Tests

| Script | Purpose |
|--------|---------|
| **test_liquibase_scenarios.sh** | Docker-based Liquibase test for PostgreSQL (5 scenarios, language switching). |
| **test_liquibase_scenarios_oracle.sh** | Same for Oracle. |
| **test_report_schema_drift.py** | Unit tests for schema-drift reporter / draft changelog emitter. |
| **test_changelog_immutability.py** | Unit tests for the PR-diff Liquibase immutability gate. A released file may also change when the only edit appends `logicalFilePath:master.xml` to `--changeset` lines (#404). |
| **test_changelog_logical_paths.py** | Fails when a changeset under `sitmun-backend/src/main/resources/db/changelog` has no `logicalFilePath` of its own. Without one, Liquibase records the name of the master that loaded it, and the changeset runs again under another master (#404). CI job `liquibase-immutability`. |
| **test_prepare_extracted_liquibase.py** | Unit tests for 1.2.6 CSV width rewrite and case-alias copies. |
| **test_seed_identity_swap.py** | Unit tests for the STM_CODELIST unique-key swap gate (`#45`). |
| **test_colima_db_only.py** | Fails when a tracked `tools/` shell script runs Liquibase, the backend, Gradle, or `docker commit` through the Colima `oracle-xe` profile. See [Requirements](#requirements). |
| **test_liquibase_upgrade_from_1.2.9.sh** | Install 1.2.9 and start this tree's backend on it, then check what the 1.2.9 to 1.3.0 steps keep: a Catalan default, partner code lists, literals, and languages, merged duplicate literals, the 1.2.9 checksums and file names, `liquibase validate`, and `RequiredCodeListsTest`. A missing or mismatched `SITMUN_UPGRADE_DEFAULT_LANGUAGE` is refused. Engines are `postgres-16`, `postgres-12`, and `oracle-23`; 1.2.9 does not install as shipped on older Oracle. `SITMUN_SOURCE_LIQUIBASE=4.29` seeds with that CLI. `SITMUN_UPGRADE_KEEP_DB=1` leaves the English upgrade running when every check passes; CI job `postgres-16-from-e2e` then runs the admin Playwright suite on it. |
| **test_liquibase_upgrade_from_old_releases.sh** | Install every release that can exist on one server as it shipped, one database or schema each, run the operator's `docs/upgrade/sql/upgrade-check.<dialect>.sql`, upgrade it twice with the Liquibase 4.29 CLI on the shipped master, then start this tree's backend on it through the profile master. With only an engine it runs that engine's list from `versions_for`, which also names what cannot exist there. 1.3.0 is installed by `ghcr.io/sitmun/backend:1.3.0` and compared with `databasechangelog/1.3.0/<engine>.csv` when one exists. Specs: `<version>`, `patched:`, `stopped:1.2.9`, `refused:`, `dev:`, `problems:`. Each version prints `PASS` or `FAIL`. CI jobs `postgres-12-from`, `postgres-16-from`, `oracle-11-from`, `oracle-19-from` (Oracle 21c), and `oracle-23-from`. Needs Docker and Java. |
| **test_liquibase_1.2.7_to_head_upgrade.sh** | Older tag to HEAD upgrade, for local use. CI does not run it. `SITMUN_ORACLE_IMAGE` (default `gvenzl/oracle-free:23-slim`) and `SITMUN_POSTGRES_IMAGE` (default `postgres:16-alpine`) pick the server. `SITMUN_ORACLE_WAIT_TRIES` is the Oracle readiness budget. `gvenzl/oracle-xe:21-slim` and `gvenzl/oracle-xe:11` are amd64 only. Do not run the 11 image on an Apple M1. |
| **test_liquibase_codelist_auth_mode_swap.sh** | Local fixture for the 1.2.6 to 1.2.7 auth-mode id swap. The shipped master does not include changeset `25-fix-auth-mode-swap`, so CI does not run it. |
| **test_backend_db_boot.sh** | Boots the backend jar on an empty schema. `SITMUN_DB` is `oracle-11`, `oracle-19`, `postgres-12`, or `postgres-16`. Checks Liquibase, the Hibernate dialect (`SitmunOracleLegacyDialect`, `SitmunOracleDialect`, or `PostgreSQLDialect`), the database version, health, startup, and the public application list. CI workflows `Test Oracle 11`, `Test Oracle 19`, `Test PostgreSQL 12`, and `Test PostgreSQL 16` then run `testOracle11`, `testOracle19`, `testPostgres12`, or `testPostgres16` on the same container. `SITMUN_DB_KEEP=1` keeps it running. On an Apple M1, run `gvenzl/oracle-xe` in an x86_64 Colima profile and set `SITMUN_DB_URL`. |

```bash
python3 tools/tests/test_report_schema_drift.py
python3 tools/tests/test_changelog_immutability.py
python3 tools/tests/test_prepare_extracted_liquibase.py
python3 tools/tests/test_seed_identity_swap.py
bash tools/tests/test_liquibase_1.2.7_to_head_upgrade.sh postgres
SITMUN_POSTGRES_IMAGE=postgres:12-alpine \
  bash tools/tests/test_liquibase_1.2.7_to_head_upgrade.sh postgres-from 1.2.7
SITMUN_ORACLE_IMAGE=gvenzl/oracle-xe:21-slim \
  bash tools/tests/test_liquibase_1.2.7_to_head_upgrade.sh oracle-from 1.2.7
SITMUN_DB=oracle-11 SITMUN_DB_URL=jdbc:oracle:thin:@//127.0.0.1:15211/XE \
  bash tools/tests/test_backend_db_boot.sh
bash tools/tests/test_liquibase_scenarios.sh
bash tools/tests/test_liquibase_scenarios_oracle.sh
```

---

## tools/bin/ — Python Tooling

See [seed-data/README.md](seed-data/README.md) for the full workflow.

| Script | Purpose | Key flags |
|--------|---------|-----------|
| **generate_baseline_seed.py** | Write the shipped code-list and translation SQL from `seed-data/baseline`. | — |
| **generate_legacy_upgrade.py** | Write the 1.2.9 upgrade SQL into `db/changelog/upgrade/`. | — |
| **generate_release_1_2_2.py** | Write `releases/1.2.2.yaml`, the conversion of a 1.1.1 to 1.2.1 database, from the stack tag `1.2.1` and `tools/seed-data/upgrade/1.2.1-to-1.2.2/`. | — |
| **generate_release_1_2_8.py** | Write `releases/1.2.8.yaml` from the stack tags `1.2.8` and `1.2.9`. | — |
| **check_translations.py** | List code values, tasks, territory types, and task groups with no translation outside the default language. Exits 1 when any row is missing. | — |
| **check_changelog_immutability.py** | Fail if a diff edits a Liquibase include below the tree tip. `--base` for CI. | `--tree`; `--changed-file`; `--base`; `--no-git` |
| **prepare_extracted_liquibase.py** | Rewrite pre-1.2.7 CSV width; copy case-mismatched CSV names for Linux. Used by the upgrade harness on extracted tags. | `--csv-width DIR`; `--alias-case DIR` |
| **check_seed_identity_swap.py** | Fail a PR diff that moves an `STM_CODELIST` unique key `(COD_LIST, COD_VALUE)` onto a different `COD_ID`. | `--base`; `--changed-file`; `--no-git` |
| **check_changelog_integrity.py** | Git-ancestry report (development changelog by default). Prints violations. Does not exit 1. | — |
| **report_schema_drift.py** | Compare schema dumps; emit PROBLEM/INFO report + draft Liquibase YAML. | `--out-dir`; `--fail-on`; `--dbms` |
| **extract_jpa_column_hints.py** | Scan domain entities for java defaults / validation / auditing → JSON hints. | `--out` |

```bash
python3 tools/bin/generate_baseline_seed.py
python3 tools/bin/generate_legacy_upgrade.py
python3 tools/bin/check_translations.py

# Check changelog immutability (also run by .github/workflows/liquibase-immutability.yml)
python3 tools/bin/check_changelog_immutability.py
python3 tools/bin/check_changelog_integrity.py
```

---

## Data dictionary

`tools/dictionary/dictionary.json` is the authored column contract. The path has no release number. A row is decided when both baseline catalogs agree, or when a later change records one value. Checkers fail when SQL, a post-Liquibase catalog dump, JPA, a request DTO, a checked-in OpenAPI document, or an admin or viewer form disagrees.

A column `type` is `string`, `integer`, `boolean`, `decimal`, `timestamp`, `instant`, or `date`. `instant` is a timestamp stored with a time zone. `timestamp` has no zone. `date` is a civil day. A link column has `references.column` and, when the foreign key says so, `references.on_delete`. `enforcement` `reject` means the API refuses a value the column still accepts. `configuration` lists each required `stm_conf` key with the fresh value and the upgraded value. An unknown key, type, or section fails the check. H2, Oracle, and PostgreSQL share that logical schema. Each engine keeps its own spelling of a boolean and a string.

```bash
python3 tools/bin/check_data_dictionary.py \
  --sql sitmun-backend/src/main/resources/db/changelog/releases/1.3.0/baseline/01-schema.postgresql.sql \
  --sql sitmun-backend/src/main/resources/db/changelog/releases/1.3.0/baseline/01-schema.oracle.sql \
  --sql sitmun-backend/src/test/resources/db/changelog-test/01-schema.h2.sql
node tools/bin/check_data_dictionary_clients.mjs --app sitmun-admin
node tools/bin/check_data_dictionary_clients.mjs --app sitmun-viewer
./gradlew :sitmun-backend:test --tests org.sitmun.dictionary.DataDictionaryConformanceTest -Dsitmun.dictionary.fail=true
```

`--fail-on problem` is the default. `--fail-on none` prints the same lines and exits 0.

When a release changes a column, edit the dictionary row and the Liquibase changeset in the same pull request. The 1.3.0 baseline and the 1.2.9-to-1.3.0 hop under `sitmun-backend/src/main/resources/db/changelog/upgrade/` are shipped. A new change goes in a new file under `db/changelog/releases/`, included from the master. `check_changelog_immutability.py` rejects an edit to any file that exists at the latest `vMAJOR.MINOR.PATCH` tag. Do not edit a changeset that a shipped release already applied, and do not add `validCheckSum: ANY`. The baseline schema, the baseline seed, and the 1.2.9 schema hop keep the checksums of the files they already ran. First-run uses the built-in admin password. `setup.languageConfigured` is not stored. Regenerate the H2 test schema with `tools/bin/generate_test_fixtures.py` instead of editing `01-schema.h2.sql` by hand.

## tools/examples/ — Ejemplos ilustrativos

| Path | Purpose |
|------|---------|
| **[sitmun2-to-sitmun3/](examples/sitmun2-to-sitmun3/)** | Ejemplo SQL Oracle (castellano): catálogo núcleo SITMUN 2→3; orden de `INSERT` por topo de FK (`06_topo_order.py`). Véase el README del directorio. |

## tools/i18n-utils/ — Frontend i18n

| Script | Purpose |
|--------|---------|
| **sort_and_complete_translations.py** | Sort Angular/ngx-translate JSON keys; fill missing keys from reference locale. |

---

## Requirements

- **Bash**: for shell scripts (macOS/Linux).
- **Docker**: for `scripts/apply-seed-data.sh` and `tests/` scripts (runs Liquibase in a container).
- **Apple M1, Oracle 11 and 21**: `gvenzl/oracle-xe:11` and `:21-slim` are amd64 only. They run in the x86_64 Colima profile `oracle-xe`, which runs the database container and nothing else. Liquibase runs in this machine's Docker against the published port through `host.docker.internal`; Gradle, the backend, and Node run on the host. `bin/check_release_installs.sh`, `bin/dump_1_2_9_databasechangelog.sh`, `scripts/fresh-vs-upgraded.sh`, and `tests/test_liquibase_upgrade_from_old_releases.sh` work this way. `bin/build_upgrade_db_image.sh` refuses those engines on macOS: it would run Liquibase or the backend and `docker commit` in the VM. `tests/test_colima_db_only.py` fails on a tracked script that does.
- **Python 3.10+**: for all Python tools (stdlib only, no extra deps).
