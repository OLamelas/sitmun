# Database changelogs

How Liquibase changes are laid out across versions. The same rules apply to every Liquibase tree in the repository:

| Tree | Master | Loaded by |
|---|---|---|
| Shipped | [`sitmun-backend/src/main/resources/db/changelog/db.changelog-master.yaml`](../sitmun-backend/src/main/resources/db/changelog/db.changelog-master.yaml) | every install, through the profiles below |
| Backend tests | [`sitmun-backend/src/test/resources/db/changelog-test/db.changelog-master.yaml`](../sitmun-backend/src/test/resources/db/changelog-test/db.changelog-master.yaml) | Gradle tests on H2, PostgreSQL, and Oracle |
| PostgreSQL profile | [`profiles/postgres/liquibase/master.xml`](../profiles/postgres/liquibase/master.xml) | `profiles/postgres.env` |
| Oracle profile | [`profiles/oracle/liquibase/master.xml`](../profiles/oracle/liquibase/master.xml) | `profiles/oracle.env` |
| Showcase | [`profiles/showcase/liquibase/master.xml`](../profiles/showcase/liquibase/master.xml) | `profiles/showcase.env`, context `showcase` |
| Development | [`profiles/development/backend/liquibase/master.xml`](../profiles/development/backend/liquibase/master.xml) | `profiles/development-*.env`, context `dev` |

Every other master includes the shipped one, so a shipped change reaches every tree. The PostgreSQL and Oracle profiles have no changes of their own.

## Layout

A master holds only includes, one per version, oldest first. The shipped tree:

```text
db.changelog-master.yaml
releases/
  1.2.2.yaml    what a 1.1.1 to 1.2.1 database needs to count as 1.2.2, SQL inline
  1.2.8.yaml    what a 1.2.2 to 1.2.7 database needs to count as 1.2.8, SQL inline
  1.2.9.yaml    the version check and the 1.2.8 to 1.2.9 catch-up
  1.2.9/        their SQL files
  1.3.0.yaml    the 1.2.9 to 1.3.0 upgrade, the baseline, and the 1.3.0 fixes
  1.3.0/        from-1.2.9/, baseline/, and the fix SQL files
  1.3.1.yaml    SQL inline, no folder
```

`releases/<version>.yaml` holds what a database needs to reach that version. The files in `releases/1.2.9/` and `releases/1.3.0/` shipped in `v1.3.0` at other paths (see Notes). 1.2.3 to 1.2.7 have no entry: those releases only edited the 1.2.2 seed files in place, and `1.2.8.yaml` adds the four built-in rows that came of it (see Notes).

## Rules

1. **A released changeset never changes** (one exception: see Rewriting a released changeset in Notes). A changeset in the latest `v*` tag keeps its id, author, recorded `FILENAME`, and checksum, and its file keeps its content. A released file is never edited or deleted, and a released master only gains `releases/<version>.yaml` includes. Liquibase stores each changeset's checksum, and a changed changeset stops the backend of every database that ran it.
2. **A merged changeset never changes.** Once a changeset is on `dev`, developer and staging databases may have run it. A fix is a new changeset.
3. **One file per version.** Each tree keeps the changes of a version in `releases/<version>.yaml`, included at the end of its master, in version order. From 1.3.1 on, the changesets and their SQL are inline: a version file uses no `sqlFile` or `loadData`, and there is no `releases/<version>/` folder. The shipped `1.2.9.yaml` and `1.3.0.yaml` call the files in their own folder and nothing else. `1.2.8.yaml` is inline and has no folder.
4. **Identity.** From 1.3.1 on, every changeset in a version file has `logicalFilePath: master.xml`, author `sitmun`, and an id `<version>-<issue>-<topic>[-<dbms>]`, for example `1.3.1-375-legend-type`, unique across the trees. Leave out `<issue>` only when there is none.

Rule 4 follows from how Liquibase tells changesets apart: by id, author, and `FILENAME`. Pinned to `master.xml`, a changeset records the same `FILENAME` whatever master loads it and whatever Liquibase version runs it, and the id alone identifies it. Without the pin, a master's `logicalFilePath` reaches included files only from Liquibase 4.31.0 on, and the same changeset is recorded under another name by another master ([#403](https://github.com/sitmun/sitmun/issues/403), [#404](https://github.com/sitmun/sitmun/issues/404)). Liquibase allows any string here ([logicalFilePath](https://docs.liquibase.com/oss/reference-guide-4-33/changelog-attributes/logicalfilepath)). Keycloak uses the same version-file layout and id form ([jpa-changelog-26.8.0.xml](https://github.com/keycloak/keycloak/blob/main/model/jpa/src/main/resources/META-INF/jpa-changelog-26.8.0.xml)).

## Notes

