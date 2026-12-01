# Upgrade an existing installation

You upgrade in one move, from the version you run to the current one. You never install a version in between.

1. Back up the database.
2. Run the check, and fix what it reports.
3. Start the current version.

## 1. Back up the database

Use your database server's own backup. [DEPLOYMENT.md](../../DEPLOYMENT.md#backup) shows the command for the bundled PostgreSQL. The backup is your way back.

## 2. Run the check

The check reads your database and tells you which version you run, whether it can be upgraded, and what to fix first. It changes nothing, so run it while the old version is still working.

Download the file for your database server: [upgrade-check.postgresql.sql](sql/upgrade-check.postgresql.sql) or [upgrade-check.oracle.sql](sql/upgrade-check.oracle.sql). Run it with the language your catalogue texts are written in, for example `ca`, `es`, or `en`:

```bash
psql -h <host> -U <user> -d <database> -v language=ca -f upgrade-check.postgresql.sql
```

```bash
sqlplus -s <user>/<password>@//<host>:1521/<service> @upgrade-check.oracle.sql ca
```

With the bundled PostgreSQL container:

```bash
docker compose exec -T postgres psql -U sitmun3 -d sitmun3 -v language=ca < upgrade-check.postgresql.sql
```

It answers like this:

```text
SITMUN upgrade check
  Database server:    PostgreSQL 16.16
  Installed version:  1.2.2 to 1.2.7
  Default language:   PROBLEM  you gave "ca" and STM_CONF language.default is "en". Make them the same
  Layer styles:       PROBLEM  layers 12, 40 share a style (GEO_STYID). Give each its own
RESULT: NOT READY. Fix the 2 PROBLEM line(s) above and run this check again.
```

Fix each `PROBLEM` line and run it again until the last line says `READY`. A `NOTE` line is something to know, not something to fix.

The upgrade keeps your own settings: your default language, your users, and the configuration of the built-in tasks are not touched. It also keeps your usage log as it is, including rows about users, territories, or applications you deleted since.

