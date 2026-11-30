#!/usr/bin/env bash
# Install old stack releases as they shipped and upgrade each with this tree's changelog.
#
# Usage: bash tools/tests/test_liquibase_upgrade_from_old_releases.sh postgres-16 1.2.2 1.2.3 1.2.4 1.2.6 1.2.7
#        bash tools/tests/test_liquibase_upgrade_from_old_releases.sh oracle-23 1.2.3 1.2.7
#        bash tools/tests/test_liquibase_upgrade_from_old_releases.sh oracle-11 1.2.7
#        bash tools/tests/test_liquibase_upgrade_from_old_releases.sh postgres-16 refused:1.2.1
#        bash tools/tests/test_liquibase_upgrade_from_old_releases.sh oracle-11 patched:1.2.6 patched:1.2.9
#
# One server holds every version: a database each on PostgreSQL, a schema each on
# Oracle. The release is installed by the Liquibase its backend ran. The upgrade
# is the Liquibase 4.29 command line on the shipped changelog, run twice: the
# second run must add no changelog row. `refused:<version>` expects
# `upgrade to 1.2.8 first` and an unchanged changelog instead.
#
# Before each upgrade it runs docs/upgrade/sql/upgrade-check.<dialect>.sql and
# expects the version it names and its verdict. `problems:<version>` breaks the
# two things the check looks for and expects two PROBLEM lines; it does not
# upgrade.
#
# Every database gets a log row that points at a user that does not exist. The
# upgrade must keep it: the usage log has no foreign key from 1.3.1 on.
#
# Every database also has a tree node that points at a task: the demo data of
# 1.1.1 to 1.2.1 has some, and a later release gets one here. The 1.3.0 upgrade
# narrows that column, which Oracle refuses on a column with values (ORA-01440).
#
# `patched:<version>` installs a release that does not install on Oracle before
# 23ai, with the correction an administrator would make by hand: boolean
# literals in the schema file become 0 and 1, and the two inserts of the 1.2.9
# changeset 22c select `1, 1 ... FROM DUAL`.
#
# Liquibase runs in this machine's Docker. On macOS the oracle-11 and oracle-21
# servers run in the Colima oracle-xe profile and are reached through their port.
# test_liquibase_upgrade_from_1.2.9.sh starts the backend on an upgraded database.
set -uo pipefail

ENGINE="${1:?usage: postgres-16|postgres-12|oracle-23|oracle-21|oracle-11 <version|refused:version>...}"
shift
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STACK="legacy/sitmun-application-stack/sitmun-application-stack"
SHIPPED="$REPO_ROOT/sitmun-backend/src/main/resources/db/changelog"
OUT="$REPO_ROOT/build/upgrade-old-releases/$ENGINE"
NAME="sitmun-upgrade-old-${ENGINE}"
DB=(docker)
PASS=0
FAIL=0

ok() { echo "  ✓ $*"; PASS=$((PASS + 1)); }
fail() { echo "  ✗ $*"; FAIL=$((FAIL + 1)); }

case "$ENGINE" in
  postgres-16) KIND=postgres; IMAGE=postgres:16-alpine; PORT=54370 ;;
  postgres-12) KIND=postgres; IMAGE=postgres:12-alpine; PORT=54371 ;;
  oracle-23) KIND=oracle; IMAGE=gvenzl/oracle-free:23-slim; SERVICE=FREEPDB1; PORT=15340 ;;
  oracle-21) KIND=oracle; IMAGE=gvenzl/oracle-xe:21-slim; SERVICE=XEPDB1; PORT=15341 ;;
  oracle-11) KIND=oracle; IMAGE=gvenzl/oracle-xe:11; SERVICE=XE; PORT=15342 ;;
  *) echo "unknown engine $ENGINE" >&2; exit 2 ;;
esac
if [[ "$ENGINE" == oracle-11 || "$ENGINE" == oracle-21 ]] && [[ "$(uname -s)" == "Darwin" ]]; then
  DB=(colima ssh --profile oracle-xe -- sudo docker)
fi
PROFILE=$KIND
mkdir -p "$OUT"
trap '[[ -n "${SITMUN_UPGRADE_KEEP_DB:-}" ]] || "${DB[@]}" rm -f "$NAME" >/dev/null 2>&1' EXIT

"${DB[@]}" rm -f "$NAME" >/dev/null 2>&1 || true
if [[ "$KIND" == postgres ]]; then
  "${DB[@]}" run -d --name "$NAME" -p "${PORT}:5432" -e POSTGRES_USER=sitmun3 -e POSTGRES_PASSWORD=sitmun3 "$IMAGE" >/dev/null || exit 2
  for _ in $(seq 1 60); do
    ready=$("${DB[@]}" logs "$NAME" 2>&1 | grep -c "database system is ready to accept connections" || true)
    [[ "$ready" -ge 2 ]] && break
    sleep 1
  done
