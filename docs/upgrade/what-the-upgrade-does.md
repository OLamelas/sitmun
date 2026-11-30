# What the upgrade does

Reference for [Upgrade an existing installation](README.md). The backend runs the shipped changelog on every start, and one changelog serves every database: each step below runs only on a database that needs it. The steps run in this order.

| Step | Runs on a database installed at | Where |
|---|---|---|
| [0. Convert 1.1.1 to 1.2.1 to the 1.2.2 layout](#0-convert-111-to-121-to-the-122-layout) | 1.1.1 to 1.2.1 | [`releases/1.2.2.yaml`](../../sitmun-backend/src/main/resources/db/changelog/releases/1.2.2.yaml) |
| [1. Bring 1.2.2 to 1.2.7 up to 1.2.8](#1-bring-122-to-127-up-to-128) | 1.1.1 to 1.2.7 | [`releases/1.2.8.yaml`](../../sitmun-backend/src/main/resources/db/changelog/releases/1.2.8.yaml) |
| [2. Restore changelog file names](#2-restore-changelog-file-names) | any 1.2.x | [`releases/1.3.1.yaml`](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.1.yaml) |
| [3. Version check](#3-version-check) | any, including empty | [`releases/1.2.9.yaml`](../../sitmun-backend/src/main/resources/db/changelog/releases/1.2.9.yaml) |
| [4. Catch up to 1.2.9](#4-catch-up-to-129) | 1.2.2 to 1.2.8, and a 1.2.9 that stopped on Oracle | [`releases/1.2.9/`](../../sitmun-backend/src/main/resources/db/changelog/releases/1.2.9/) |
| [5. 1.2.9 to 1.3.0](#5-129-to-130) | any 1.2.x | [`releases/1.3.0/from-1.2.9/`](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.0/from-1.2.9/) |
| 6. Later versions | any | `releases/1.3.1.yaml` and after. 1.3.1 drops the foreign keys of `STM_LOG`, and on Oracle rebuilds `STM_TREE_NOD.TNO_TASKID` before step 5 |

An empty database skips steps 0, 1, 2, 4, and 5 and loads the 1.3.0 baseline in [`releases/1.3.0.yaml`](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.0.yaml).

## 0. Convert 1.1.1 to 1.2.1 to the 1.2.2 layout

1.2.2 started again from a new baseline. A database installed at 1.2.1 and one installed at 1.2.2 have the same tables and the same columns. Measured on PostgreSQL 16 (Oracle 23ai is alike, with 94 columns), they differ in:

- 95 column definitions: 80 become required, the rest get longer or gain a default. Six got shorter in 1.2.2, and step 4 widens each back to its 1.2.1 length, so the conversion leaves those alone;
- the keys: delete rules, two missing foreign keys on `STM_APP_BCKG`, the column order of one primary key, and 16 names;
- the changelog: 38 rows with other ids, of which `14`, `15`, and `16` are also ids of 1.2.8 changesets;
- three task-type names the application looks up: `básica`, `consulta`, and `mas info` are `basic`, `query`, and `moreInfo` from 1.2.2 on.

[`releases/1.2.2.yaml`](../../sitmun-backend/src/main/resources/db/changelog/releases/1.2.2.yaml) runs on a database whose changelog has rows `8` and `21` by `sitmun`, which is every 1.1.1 to 1.2.1 install and no later one. In order:

1. **It refuses first.** `1.2.2-preflight-*` raises the refusals of step 3, and `upgrade from 1.2.1 or earlier: fix these columns first` with the list when a column that becomes required holds an empty value.
2. **On 1.1.1, it runs the changesets 22 to 32** that 1.2.0 added, taken from the 1.2.1 release.
3. **It aligns the schema.** Each column takes its 1.2.2 default and required rule, and its 1.2.2 length when that is longer. Every foreign key and unique key is dropped and created again with the 1.2.2 name, columns, and delete rule; `STM_LOG` gets none. The list is [`tools/seed-data/upgrade/1.2.1-to-1.2.2/`](../../tools/seed-data/upgrade/1.2.1-to-1.2.2/).
4. **It renames the three task types** that still have their 1.2.1 name, and adds the `edit` type.
5. **It sets the old changelog rows aside** as `before-1.2.2-<id>` and records the seven rows of the 1.2.2 baseline as `MARK_RAN`, with `converted from 1.2.1 by releases/1.2.2.yaml` in `COMMENTS`.

Step 1 then sees a 1.2.2 database. After the whole upgrade, a 1.1.1 and a 1.2.1 database have the schema of an upgraded 1.2.7, column for column and key for key.

Not converted: task types, territory types, and code-list values that 1.2.1 had and 1.2.2 dropped stay as rows. A 1.1.0 install, which stops before its row `21`, is not recognised. Tested on PostgreSQL 16 and Oracle 23ai, on installs of each version's demo data.

[`generate_release_1_2_2.py`](../../tools/bin/generate_release_1_2_2.py) writes the file.

## 1. Bring 1.2.2 to 1.2.7 up to 1.2.8

1.2.3 to 1.2.7 changed no table. Each edited the 1.2.2 seed files in place, and 1.2.8 added changesets 08 to 18. No 1.2.x release upgraded such a database to 1.2.8: 1.2.8 refuses it, because its `sitmun:1` changeset has a new checksum. [`releases/1.2.8.yaml`](../../sitmun-backend/src/main/resources/db/changelog/releases/1.2.8.yaml) does, in this order:

1. **It refuses first.** `1.2.8-preflight-*` stops, before anything changes, for the reasons step 3 would stop later: a default language that is missing or does not match `STM_CONF`, and two cartography rows that share `geo_styid`. The messages are those of step 3.
2. **It adds the built-in rows the database lacks.** Across the 1.2.2 to 1.2.9 seed files, the only rows an older database needs and does not have are the task types `moreInfo` (1.2.3) and `localizador` (1.2.7) and the viewer controls `sitmun.moreInfo` and `sitmun.locator`. Each is inserted only when absent. A control that still has its 1.2.3 name `sitna.moreInfo` is renamed. Nothing else in the seed is loaded: the upgrade does not touch `STM_CONF`, `STM_USER`, the built-in tasks, or any value an administrator changed. The 1.2.9 release loaded every seed file again and replaced them.
3. **It runs the 1.2.8 changesets 08 to 18:** the responsible institution of an application, language order and enabled flag, the template and More Info Advanced task types, the template alias of a task relation, and the literal translation tables with their More Info Advanced sentences. Changeset 09 sets the names of the five shipped languages, as it did in 1.2.8.
4. **It records the 1.2.8 changelog rows** of 08 to 18 as `MARK_RAN`, with `applied by releases/1.2.8.yaml` in `COMMENTS`, so the version check reads a 1.2.8 database. Steps 4 and 5 continue from there, and step 5 adds the code-list values and translations that later releases shipped, matched by list and value and never by id.

On Oracle, `1.2.8-app-tree-columns-oracle` also adds `ATR_ID` and `ATR_ORDER` to `STM_APP_TREE` when they are absent. Step 4 names `ATR_ID` in a PL/SQL block, which Oracle compiles only when the column exists.

The 1.2.2 and 1.2.3 seeds numbered `STM_TRANSLATION` differently from later releases, which stopped the 1.2.9 release on Oracle with `ORA-00001` ([#152](https://github.com/sitmun/sitmun/issues/152)). This step loads no translation, and step 5 gives each new translation a free id, so that collision does not happen here.

Every changeset of this step runs before the version check and is skipped without a changelog row on any other database. [Database changelogs](../database-changelogs.md) says why. [`generate_release_1_2_8.py`](../../tools/bin/generate_release_1_2_8.py) writes the file from the stack tags `1.2.8` and `1.2.9`.

## 2. Restore changelog file names

The `FILENAME` of a 1.2.x row depends on the Liquibase that wrote it. The 4.29 and 4.30 command lines record each included file. Liquibase 4.31.0 and later, which every 1.2.x backend ran (4.33.0 in 1.2.0 and 1.2.1, 4.31.1 from 1.2.2), record `master.xml`, the profile changelog's `logicalFilePath`, for every changeset. The check matches rows by id, author, and file name. Before it, the two `1.3.1-403-restore-changelog-filenames-*` changesets of [releases/1.3.1.yaml](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.1.yaml), one for PostgreSQL and one for Oracle, run first (`runOrder: first`) and match each `sitmun` row by id, whatever its file name, and set it to the file that id belongs to in the 1.2.9 master. Then they run the same check in the same block. A refusal rolls the renames back. A row that already names its file, a row from another author, and a row whose id is not in that master are left alone. On Oracle, the same step accepts the stack `dev` fix for changeset 22c (sitmun/sitmun-application-stack#74), which ran 22, 22b, and 22c again as 26, 26b, and 26c. Each 26 changeset writes what its 22 counterpart writes. When a 22 row is missing and its 26 row is present, the step records the 22 row as `MARK_RAN` with `applied as <26 id>` in `COMMENTS`, and keeps the 26 row. A database that already ran the 1.3.0 check skips this step.

## 3. Version check

The check then runs: [00-version-check.postgresql.sql](../../sitmun-backend/src/main/resources/db/changelog/releases/1.2.9/00-version-check.postgresql.sql) and [00-version-check.oracle.sql](../../sitmun-backend/src/main/resources/db/changelog/releases/1.2.9/00-version-check.oracle.sql). The hop steps are under `db/changelog/releases/1.3.0/from-1.2.9/`. The required rows are the fixtures under `sitmun-backend/src/test/resources/db/databasechangelog/1.2.9/`.

The check accepts:

- an empty database: no `stm_app` table and none of the 1.2.8 rows. It loads the baseline;
- a database with every 1.2.8 changelog row, whose 1.2.9 rows, if any, are a prefix of the 1.2.9 master order. A full 1.2.9 database is that prefix, and so is a 1.2.2 to 1.2.7 database after step 1. A database that stopped partway through 1.2.9 is accepted when the rows it has are the leading ones. An extra changelog row added after 1.2.9 is allowed.

It stops, and leaves the database unchanged, with:

- `upgrade to 1.2.8 first`, for a database that has `stm_app` and not the 1.2.8 rows (a 1.1.0 install that stopped), and for a 1.2.9 history with a gap, such as changeset 21 without changeset 20;
- `shared geo_styid`, when two cartography rows share `geo_styid`;
- a default-language message, when `SITMUN_UPGRADE_DEFAULT_LANGUAGE` is missing, `STM_CONF` has no `language.default`, the two differ, or that language is not in `STM_LANGUAGE`.

## 4. Catch up to 1.2.9

Oracle before 23 cannot finish the released 1.2.9 changelog. Its changeset 22c uses `SELECT` without `FROM` and the literal `TRUE`, which are Oracle 23ai syntax, so an install on Oracle 11 or Oracle 21 stops there. Oracle 19c was not tested; Oracle 21 is the stand-in. That changeset file is not in this tree; the 1.2.9 fixtures under `sitmun-backend/src/test/resources/db/databasechangelog/1.2.9/` include the row.

The catch-up is [01-catch-up.postgresql.sql](../../sitmun-backend/src/main/resources/db/changelog/releases/1.2.9/01-catch-up.postgresql.sql) and [01-catch-up.oracle.sql](../../sitmun-backend/src/main/resources/db/changelog/releases/1.2.9/01-catch-up.oracle.sql). Each 1.2.9 step is its own changeset. A step runs when the legacy schema is present and that step's 1.2.9 changelog row is absent. Adding a column, a key, or a row is also skipped when that object is already there, so a rerun after a partial Oracle failure does not repeat finished work. It does not put back a task a partner deleted after 1.2.9 had recorded the step.

The catch-up adds `TNO_DEFAULT`, `ATR_ID`, and `ATR_ORDER` when they are absent, rebuilds the application-tree primary key as `STM_ATR_PK` only when it is not already a single-column key on `ATR_ID`, and adds `STM_ATR_UK` when it is absent. On Oracle the old key name is read from `user_constraints`, because 1.2.8 stored it as a `SYS_C` name. A 1.2.8 tree node already stores `TNO_ACTIVE` as `NOT NULL`. Step 5 sets that only when the column is still nullable. It widens a column only when the column is shorter than the 1.2.9 length. It inserts task types 17 and 18 when those ids are absent. It does not restate changeset 22c. Step 5 inserts the `documentExport` code values. It inserts the four PDF tasks and the two default templates when no task of that type has that name, one statement per row, using the next free task id. It restates the three authentication-mode updates. It sets `USE_USER` to `admin` on user 1 when that name is null.

A database stopped at 22c has the rows through 22b, and the catch-up inserts the PDF tasks and the default templates. A 1.2.8 database never ran changeset 22, so the catch-up inserts task types 17 and 18 directly. A finished 1.2.9 database on PostgreSQL or Oracle 23 already has these rows, and the catch-up does not run.

1.3.0 shipped this step with five foreign keys from `STM_LOG` to applications, cartographies, tasks, territories, and users, and a refusal (`STM_LOG orphan count`) of a log that points at a deleted one. 1.2.2 to 1.2.8 had no such key, so a live database has those rows. 1.3.1 took both out of the step, under its released checksum: a usage log keeps the id of what it logged. `1.3.1-log-keeps-deleted-references-*` in [`releases/1.3.1.yaml`](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.1.yaml) drops the keys from every database that has them: a new install, a 1.2.9, a 1.3.0.

## 5. 1.2.9 to 1.3.0

The schema change is the catalog difference between the tagged 1.2.9 database and a fresh 1.3.0 database. On PostgreSQL 16, [02-schema.postgresql.sql](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.0/from-1.2.9/02-schema.postgresql.sql) applies the changes below. On Oracle 23, [02-schema.oracle.sql](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.0/from-1.2.9/02-schema.oracle.sql) makes columns and indexes match, and makes each key cover the same columns with the same delete rule. Primary keys that 1.2.9 created without a name keep the name Oracle assigned. The difference is:

- `pgi_options` on `stm_par_gi`
- tables `stm_par_gs`, `stm_service_check`, `stm_service_check_sample`, and `stm_service_usage`. The new observed-time columns are stored with a time zone. They are created empty. A database that already had those times without a time zone is copied as UTC by [service-check-observed-timestamptz.postgresql.sql](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.0/service-check-observed-timestamptz.postgresql.sql) and [service-check-observed-timestamptz.oracle.sql](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.0/service-check-observed-timestamptz.oracle.sql), which are changesets of `releases/1.3.0.yaml`, not of this step
- `tas_title` on `stm_task`, 250 characters, optional
- `tno_active` becomes mandatory, default on
- `use_email` becomes 250 characters
- `code_otp`, `tre_image_name`, `tno_style`, and `tno_view_mode` widen to 255 characters
- unique index `stm_ltr_literal_uk` on the literal text
- unique key `stm_geo_uk_styid` on `geo_styid`
- [06-tree-node-type.sql](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.0/from-1.2.9/06-tree-node-type.sql) fills an empty tree type with `cartography` when the tree has a layer and no task. On a cartography or edition tree, an empty node type becomes `cartography` when the node has a layer, and `folder` when it has neither a layer nor a task. A type that is already set stays
- [07-legend-type.sql](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.0/from-1.2.9/07-legend-type.sql) renames legend type `CAPABILITIES` to `LEGENDURL` and updates the shipped legend descriptions

First-run uses the built-in admin password. `setup.languageConfigured` is not stored. Those are product rules, not columns added by `02-schema`.

Existing tables are not created again. The baseline changesets are marked already run when the 1.2.9 schema changeset is present. See the preconditions in [releases/1.3.0.yaml](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.0.yaml).

System code-list rows are matched by list and value, never by id. A missing row is inserted with the next free id, `COD_SYSTEM` true, and the shipped description in the confirmed default language. A row that is already there is set to `COD_SYSTEM` true. Its description is not changed. Rows that were already system in 1.2.9 also get the shipped default flag. Rows that become system in 1.3.0 keep a partner's default. A value a partner deleted comes back. `downloadTask.scope` values `A`, `U`, and `C` stay removable.

The lists whose values become fixed are `applicationParameter.type`, `cartography.geometryType`, `cartography.legendType`, `cartographyFilter.type`, `cartographyFilter.valueType`, `cartographyParameter.format`, `cartographyParameter.geometryKind`, `cartographyParameter.preferredGeometryType`, `cartographyParameter.type`, `cartographyServiceParameter.type`, `cartographySpatialSelectionParameter.format`, `cartographySpatialSelectionParameter.type`, `databaseConnection.driver`, `serviceParameter.type`, `territory.scope`, `user.identificationType`, and `userPosition.type`. The four JDBC drivers are `org.h2.Driver`, `org.postgresql.Driver`, `oracle.jdbc.OracleDriver`, and `com.microsoft.sqlserver.jdbc.SQLServerDriver`. The shipped rows are every `cod_system` true line in [codelists.csv](../../tools/seed-data/baseline/codelists.csv). The values the product code reads are [required-codelists.yaml](../../sitmun-backend/src/test/resources/required-codelists.yaml).

Portuguese (`pt-PT`) is added when `lan_shortname = 'pt-PT'` is absent. The new row takes the next free `LAN_ID`, name `Português`, order 6, and enabled. An existing Portuguese row keeps its id, name, order, and enabled flag. Missing `Language.name` rows for Portuguese and for the other shipped languages in Portuguese are inserted the same way as other translations: matched by shortname, never by id. [04-translations](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.0/from-1.2.9/04-translations.postgresql.sql) also inserts Portuguese code-value and task labels. [04b-literal-values](../../sitmun-backend/src/main/resources/db/changelog/releases/1.3.0/from-1.2.9/04b-literal-values.postgresql.sql) inserts Portuguese template-sentence values. Oracle uses the matching `.oracle.sql` files.

Translations are inserted only for a language that is already in the database, only when that element, column, and language are absent, and not for the database's default language. The element id is the id in this database. `TRA_ID` uses the fresh-install id when it is free, otherwise the next free id. Existing translation rows are not renumbered. An English code-value label is corrected only when it still holds the wrong text shipped earlier. Translations of tasks, territory types, and task groups are not added when their base names are not in English, because the upgrade finds those rows by the English name.

A template sentence value is inserted when the sentence is already in the database, the language is already in the database, and that language has no value for the sentence. A value that is already there is not changed. A sentence a partner deleted is not inserted again. Each new value takes the next free `LTV_ID`, one statement per row. The title of More Info Advanced is not part of this step.

Each `STM_SEQUENCE` counter becomes whichever is higher: its current value, or one past the highest id in that table. A counter does not move backward. A fresh install sets each counter to one past the highest id in that table.

On Oracle, step 5 narrows `STM_TREE_NOD.TNO_TASKID` from `INTEGER` to `NUMBER(10, 0)`, and Oracle refuses that (`ORA-01440`) when any tree node points at a task. `1.3.1-tree-node-task-id-oracle` runs first: it copies the values into a new `NUMBER(10, 0)` column, swaps the columns, and puts the foreign key back, so the frozen statement finds nothing to change.

## What stays

A fresh 1.3.0 database has the same columns, foreign keys, constraint names, and system code lists on H2, Oracle, and PostgreSQL. PostgreSQL spells a boolean as `boolean` and Oracle as `number(1)`. A string is `character varying` on PostgreSQL and H2, and `varchar2` on Oracle. The literal-translation-value primary key is `stm_ltv_pkey` on all three. A PostgreSQL database that already used the longer name is renamed. Oracle primary keys created without a name keep the `SYS_C` name. Application rows, including code-list rows an administrator created, keep their ids. The profile changelog files [profiles/postgres/liquibase/master.xml](../../profiles/postgres/liquibase/master.xml) and [profiles/oracle/liquibase/master.xml](../../profiles/oracle/liquibase/master.xml) include the shipped master. The profile configuration points at `classpath:/db/changelog/db.changelog-master.yaml`.