| Last line | What it means |
|---|---|
| `READY` | Go to step 3 |
| `NOT READY` | Fix the `PROBLEM` lines. [What each line means](#what-each-line-means) |
| `CANNOT UPGRADE` | A 1.1.0 install that never finished, or a changelog no release writes. See [note 3](#note-3-121-and-earlier) |
| `not a SITMUN database, or it is empty` | Nothing to upgrade. Starting the current version installs it |

## 3. Start the current version

1. If the check printed a line for `.env`, for example `SITMUN_UPGRADE_DEFAULT_LANGUAGE=ca`, add it. For a 1.3.0 database it prints none.
2. Stop the old version. Leave the database running.
3. Start the current version on the same database, with the settings you already use:

   ```bash
   docker compose up -d --pull always --no-build
   ```

The backend upgrades the database while it starts and answers requests only when it has finished. Do not stop it in the middle.

When it is up, log in to the administration and look at your applications, layers, and territories. Keep the backup until you are satisfied.

If it does not come up, read `docker compose logs backend`:

| The log says | Your database | What to do |
|---|---|---|
| `upgrade to 1.2.8 first`, a message about `language.default`, or `shared geo_styid` | unchanged | The check reports the same thing. Run it, fix it, and start again |
| `upgrade from 1.2.1 or earlier: fix these columns first` and a list | unchanged | See [note 3](#note-3-121-and-earlier). Fix the listed columns and start again |
| `ORA-` or another database error | assume it is partly upgraded | Restore the backup, start your old version, and report the error with the log |

## What each line means

| Line | Why it matters | How to fix a `PROBLEM` |
|---|---|---|
| Default language | The upgrade adds translations, and must know which language your own texts are in | The language you give, the row `language.default` of the table `STM_CONF`, and the table `STM_LANGUAGE` must agree. Change the row, or give the language the row has |
| Layer styles | From 1.3.0 two layers cannot use the same style | Give each listed layer its own style |

One setting the check cannot see: the current version checks the certificate of every map server it calls. If you use a server with a self-signed certificate, set `SITMUN_CLIENT_UNSAFE_ALLOWED_HOSTS` in `.env` to its host name, or to several separated by commas. `*` turns the check off for every server.

## Which versions upgrade

The check tells you this for your database. This table is the whole picture. **yes** means the three steps above are all you need.

| You run | PostgreSQL 12 or later | Oracle 23ai | Oracle 11g to 21c |
|---|---|---|---|
| 1.3.0 | yes | yes | yes |
| 1.2.9 | yes | yes | see note 1 |
| 1.2.8 | yes | yes | yes |
| 1.2.7 | yes | yes | yes |
| 1.2.6 | yes | yes | see note 2 |
| 1.2.5 | yes | yes | see note 2 |
| 1.2.4 | yes | yes | see note 2 |
| 1.2.3 | yes | yes | see note 2 |
| 1.2.2 | yes | yes | see note 2 |
| 1.2.1 | yes, see note 3 | yes, see note 3 | see note 3 |
| 1.2.0 | yes, see note 3 | yes, see note 3 | see note 3 |
| 1.1.1 | yes, see note 3 | yes, see note 3 | see note 3 |
| 1.1.0 | no | no | no |

**no** means there is no upgrade from that version yet. See [note 3](#note-3-121-and-earlier).

### What was run

Each **yes** and each note above is a case that [`liquibase-upgrade.yml`](../../.github/workflows/liquibase-upgrade.yml) runs on every change to the database changelog. The lists are `versions_for` in [`test_liquibase_upgrade_from_old_releases.sh`](../../tools/tests/test_liquibase_upgrade_from_old_releases.sh).

| Server | Job | Installed as shipped, then upgraded | Other cases |
|---|---|---|---|
| PostgreSQL 12 | `Upgrade PostgreSQL 12` | 1.1.1 to 1.3.0, every version | 1.1.0 refused |
| PostgreSQL 16 | `Upgrade PostgreSQL 16` | 1.1.1 to 1.3.0, every version | 1.1.0 refused |
| PostgreSQL 18 | `Upgrade PostgreSQL 18` | 1.1.1 to 1.3.0, every version | 1.1.0 refused |
| Oracle 23ai | `Upgrade Oracle 23ai` | 1.1.1 to 1.3.0, every version | 1.1.0 refused |
| Oracle 11g | `Upgrade Oracle 11g` | 1.2.7, 1.2.8, 1.3.0 | 1.2.9 stopped at 22c; 1.2.2 to 1.2.6 and 1.2.9 corrected by hand |
| Oracle 21c | `Upgrade Oracle 21c (stand-in for 19c)` | 1.2.7, 1.2.8, 1.3.0 | 1.2.9 stopped at 22c; 1.2.2 to 1.2.6 and 1.2.9 corrected by hand |

No job runs PostgreSQL 13 to 15, PostgreSQL 17, Oracle 12c to 19c, or a database with your data. If your server is not in the table, try the upgrade on a copy first.

### Note 1: 1.2.9 on Oracle 11g to 21c

**Your situation.** 1.2.9 never finished installing on your server. It stopped with `ORA-00923` at a step named `22c_document_export_codelists`, because that step is written for Oracle 23ai. Your database is almost complete: it lacks the document-export code values, the PDF tasks, and the default templates.

**What to do.** Follow the three steps on the database as it is. The upgrade recognises a 1.2.9 that stopped there and adds what is missing. Do not try to finish 1.2.9 first.

If someone got past that step, the three steps also apply. A step 22c corrected by hand to Oracle 11g syntax is run on Oracle 11g and Oracle 21c. The fix published on the stack `dev` branch (steps named `26_*`) was run once, on Oracle 23ai, and no job repeats it: try it on a copy first.

### Note 2: 1.2.2 to 1.2.6 on Oracle 11g to 21c

**Your situation.** These versions do not install on your server. Their first step fails with `ORA-00984` on Oracle 11g and `ORA-00904` on Oracle 21c, because the schema uses `DEFAULT FALSE`, which only Oracle 23ai accepts. Nothing is created, so normally there is no database to upgrade.

**What to do.** If the install failed and you have no working SITMUN, install the current version on an empty schema.

If you do have a working database, someone corrected the schema file by hand before installing, changing `DEFAULT FALSE` to `DEFAULT 0`. Follow the three steps: the upgrade works on such a database.

### Note 3: 1.2.1 and earlier

**Your situation.** 1.2.2 was a new start: the same tables, with other column rules, other keys, and another upgrade history. No release converted a 1.2.1 database to it.

**1.1.1, 1.2.0 and 1.2.1, on PostgreSQL or Oracle 23ai:** follow the three steps. The upgrade converts the database to the 1.2.2 layout first and then continues as for any later version. Before it changes anything it checks your data against the stricter column rules of 1.2.2. If a column that becomes required holds an empty value, it stops, names each such column, and leaves the database as it was. Fill in those values and start again.

What it keeps as it is: your task types, territory types, and code-list values. 1.2.2 dropped some of them, and the current screens may not offer every option an old task used. This conversion was tested only on databases installed from those versions' own demo data, so try it on a copy first.

**1.1.1, 1.2.0 and 1.2.1, on Oracle 11g to 21c:** these versions do not install there. 1.1.1 and 1.2.0 were tried on Oracle 11g and failed at their first step. 1.2.1 ships the same schema file and was not tried, and none of the three was tried on Oracle 21c. No job installs them on these servers. If you have no working SITMUN, install the current version on an empty schema.

**1.1.0, on any server:** there is no upgrade. As shipped it stops partway on PostgreSQL and Oracle 23ai, and it failed at its first step on Oracle 11g. The current version does not recognise what such an install left: it stops with `upgrade to 1.2.8 first` and changes nothing. A 1.1.0 that someone corrected by hand until it finished is not supported yet either. Install the current version on an empty database.

## More detail

- [What the upgrade does](what-the-upgrade-does.md): every change the upgrade makes to the database, step by step.
- [DEPLOYMENT.md](../../DEPLOYMENT.md): images, settings, databases, and backup.
- How this guide is checked: [`test_liquibase_upgrade_from_old_releases.sh`](../../tools/tests/test_liquibase_upgrade_from_old_releases.sh) lists, for each server, every version in the table above. It installs each as it shipped, runs the check on it, upgrades it, and starts the backend on the result. [`liquibase-upgrade.yml`](../../.github/workflows/liquibase-upgrade.yml) runs it once per server.