else
  "${DB[@]}" run -d --name "$NAME" -p "${PORT}:1521" -e ORACLE_PASSWORD=password "$IMAGE" >/dev/null || exit 2
  for _ in $(seq 1 180); do
    "${DB[@]}" logs "$NAME" 2>&1 | grep -q "DATABASE IS READY TO USE" && break
    sleep 5
  done
fi

# create <name>: an empty database (PostgreSQL) or schema (Oracle) for one version.
create() {
  if [[ "$KIND" == postgres ]]; then
    "${DB[@]}" exec "$NAME" psql -U sitmun3 -d postgres -qc "CREATE DATABASE $1" >/dev/null
  else
    printf 'CREATE USER %s IDENTIFIED BY sitmun3;\nGRANT CONNECT, RESOURCE, CREATE VIEW, UNLIMITED TABLESPACE TO %s;\nEXIT\n' "$1" "$1" \
      | "${DB[@]}" exec -i "$NAME" sqlplus -s "system/password@//localhost:1521/${SERVICE}" >/dev/null
  fi
}

# query <name> <sql>: one value.
query() {
  if [[ "$KIND" == postgres ]]; then
    "${DB[@]}" exec "$NAME" psql -U sitmun3 -d "$1" -tAc "$2" 2>/dev/null | tr -d '[:space:]'
  else
    printf 'SET HEADING OFF FEEDBACK OFF PAGESIZE 0\n%s;\nEXIT\n' "$2" \
      | "${DB[@]}" exec -i "$NAME" sqlplus -s "$1/sitmun3@//localhost:1521/${SERVICE}" 2>/dev/null | tr -d '[:space:]'
  fi
}

# liquibase <name> <image tag> <changelog dir> <changelog file> [argument...]
liquibase() {
  local name="$1" version="$2" dir="$3" file="$4" url user
  shift 4
  if [[ "$KIND" == postgres ]]; then
    url="jdbc:postgresql://host.docker.internal:${PORT}/${name}"; user=sitmun3
  else
    url="jdbc:oracle:thin:@//host.docker.internal:${PORT}/${SERVICE}"; user="$name"
  fi
  local run=(docker run --rm --add-host=host.docker.internal:host-gateway)
  [[ "$ENGINE" == oracle-11 ]] && run+=(-e "JAVA_TOOL_OPTIONS=-Doracle.jdbc.timezoneAsRegion=false")
  "${run[@]}" -v "$dir:/changelog:ro" "liquibase/liquibase:$version" --search-path=/changelog \
    --url="$url" --username="$user" --password=sitmun3 --changeLogFile="$file" update "$@"
}

install() {
  local version="$1" name="$2" tree="profiles/$PROFILE/liquibase" release=4.31.1 contexts=()
  case "$version" in
    1.1.[01]|1.2.[01]) release=4.33.0; tree=back/backend/config/liquibase; contexts=(--contexts=dev) ;;
  esac
  local work="$OUT/$name"
  rm -rf "$work"
  mkdir -p "$work"
  git -C "$REPO_ROOT" archive "$STACK/$version" "$tree" | tar -x -C "$work" || return 1
  if [[ "$version" == 1.2.[2-6] ]]; then
    python3 "$REPO_ROOT/tools/bin/prepare_extracted_liquibase.py" --csv-width "$work/$tree" || return 1
  fi
  if [[ -n "${3:-}" ]]; then
    python3 "$REPO_ROOT/tools/bin/prepare_extracted_liquibase.py" --oracle-booleans "$work/$tree" >/dev/null || return 1
    local step="$work/$tree/changelog/22_add_map_image_task_type.yaml"
    if [[ -f "$step" ]]; then
      sed -i.bak -E "s/TRUE, TRUE, ('[A-Za-z]+')\$/1, 1, \\1 FROM DUAL/" "$step" && rm -f "$step.bak"
      grep -q "FROM DUAL" "$step" || return 1
    fi
  fi
  create "$name"
  liquibase "$name" "$release" "$work/$tree" master.xml ${contexts[@]+"${contexts[@]}"} >"$OUT/$name-install.log" 2>&1
}

