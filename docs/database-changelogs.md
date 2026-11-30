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
  1.2.9.yaml    the version check and the 1.2.8 to 1.2.9 catch-up
  1.2.9/        their SQL files
  1.3.0.yaml    the 1.2.9 to 1.3.0 upgrade, the baseline, and the 1.3.0 fixes
  1.3.0/        from-1.2.9/, baseline/, and the fix SQL files
  1.3.1.yaml    SQL inline, no folder
```

`releases/<version>.yaml` holds what a database needs to reach that version. The files in `releases/1.2.9/` and `releases/1.3.0/` shipped in `v1.3.0` at other paths (see Notes).

## Rules

1. **A released changeset never changes.** A changeset in the latest `v*` tag keeps its id, author, recorded `FILENAME`, and checksum, and its file keeps its content. A released file is never edited or deleted, and a released master only gains `releases/<version>.yaml` includes. Liquibase stores each changeset's checksum, and a changed changeset stops the backend of every database that ran it.
2. **A merged changeset never changes.** Once a changeset is on `dev`, developer and staging databases may have run it. A fix is a new changeset.
3. **One file per version.** Each tree keeps the changes of a version in `releases/<version>.yaml`, included at the end of its master, in version order. From 1.3.1 on, the changesets and their SQL are inline: a version file uses no `sqlFile` or `loadData`, and there is no `releases/<version>/` folder. The shipped `1.2.9.yaml` and `1.3.0.yaml` call the files in their own folder and nothing else.
4. **Identity.** From 1.3.1 on, every changeset in a version file has `logicalFilePath: master.xml`, author `sitmun`, and an id `<version>-<issue>-<topic>[-<dbms>]`, for example `1.3.1-375-legend-type`, unique across the trees. Leave out `<issue>` only when there is none.

Rule 4 follows from how Liquibase tells changesets apart: by id, author, and `FILENAME`. Pinned to `master.xml`, a changeset records the same `FILENAME` whatever master loads it and whatever Liquibase version runs it, and the id alone identifies it. Without the pin, a master's `logicalFilePath` reaches included files only from Liquibase 4.31.0 on, and the same changeset is recorded under another name by another master ([#403](https://github.com/sitmun/sitmun/issues/403), [#404](https://github.com/sitmun/sitmun/issues/404)). Liquibase allows any string here ([logicalFilePath](https://docs.liquibase.com/oss/reference-guide-4-33/changelog-attributes/logicalfilepath)). Keycloak uses the same version-file layout and id form ([jpa-changelog-26.8.0.xml](https://github.com/keycloak/keycloak/blob/main/model/jpa/src/main/resources/META-INF/jpa-changelog-26.8.0.xml)).

## Notes

- **Changesets that run first.** The two `1.3.1-403-restore-changelog-filenames-*` changesets in the shipped [`releases/1.3.1.yaml`](../sitmun-backend/src/main/resources/db/changelog/releases/1.3.1.yaml) have `runOrder: first`, so they run before `releases/1.2.9.yaml` and `releases/1.3.0.yaml`, on a fresh install too. They rename 1.2.x `DATABASECHANGELOG` rows that the frozen 1.3.0 version check reads ([#403](https://github.com/sitmun/sitmun/issues/403), [1.2.9 to 1.3.0](upgrade/1.2.9-to-1.3.0.md)). Use `runOrder: first` only for a change that must run before an earlier version's changesets. These two were merged as `sqlFile` changes in a separate `releases/1.3.1-upgrade.yaml`, and their SQL reads `${upgrade.defaultLanguage}`, so they carry `validCheckSum: ANY` (see Properties). [`generate_legacy_upgrade.py`](../tools/bin/generate_legacy_upgrade.py) writes them.
- **Properties.** Liquibase fills a `${property}` in inline SQL before it computes the checksum, so the checksum follows the value: the 1.3.1 restore changesets hash to `9:a03b…` with no `SITMUN_UPGRADE_DEFAULT_LANGUAGE` and `9:ce59…` with `es`. A changeset whose SQL uses a property carries `validCheckSum: ANY`. Liquibase then accepts any stored checksum for it and no longer detects an edit, so keep such SQL generated and tested, and avoid properties in new changesets.
- **Dialects.** The shipped tree runs on PostgreSQL 12 or later and Oracle 11g Release 2 or later. Split a changeset by `dbms:` when they differ. The backend tests also run the shipped changesets on H2: a change H2 needs and the shipped changeset filters out goes in the test tree's version file with `dbms: h2`.
- **Seed data.** A wrong released row is fixed with an `UPDATE` in the version file. A changeset that inserts rows with explicit ids also advances `STM_SEQUENCE` for those tables.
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

Rule 2 is not checked: a changeset merged to `dev` and edited before the release tag passes the gates, and breaks the databases that ran it. The CI job is [`liquibase-immutability.yml`](../.github/workflows/liquibase-immutability.yml). The gate compares ids and file content, not checksums: the upgrade jobs in [`liquibase-upgrade.yml`](../.github/workflows/liquibase-upgrade.yml) check that every released changeset keeps its checksum on a real database.