- **Changesets that run first.** The two `1.3.1-403-restore-changelog-filenames-*` changesets in the shipped [`releases/1.3.1.yaml`](../sitmun-backend/src/main/resources/db/changelog/releases/1.3.1.yaml) have `runOrder: first`, so they run before `releases/1.2.9.yaml` and `releases/1.3.0.yaml`, on a fresh install too. They rename 1.2.x `DATABASECHANGELOG` rows that the frozen 1.3.0 version check reads ([#403](https://github.com/sitmun/sitmun/issues/403), [What the upgrade does](upgrade/what-the-upgrade-does.md#2-restore-changelog-file-names)). Use `runOrder: first` only for a change that must run before an earlier version's changesets. These two were merged as `sqlFile` changes in a separate `releases/1.3.1-upgrade.yaml`, and their SQL reads `${upgrade.defaultLanguage}`, so they carry `validCheckSum: ANY` (see Properties). [`generate_legacy_upgrade.py`](../tools/bin/generate_legacy_upgrade.py) writes them.
- **Properties.** Liquibase fills a `${property}` in inline SQL before it computes the checksum, so the checksum follows the value: the 1.3.1 restore changesets hash to `9:a03b…` with no `SITMUN_UPGRADE_DEFAULT_LANGUAGE` and `9:ce59…` with `es`. A changeset whose SQL uses a property carries `validCheckSum: ANY`. Liquibase then accepts any stored checksum for it and no longer detects an edit, so keep such SQL generated and tested, and avoid properties in new changesets.
- **Dialects.** The shipped tree runs on PostgreSQL 12 or later and Oracle 11g Release 2 or later. Split a changeset by `dbms:` when they differ. The backend tests also run the shipped changesets on H2: a change H2 needs and the shipped changeset filters out goes in the test tree's version file with `dbms: h2`.
- **Seed data.** A wrong released row is fixed with an `UPDATE` in the version file. A changeset that inserts rows with explicit ids also advances `STM_SEQUENCE` for those tables.
- **Databases older than 1.2.8.** The frozen 1.3.0 version check accepts a database only when it has the 28 changelog rows of 1.2.8. [`releases/1.2.8.yaml`](../sitmun-backend/src/main/resources/db/changelog/releases/1.2.8.yaml) gives a 1.2.2 to 1.2.7 database those rows: it adds the four built-in rows such a database lacks, runs the 1.2.8 changesets 08 to 18, and records their 21 rows as `MARK_RAN` with `applied by releases/1.2.8.yaml` in `COMMENTS` ([What the upgrade does](upgrade/what-the-upgrade-does.md#1-bring-122-to-127-up-to-128)). It loads no seed file: the 1.2.x releases reloaded theirs on every change (`runOnChange`), which replaced an installation's default language, built-in task settings, and built-in user rows. [`generate_release_1_2_8.py`](../tools/bin/generate_release_1_2_8.py) writes the file from the stack tags `1.2.8` and `1.2.9`, and keeps each release changeset's own preconditions. Four things differ from the other entries, each because these changesets run before the version check:
  - Every changeset has `runOrder: first`. The include order then puts them before the 1.3.1 restore changesets, which run the check.
  - The first changeset, `1.2.8-preflight-*`, raises the refusals of the version check. Without it a refused database would already hold this entry's changes. Its SQL reads `${upgrade.defaultLanguage}`, so it has `validCheckSum: ANY`, and the file declares the property, which `1.2.9.yaml` declares too late for it.
  - Their guard uses `onFail: CONTINUE`, not `MARK_RAN`. A skipped changeset leaves no row, so an empty database, a 1.2.8 or later database, and a database the check refuses keep the changelog they had. Liquibase evaluates the guards again on every start.
  - The guard reads `DATABASECHANGELOG` by id and author: row `1` by `sitmun` present, row `8` by `sitmun` absent, and the release row of that changeset absent. Row `8` is in every 1.1.0 to 1.2.1 changelog and never in a 1.2.2 one. Those older databases are converted first by [`releases/1.2.2.yaml`](../sitmun-backend/src/main/resources/db/changelog/releases/1.2.2.yaml), which has the same three properties and a guard on rows `8` and `21` ([What the upgrade does](upgrade/what-the-upgrade-does.md#0-convert-111-to-121-to-the-122-layout)).
- **Rewriting a released changeset.** Rule 1 has one way out, for a released changeset that stops real databases and that no later changeset can get around. Edit its SQL and give it `validCheckSum` with the checksum it was released with. Liquibase then accepts it on a database that ran the released SQL, without running it again, and runs the new SQL elsewhere. Two conditions: a later changeset must bring both groups to the same state, and the changeset must be listed in `REWRITTEN` of the immutability gate, which then checks that only it changed and that it carries the checksum. 1.3.1 did this once: `upgrade-1.2.8-to-1.2.9-21-*` no longer adds the `STM_LOG` foreign keys nor refuses a log that points at a deleted item, and `1.3.1-log-keeps-deleted-references-*` drops the keys everywhere ([What the upgrade does](upgrade/what-the-upgrade-does.md#4-catch-up-to-129)).
- **The 1.3.1 move.** `v1.3.0` shipped its changesets in the master, `upgrade/`, `baseline/`, and five loose files. 1.3.1 moved those files, content unchanged, under `releases/1.2.9/` and `releases/1.3.0/`, and split the master and `upgrade/db.changelog-upgrade.yaml` into `releases/1.2.9.yaml` and `releases/1.3.0.yaml`. A changeset's `FILENAME` is its `logicalFilePath`, not where its file sits, so every changeset still records its `v1.3.0` name: the baseline, the 1.2.9 to 1.3.0 upgrade, the version check, and `setup-language-configured.*` record their `v1.3.0` paths (`db/changelog/baseline/…`, `db/changelog/upgrade/…`); the 1.2.8 to 1.2.9 catch-up, `service-check-observed-timestamptz.*`, and `literal-translation-value-pkey.postgresql.sql` record `master.xml`. `MOVED` and `SPLIT` in the immutability gate map each `v1.3.0` path to its new one, and come out once a tag holds the new paths.
- **Other trees.** The test fixtures, the showcase `changelog/01_`–`04_` files, and the development `changelog/NN_` files predate the layout and keep their places. Rule 1 freezes them, and new work does not join them. Unpinned profile changesets record their master's `logicalFilePath`.

## Adding a change

1. Open `releases/<next-version>.yaml` in the tree, creating it with `databaseChangeLog:` and an include at the end of the master if it does not exist.
2. Append a changeset with `logicalFilePath: master.xml`, author `sitmun`, a `<version>-<issue>-<topic>` id, and the tree's context. Write the SQL inline in a `sql:` change. For PL/SQL or PL/pgSQL blocks, or SQL that differs by dialect, use one changeset per dialect with `dbms:`, and set `splitStatements: false` and `stripComments: false` on the change:

   ```yaml
     - changeSet:
         id: 1.3.1-358-geoinfo-fk-indexes-postgresql
         author: sitmun
         dbms: postgresql
         logicalFilePath: master.xml
         changes:
           - sql:
               splitStatements: false
               stripComments: false
               sql: |
                 DO $$
                 BEGIN
                   ...
                 END $$;
   ```
3. Run the gates.

## Gates

```bash
python3 tools/tests/test_changelog_logical_paths.py
python3 tools/bin/check_changelog_immutability.py --base origin/dev
```

| Check | Enforces |
|---|---|
| [`check_changelog_immutability.py`](../tools/bin/check_changelog_immutability.py) | Rule 1 in every tree, including that a released master only gains version includes, after the released entries, in version order, for versions after the tag, naming files that exist. For the 1.3.1 move: a moved file equals its `v1.3.0` content and leaves no copy behind, the two split files keep every `v1.3.0` changeset id, and the shipped master holds only ordered version includes |
| [`test_changelog_logical_paths.py`](../tools/tests/test_changelog_logical_paths.py) | Rules 3 and 4. From 1.3.1 on: version files hold block-style changesets only and are included by their master, call no file, have no version folder, and carry `validCheckSum: ANY` when their SQL uses a `${property}`, and every changeset has the pin, author, and id. For `1.2.9.yaml` and `1.3.0.yaml`: every file they call exists in their own folder, and the folder holds nothing else. It fails on anything it cannot read |
| [`test_generate_release_1_2_8.py`](../tools/tests/test_generate_release_1_2_8.py) | `releases/1.2.8.yaml` is what the generator writes from the stack tags. Every changeset in it runs first, under `master.xml`, with a guard that records nothing when it skips. It loads no seed file and writes neither `STM_CONF` nor `STM_USER`. Run by [`liquibase-upgrade.yml`](../.github/workflows/liquibase-upgrade.yml), which fetches the tags. |
| [`test_generate_release_1_2_2.py`](../tools/tests/test_generate_release_1_2_2.py) | `releases/1.2.2.yaml` is what its generator writes from the 1.2.1 stack tag and `tools/seed-data/upgrade/1.2.1-to-1.2.2/`. It runs only on the 1.1.1 changelog, refuses first, and converts the changelog last. Run by `liquibase-upgrade.yml`. |

Rule 2 is not checked: a changeset merged to `dev` and edited before the release tag passes the gates, and breaks the databases that ran it. The CI job is [`liquibase-immutability.yml`](../.github/workflows/liquibase-immutability.yml). The gate compares ids and file content, not checksums: the upgrade jobs in [`liquibase-upgrade.yml`](../.github/workflows/liquibase-upgrade.yml) check that every released changeset keeps its checksum on a real database.