# run_sql <name> <statement;...>
run_sql() {
  if [[ "$KIND" == postgres ]]; then
    "${DB[@]}" exec "$NAME" psql -U sitmun3 -d "$1" -q -v ON_ERROR_STOP=1 -c "$2"
  else
    printf 'WHENEVER SQLERROR EXIT FAILURE\n%s\nCOMMIT;\nEXIT\n' "$2" \
      | "${DB[@]}" exec -i "$NAME" sqlplus -s "$1/sitmun3@//localhost:1521/${SERVICE}"
  fi
}

# upgrade_check <name> [language]: the report of the operator's check script.
upgrade_check() {
  if [[ "$KIND" == postgres ]]; then
    "${DB[@]}" exec -i "$NAME" psql -U sitmun3 -d "$1" -q ${2:+-v language="$2"} \
      <"$REPO_ROOT/docs/upgrade/sql/upgrade-check.postgresql.sql" 2>&1
  else
    "${DB[@]}" exec -i "$NAME" sh -c 'cat > /tmp/upgrade-check.sql' <"$REPO_ROOT/docs/upgrade/sql/upgrade-check.oracle.sql"
    "${DB[@]}" exec "$NAME" sqlplus -s "$1/sitmun3@//localhost:1521/${SERVICE}" @/tmp/upgrade-check.sql ${2:+"$2"} 2>&1
  fi
}

# expect_check <label> <report> <text>...: every text is in the report.
expect_check() {
  local label="$1" report="$2" text
  shift 2
  for text in "$@"; do
    if ! grep -qF -- "$text" <<<"$report"; then
      fail "$label: the check does not say '$text'"
      printf '%s\n' "$report" | sed 's/^/      /'
      return
    fi
  done
  ok "$label: the check says '$*'"
}

log_foreign_keys() {
  if [[ "$KIND" == postgres ]]; then
    query "$1" "SELECT COUNT(*) FROM pg_constraint WHERE conrelid = 'stm_log'::regclass AND contype = 'f'"
  else
    query "$1" "SELECT COUNT(*) FROM user_constraints WHERE table_name = 'STM_LOG' AND constraint_type = 'R'"
  fi
}

upgrade() {
  liquibase "$1" 4.29 "$SHIPPED" db.changelog-master.yaml -D="upgrade.defaultLanguage=${3:-en}" >"$OUT/$1-upgrade-$2.log" 2>&1
}

for spec in "$@"; do
  version="${spec#refused:}"
  version="${version#patched:}"
  version="${version#problems:}"
  patched=""
  [[ "$spec" == patched:* ]] && patched=1
  name="r$(printf '%s' "$version" | tr -c '0-9' '_')"
  # Its own database, so a version can be listed both ways.
  [[ "$spec" == problems:* ]] && name="${name}p"
  echo "── $ENGINE: $spec ──"
  if ! install "$version" "$name" "$patched"; then
    fail "$version did not install; see $OUT/$name-install.log"
    continue
  fi
  case "$version" in
    1.2.[2-7]) installed="1.2.2 to 1.2.7" ;;
    1.1.*|1.2.[01]) installed="1.1.1 to 1.2.1" ;;
    *) installed="$version" ;;
  esac
  language=en
  # The demo data of 1.1.1 to 1.2.1 has its own default language.
  [[ "$installed" == "1.1.1 to 1.2.1" ]] && language=$(query "$name" "SELECT cnf_value FROM stm_conf WHERE cnf_name = 'language.default'")
  if [[ "$spec" == problems:* ]]; then
    no=false
    [[ "$KIND" == oracle ]] && no=0
    run_sql "$name" "INSERT INTO stm_geoinfo (geo_id, geo_name, geo_layers, geo_queryabl, geo_queryact, geo_styuseall, geo_blocked) VALUES (999001, 'a', 'l', $no, $no, $no, $no);
INSERT INTO stm_geoinfo (geo_id, geo_name, geo_layers, geo_queryabl, geo_queryact, geo_styuseall, geo_blocked) VALUES (999002, 'b', 'l', $no, $no, $no, $no);
INSERT INTO stm_sty_gi (sgi_id, sgi_name, sgi_default, sgi_giid) VALUES (999001, 's', $no, 999001);
UPDATE stm_geoinfo SET geo_styid = 999001 WHERE geo_id IN (999001, 999002);
DELETE FROM stm_conf WHERE cnf_name = 'language.default';" >"$OUT/$name-problems.log" 2>&1 \
      || { fail "$version: could not prepare the problems; see $OUT/$name-problems.log"; continue; }
    expect_check "$version with problems" "$(upgrade_check "$name" en)" "Installed version:  $installed" \
      "Default language:   PROBLEM" "layers 999001, 999002 share a style" "NOT READY. Fix the 2 PROBLEM"
    continue
  fi
  if [[ "$spec" == refused:* ]]; then
    expect_check "$version" "$(upgrade_check "$name" en)" "Installed version:  $installed" "RESULT: CANNOT UPGRADE"
  else
    expect_check "$version" "$(upgrade_check "$name" "$language")" "Installed version:  $installed" "RESULT: READY"
    expect_check "$version without a language" "$(upgrade_check "$name")" "the database says \"$language\"" "NOT READY. Fix the 1 PROBLEM"
  fi
  if [[ "$spec" != refused:* ]]; then
    foreign_keys=$(log_foreign_keys "$name")
    # 1.2.9 has the keys, so its log cannot hold such a row.
    [[ "$foreign_keys" == 0 ]] && run_sql "$name" "INSERT INTO stm_log (log_id, log_userid) VALUES (999001, 999999);" >/dev/null 2>&1
  fi
  if [[ "$spec" != refused:* && "$installed" != "1.1.1 to 1.2.1" ]]; then
    run_sql "$name" "INSERT INTO stm_tree (tre_id, tre_name) VALUES (999001, 'upgrade test');
INSERT INTO stm_tree_nod (tno_id, tno_name, tno_treeid, tno_taskid) VALUES (999001, 'task node', 999001, 1);" >"$OUT/$name-task-node.log" 2>&1 \
      || fail "$version: could not add a task tree node; see $OUT/$name-task-node.log"
  fi
  task_nodes=$(query "$name" "SELECT COUNT(*) FROM stm_tree_nod WHERE tno_taskid IS NOT NULL")
  before=$(query "$name" "SELECT COUNT(*) FROM databasechangelog")
  upgrade "$name" 1 "$language"
  status=$?
  after=$(query "$name" "SELECT COUNT(*) FROM databasechangelog")
  if [[ "$spec" == refused:* ]]; then
    if [[ "$status" != 0 && "$before" == "$after" ]] && grep -q "upgrade to 1.2.8 first" "$OUT/$name-upgrade-1.log"; then
      ok "$version refused with 'upgrade to 1.2.8 first'; changelog stayed at $after rows"
    else
      fail "$version refusal: exit $status, changelog rows $before -> $after"
    fi
    continue
  fi
  if [[ "$status" != 0 ]]; then
    fail "$version upgrade stopped: $(grep -m1 -E 'Primary Reason|ORA-[0-9]+' "$OUT/$name-upgrade-1.log" | cut -c1-200)"
    continue
  fi
  ok "$version upgraded; changelog rows $before -> $after"
  check=$(query "$name" "SELECT COUNT(*) FROM databasechangelog WHERE id LIKE 'upgrade-1.2.9-to-1.3.0-%' AND exectype = 'EXECUTED'")
  if [[ "$check" -gt 0 ]]; then
    ok "$version ran $check 1.2.9 to 1.3.0 steps"
  else
    fail "$version ran no 1.2.9 to 1.3.0 step"
  fi
  kept=$(query "$name" "SELECT COUNT(*) FROM stm_log WHERE log_id = 999001 AND log_userid = 999999")
  if [[ "$(log_foreign_keys "$name")" == 0 && ( "$foreign_keys" != 0 || "$kept" == 1 ) ]]; then
    ok "$version: STM_LOG has no foreign key${kept:+, and $kept row still points at a deleted user}"
  else
    fail "$version: STM_LOG foreign keys=$(log_foreign_keys "$name") rows kept=$kept"
  fi
  kept_nodes=$(query "$name" "SELECT COUNT(*) FROM stm_tree_nod WHERE tno_taskid IS NOT NULL")
  width=10
  [[ "$KIND" == oracle ]] && width=$(query "$name" "SELECT data_precision FROM user_tab_columns WHERE table_name = 'STM_TREE_NOD' AND column_name = 'TNO_TASKID'")
  if [[ "$task_nodes" -gt 0 && "$kept_nodes" == "$task_nodes" && "$width" == 10 ]]; then
    ok "$version: its $kept_nodes tree nodes still point at their task"
  else
    fail "$version: tree nodes with a task $task_nodes -> $kept_nodes, TNO_TASKID precision $width"
  fi
  expect_check "$version after the upgrade" "$(upgrade_check "$name" "$language")" "Installed version:  1.3.0 or later" "RESULT: READY"
  upgrade "$name" 2 "$language"
  status=$?
  second=$(query "$name" "SELECT COUNT(*) FROM databasechangelog")
  if [[ "$status" == 0 && "$second" == "$after" ]]; then
    ok "$version second run added no changelog row ($second)"
  else
    fail "$version second run: exit $status, changelog rows $after -> $second"
  fi
done

echo ""
printf " Results: %d passed, %d failed\n" "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]]
