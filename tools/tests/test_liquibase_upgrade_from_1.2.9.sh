#!/usr/bin/env bash
# Upgrade a tagged source database to the shipped 1.3.0 master.
# Usage: bash tools/tests/test_liquibase_upgrade_from_1.2.9.sh postgres-16 [1.2.9]
#        bash tools/tests/test_liquibase_upgrade_from_1.2.9.sh oracle-11 1.2.9 stopped-22c
#        bash tools/tests/test_liquibase_upgrade_from_1.2.9.sh oracle-11 1.2.9 from-1.2.3
# SITMUN_SOURCE_LIQUIBASE=4.29 seeds with that Liquibase instead of the one the release shipped.
set -uo pipefail

ENGINE="${1:?usage: postgres-16|postgres-12|oracle-23|oracle-21|oracle-11 [source-tag]}"
SOURCE="${2:-1.2.9}"
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TAG_129="legacy/sitmun-application-stack/sitmun-application-stack/${SOURCE}"
TAG_127="legacy/sitmun-application-stack/sitmun-application-stack/1.2.7"
TAG_123="legacy/sitmun-application-stack/sitmun-application-stack/1.2.3"
PRESTEP_COUNT="$REPO_ROOT/docs/upgrade/sql/1.2.9-translation-ids.count.oracle.sql"
PRESTEP="$REPO_ROOT/docs/upgrade/sql/1.2.9-translation-ids.renumber.oracle.sql"
MASTER="$REPO_ROOT/profiles/postgres/liquibase/master.xml"
PROFILE=postgres
DB_USER=sitmun3
DB_PASS=sitmun3
BACKEND_PORT="${SITMUN_BACKEND_PORT:-9011}"
PASS=0
FAIL=0

ok() { echo "  ✓ $*"; PASS=$((PASS + 1)); }
fail() { echo "  ✗ $*"; FAIL=$((FAIL + 1)); }

case "$ENGINE" in
  postgres-16) IMAGE=postgres:16-alpine; PORT=54360; KIND=postgres; LIQUIBASE_PROFILE=postgres; SPRING_PROFILE=postgres; MASTER="$REPO_ROOT/profiles/postgres/liquibase/master.xml" ;;
  postgres-12) IMAGE=postgres:12-alpine; PORT=54361; KIND=postgres; LIQUIBASE_PROFILE=postgres; SPRING_PROFILE=postgres; MASTER="$REPO_ROOT/profiles/postgres/liquibase/master.xml" ;;
  oracle-23) IMAGE=gvenzl/oracle-free:23-slim; PORT=15230; KIND=oracle; LIQUIBASE_PROFILE=oracle; SPRING_PROFILE=oracle; MASTER="$REPO_ROOT/profiles/oracle/liquibase/master.xml" ;;
  oracle-21) IMAGE=gvenzl/oracle-xe:21-slim; PORT=15231; KIND=oracle; LIQUIBASE_PROFILE=oracle; SPRING_PROFILE=oracle; MASTER="$REPO_ROOT/profiles/oracle/liquibase/master.xml" ;;
  oracle-11) IMAGE=gvenzl/oracle-xe:11; PORT=15232; KIND=oracle11; LIQUIBASE_PROFILE=oracle; SPRING_PROFILE=oracle-11; MASTER="$REPO_ROOT/profiles/oracle/liquibase/master.xml" ;;
  *) echo "unknown engine $ENGINE" >&2; exit 2 ;;
esac

if [[ "$KIND" == "oracle11" || "$ENGINE" == "oracle-21" ]] && [[ "$(uname -s)" == "Darwin" ]]; then
  DOCKER=(colima ssh --profile oracle-xe -- sudo docker)
else
  DOCKER=(docker)
fi

CONTAINER="sitmun-upgrade-129-${ENGINE}"
NETWORK="sitmun_up_129_${ENGINE//-/}"
KEEP_DB="${SITMUN_UPGRADE_KEEP_DB:-}"
TMP="$REPO_ROOT/build/upgrade-1.2.9-$ENGINE"
BACKEND_LOG="$REPO_ROOT/build/upgrade-1.2.9-$ENGINE-backend.log"
BACKEND_PID=""
# Host-wide: runs from any worktree share container names, host ports, and
# backend port 9011, so an overlap replaces the other run's database.
LOCK="${SITMUN_UPGRADE_LOCK:-/tmp/sitmun-upgrade-harness.lock}"

# The Liquibase CLI runs in this machine's Docker. When the database is in Colima,
# an emulated JVM there is several times slower, so the CLI reaches it through the
# published port instead of the container network.
if [[ "${DOCKER[0]}" == "colima" ]]; then
  LIQUIBASE=(docker run --rm --add-host=host.docker.internal:host-gateway)
  DB_ADDRESS="host.docker.internal:${PORT}"
else
  LIQUIBASE=(docker run --rm --network "$NETWORK")
  DB_ADDRESS="${CONTAINER}:$([[ "$KIND" == "postgres" ]] && echo 5432 || echo 1521)"
fi

container_rm() { "${DOCKER[@]}" rm -f "$CONTAINER" >/dev/null 2>&1 || true; }
network_rm() { "${DOCKER[@]}" network rm "$NETWORK" >/dev/null 2>&1 || true; }
stop_backend() {
  if [[ -n "$BACKEND_PID" ]]; then
    kill "$BACKEND_PID" 2>/dev/null || true
    wait "$BACKEND_PID" 2>/dev/null || true
    BACKEND_PID=""
  fi
}
cleanup() {
  stop_backend
  rm -rf "$LOCK"
  if [[ -n "$KEEP_DB" && "$FAIL" == "0" ]]; then
    echo "Keeping $CONTAINER on port $PORT"
    return
  fi
  container_rm
  network_rm
}

if ! mkdir "$LOCK" 2>/dev/null; then
  holder=$(cat "$LOCK/pid" 2>/dev/null || true)
  if [[ -n "$holder" ]] && kill -0 "$holder" 2>/dev/null; then
    echo "another upgrade harness (pid $holder) holds $LOCK; run suites one at a time" >&2
    exit 2
  fi
  rm -rf "$LOCK"
  mkdir "$LOCK" || { echo "cannot take $LOCK" >&2; exit 2; }
fi
echo "$$" >"$LOCK/pid"
trap cleanup EXIT

sql_count() {
  if [[ "$KIND" == "postgres" ]]; then
    "${DOCKER[@]}" exec "$CONTAINER" psql -U "$DB_USER" -d sitmun3 -tAc "$1" | tr -d '[:space:]'
  else
    local service=sitmun3
    [[ "$KIND" == "oracle11" ]] && service=XE
    printf 'SET HEADING OFF FEEDBACK OFF PAGESIZE 0\n%s;\nEXIT\n' "$1" \
      | "${DOCKER[@]}" exec -i "$CONTAINER" sqlplus -s "${DB_USER}/${DB_PASS}@//localhost:1521/${service}" \
      | tr -d '[:space:]'
  fi
}

# The Liquibase each backend release ran at startup, from its version catalog:
# sitmun-backend-core 1.2.0 and 1.2.1 pin 4.33.0; 1.2.2 onward take Spring Boot
# 3.5.4's 4.31.1. From 4.31.0 the profile master's logicalFilePath, master.xml,
# is recorded as the FILENAME of every included changeset.
shipped_liquibase() {
  if [[ -n "${SITMUN_SOURCE_LIQUIBASE:-}" ]]; then
    echo "$SITMUN_SOURCE_LIQUIBASE"
    return
  fi
  case "${1##*/}" in
    1.2.0|1.2.1) echo 4.33.0 ;;
    1.2.[2-9]) echo 4.31.1 ;;
    *) echo "no shipped Liquibase known for $1" >&2; return 1 ;;
  esac
}

# A third argument, legacy, prepares a release before 1.2.7 as the tag to HEAD
# harness does: its CSVs quoted and, below Oracle 23, its boolean literals rewritten.
apply_tag() {
  local tag="$1" dest="$2"
  local version
  version=$(shipped_liquibase "$tag") || exit 2
  rm -rf "$dest"
  mkdir -p "$dest"
  git -C "$REPO_ROOT" archive "$tag" "profiles/$LIQUIBASE_PROFILE/liquibase" | tar -x -C "$dest"
  local changelog="$dest/profiles/$LIQUIBASE_PROFILE/liquibase"
  if [[ "${3:-}" == "legacy" ]]; then
    python3 "$REPO_ROOT/tools/bin/prepare_extracted_liquibase.py" --csv-width "$changelog"
    if [[ "$ENGINE" != "oracle-23" ]]; then
      python3 "$REPO_ROOT/tools/bin/prepare_extracted_liquibase.py" --oracle-booleans "$changelog" >/dev/null
    fi
  fi
  local url
  if [[ "$KIND" == "postgres" ]]; then
    url="jdbc:postgresql://${DB_ADDRESS}/sitmun3"
  elif [[ "$KIND" == "oracle11" ]]; then
    url="jdbc:oracle:thin:@//${DB_ADDRESS}/XE"
  else
    url="jdbc:oracle:thin:@//${DB_ADDRESS}/sitmun3"
  fi
  echo "── Liquibase $version: $tag ──"
  local lb=( "${LIQUIBASE[@]}" )
  if [[ "$KIND" == "oracle11" ]]; then
    lb+=(-e "JAVA_TOOL_OPTIONS=-Doracle.jdbc.timezoneAsRegion=false")
  fi
  "${lb[@]}" \
    -v "$changelog:/usr/src/config/liquibase:ro" \
    "liquibase/liquibase:$version" \
    --search-path=/usr/src/config/liquibase \
    --url="$url" --username="$DB_USER" --password="$DB_PASS" \
    --changeLogFile=master.xml \
    update
}

start_db() {
  container_rm
  network_rm
  "${DOCKER[@]}" network create "$NETWORK" >/dev/null
  if [[ "$KIND" == "postgres" ]]; then
    "${DOCKER[@]}" run -d --name "$CONTAINER" --network "$NETWORK" -p "${PORT}:5432" \
      -e POSTGRES_DB=sitmun3 -e POSTGRES_USER="$DB_USER" -e POSTGRES_PASSWORD="$DB_PASS" \
      "$IMAGE" >/dev/null
    # The image accepts connections once while it initializes, then restarts.
    # The second "ready" line is the server the test can write to.
    for _ in $(seq 1 60); do
      ready=$("${DOCKER[@]}" logs "$CONTAINER" 2>&1 | grep -c "database system is ready to accept connections" || true)
      if [[ "$ready" -ge 2 ]] && "${DOCKER[@]}" exec "$CONTAINER" psql -U "$DB_USER" -d sitmun3 -c 'SELECT 1' >/dev/null 2>&1; then
        return 0
      fi
      sleep 1
    done
  else
    "${DOCKER[@]}" pull "$IMAGE" >/dev/null
    local env=(-e ORACLE_PASSWORD=password -e APP_USER="$DB_USER" -e APP_USER_PASSWORD="$DB_PASS")
    if [[ "$KIND" != "oracle11" ]]; then
      env+=(-e ORACLE_DATABASE=sitmun3)
    fi
    "${DOCKER[@]}" run -d --name "$CONTAINER" --network "$NETWORK" -p "${PORT}:1521" \
      "${env[@]}" "$IMAGE" >/dev/null
    for _ in $(seq 1 180); do
      if "${DOCKER[@]}" logs "$CONTAINER" 2>&1 | grep -q "DATABASE IS READY TO USE"; then
        return 0
      fi
      sleep 10
    done
  fi
  echo "$ENGINE did not become ready" >&2
  return 1
}

boot_backend() {
  stop_backend
  local lang="${1-en}"
  local url
  if [[ "$KIND" == "postgres" ]]; then
    url="jdbc:postgresql://127.0.0.1:${PORT}/sitmun3"
  elif [[ "$KIND" == "oracle11" ]]; then
    url="jdbc:oracle:thin:@//127.0.0.1:${PORT}/XE"
  else
    url="jdbc:oracle:thin:@//127.0.0.1:${PORT}/sitmun3"
  fi
  : >"$BACKEND_LOG"
  SITMUN_USER_SECRET='ci-db-boot-user-secret-at-least-32-chars' \
  SITMUN_PROXY_MIDDLEWARE_SECRET='ci-db-boot-middleware-secret-32-chars' \
  SPRING_PROFILES_ACTIVE="$SPRING_PROFILE" \
  SPRING_CONFIG_ADDITIONAL_LOCATION="file:${REPO_ROOT}/profiles/${LIQUIBASE_PROFILE}/" \
  SPRING_DATASOURCE_URL="$url" \
  SPRING_DATASOURCE_USERNAME="$DB_USER" \
  SPRING_DATASOURCE_PASSWORD="$DB_PASS" \
  SPRING_LIQUIBASE_CHANGE_LOG="file:${MASTER}" \
  SITMUN_UPGRADE_DEFAULT_LANGUAGE="$lang" \
  SERVER_PORT="$BACKEND_PORT" \
    java -Duser.timezone=Etc/UTC -jar "$JAR" >"$BACKEND_LOG" 2>&1 &
  BACKEND_PID=$!
}

wait_health() {
  local i
  for i in $(seq 1 90); do
    if curl -fsS -m 5 "http://localhost:${BACKEND_PORT}/api/dashboard/health" >/dev/null 2>&1; then
      return 0
    fi
    if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
      return 1
    fi
    sleep 5
  done
  return 1
}

run_sql_file() {
  local file="$1"
  if [[ "$KIND" == "postgres" ]]; then
    "${DOCKER[@]}" exec -i "$CONTAINER" psql -U "$DB_USER" -d sitmun3 -v ON_ERROR_STOP=1 <"$file"
  else
    local service=sitmun3
    [[ "$KIND" == "oracle11" ]] && service=XE
    "${DOCKER[@]}" exec -i "$CONTAINER" bash -c "sqlplus -s ${DB_USER}/${DB_PASS}@//localhost:1521/${service}" <"$file"
  fi
}

inject_duplicate_literal() {
  local enabled=true
  local sql="$TMP/duplicate-literal.sql"
  [[ "$KIND" != "postgres" ]] && enabled=1
  mkdir -p "$TMP"
  cat >"$sql" <<EOF
INSERT INTO stm_language (lan_id, lan_name, lan_shortname, lan_order, lan_enabled)
SELECT next_id, 'Duplicate probe', 'xx', 99, ${enabled}
FROM (SELECT COALESCE(MAX(lan_id), 0) + 1 AS next_id FROM stm_language) ids;
INSERT INTO stm_literal_translation (ltr_id, ltr_literal, ltr_lanid)
SELECT next_id, 'No data',
       (SELECT MIN(ltr_lanid) FROM stm_literal_translation WHERE ltr_literal = 'No data')
FROM (SELECT COALESCE(MAX(ltr_id), 0) + 1 AS next_id FROM stm_literal_translation) ids;
INSERT INTO stm_literal_translation_value (ltv_id, ltv_ltrid, ltv_lanid, ltv_value)
SELECT next_id,
       (SELECT MAX(ltr_id) FROM stm_literal_translation WHERE ltr_literal = 'No data'),
       (SELECT lan_id FROM stm_language WHERE lan_shortname = 'ca'),
       'dropped duplicate'
FROM (SELECT COALESCE(MAX(ltv_id), 0) + 1 AS next_id FROM stm_literal_translation_value) ids;
INSERT INTO stm_literal_translation_value (ltv_id, ltv_ltrid, ltv_lanid, ltv_value)
SELECT next_id,
       (SELECT MAX(ltr_id) FROM stm_literal_translation WHERE ltr_literal = 'No data'),
       (SELECT lan_id FROM stm_language WHERE lan_shortname = 'xx'),
       'moved value'
FROM (SELECT COALESCE(MAX(ltv_id), 0) + 1 AS next_id FROM stm_literal_translation_value) ids;
EOF
  if [[ "$KIND" != "postgres" ]]; then
    printf 'COMMIT;\nEXIT\n' >>"$sql"
  fi
  run_sql_file "$sql"
}

assert_duplicate_literal_merged() {
  local rows moved dropped
  rows=$(sql_count "SELECT COUNT(*) FROM stm_literal_translation WHERE ltr_literal = 'No data'")
  moved=$(sql_count "SELECT COUNT(*) FROM stm_literal_translation_value v JOIN stm_literal_translation ltr ON ltr.ltr_id = v.ltv_ltrid JOIN stm_language lang ON lang.lan_id = v.ltv_lanid WHERE ltr.ltr_literal = 'No data' AND lang.lan_shortname = 'xx' AND v.ltv_value = 'moved value'")
  dropped=$(sql_count "SELECT COUNT(*) FROM stm_literal_translation_value WHERE ltv_value = 'dropped duplicate'")
  if [[ "$rows" == "1" && "$moved" == "1" && "$dropped" == "0" ]]; then
    ok "duplicate No data merged onto the lowest id"
  else
    fail "duplicate No data rows=$rows moved=$moved dropped=$dropped"
  fi
}

run_stopped_at_22c() {
  if [[ "$ENGINE" != "oracle-11" && "$ENGINE" != "oracle-21" ]]; then
    echo "stopped-22c runs on oracle-11 or oracle-21" >&2
    exit 2
  fi
  echo "── $ENGINE: unmodified 1.2.9 stops at changeset 22c ──"
  start_db
  local apply_output apply_rc
  apply_output=$(apply_tag "$TAG_129" "$TMP/129" 2>&1)
  apply_rc=$?
  printf '%s\n' "$apply_output"
  if [[ "$apply_rc" -eq 0 ]]; then
    fail "unmodified 1.2.9 installed"
  elif printf '%s\n' "$apply_output" | grep -q "22c_document_export_codelists"; then
    ok "unmodified 1.2.9 stopped at changeset 22c"
  else
    fail "unmodified 1.2.9 failed before changeset 22c"
  fi
  local present_22 absent_22c absent_23
  present_22=$(sql_count "SELECT COUNT(*) FROM databasechangelog WHERE id = '22_map_image_task_type'")
  absent_22c=$(sql_count "SELECT COUNT(*) FROM databasechangelog WHERE id = '22c_document_export_codelists'")
  absent_23=$(sql_count "SELECT COUNT(*) FROM databasechangelog WHERE id = '23_document_export_tasks'")
  if [[ "$present_22" == "1" && "$absent_22c" == "0" && "$absent_23" == "0" ]]; then
    ok "changelog has changeset 22 and not 22c or 23"
  else
    fail "changelog 22=$present_22 22c=$absent_22c 23=$absent_23"
  fi
  inject_duplicate_literal
  boot_backend
  if wait_health; then
    ok "stopped-at-22c upgrade health is UP"
  else
    fail "stopped-at-22c upgrade health did not come up"
    tail -60 "$BACKEND_LOG" || true
  fi
  assert_duplicate_literal_merged
  assert_hop_executed
  stop_backend
}

schema_filename() {
  if [[ "$KIND" == "postgres" ]]; then
    echo "changelog/01_schema.postgresql.sql"
  else
    echo "changelog/01_schema.oracle.sql"
  fi
}

legacy_ids() {
  local fixture=oracle-23
  [[ "$KIND" == "postgres" ]] && fixture=postgres-16
  tail -n +2 "$REPO_ROOT/sitmun-backend/src/test/resources/db/databasechangelog/1.2.9/${fixture}.csv" \
    | cut -d, -f1 | sed "s/.*/'&'/" | paste -sd, -
}

# Without SITMUN_SOURCE_LIQUIBASE the seed is the shipped Liquibase, which
# records master.xml for every 1.2.9 row.
assert_seed_filenames() {
  [[ -n "${SITMUN_SOURCE_LIQUIBASE:-}" ]] && return 0
  local total master_xml
  total=$(sql_count "SELECT COUNT(*) FROM databasechangelog WHERE id IN ($(legacy_ids))")
  master_xml=$(sql_count "SELECT COUNT(*) FROM databasechangelog WHERE filename = 'master.xml' AND id IN ($(legacy_ids))")
  if [[ "$total" -gt 0 && "$master_xml" == "$total" ]]; then
    ok "shipped Liquibase recorded master.xml for $total 1.2.9 rows"
  else
    fail "seed rows=$total master.xml=$master_xml"
  fi
}

assert_filenames_restored() {
  local restored others
  restored=$(sql_count "SELECT COUNT(*) FROM databasechangelog WHERE id = '1' AND author = 'sitmun' AND filename = '$(schema_filename)'")
  others=$(sql_count "SELECT COUNT(*) FROM databasechangelog WHERE id IN ($(legacy_ids)) AND filename NOT LIKE 'changelog/%'")
  if [[ "$restored" == "1" && "$others" == "0" ]]; then
    ok "1.2.9 rows name their own changelog file"
  else
    fail "restored schema row=$restored 1.2.9 rows without their file=$others"
  fi
}

# MARK_RAN here would mean the upgrade recorded a step it did not run.
assert_hop_executed() {
  local hop skipped
  hop=$(sql_count "SELECT COUNT(*) FROM databasechangelog WHERE id LIKE 'upgrade-1.2.9-to-1.3.0-%'")
  skipped=$(sql_count "SELECT COUNT(*) FROM databasechangelog WHERE id LIKE 'upgrade-1.2.9-to-1.3.0-%' AND exectype <> 'EXECUTED'")
  if [[ "$hop" -gt 0 && "$skipped" == "0" ]]; then
    ok "all $hop 1.2.9 to 1.3.0 steps EXECUTED"
  else
    fail "1.2.9 to 1.3.0 steps=$hop not EXECUTED=$skipped"
  fi
}

run_prestep() {
  { echo "SET HEADING OFF FEEDBACK OFF"; cat "$PRESTEP"; echo "EXIT"; } >"$TMP/prestep.sql"
  run_sql_file "$TMP/prestep.sql"
}

prestep_count() {
  { echo "SET HEADING OFF FEEDBACK OFF PAGESIZE 0"; cat "$PRESTEP_COUNT"; echo "EXIT"; } \
    | "${DOCKER[@]}" exec -i "$CONTAINER" sqlplus -s "${DB_USER}/${DB_PASS}@//localhost:1521/${SERVICE}" \
    | tr -d '[:space:]'
}

translation_snapshot() {
  sql_count "SELECT COUNT(*) || ':' || SUM(ORA_HASH(tra_id || '|' || tra_eleid || '|' || tra_column || '|' || tra_lanid || '|' || tra_name)) || ':' || (SELECT seq_count FROM stm_sequence WHERE seq_name = 'TRA_ID') FROM stm_translation"
}

# The boolean rewrite changes the 1.2.3 sitmun:1 checksum. Record the one an
# unmodified 1.2.3 records, which 1.2.9 accepts.
seed_123() {
  start_db
  apply_tag "$TAG_123" "$TMP/123" legacy || { fail "1.2.3 did not install"; return 1; }
  printf "UPDATE databasechangelog SET md5sum = '9:99cf8d3a597aeccf7d77f7a7e417469c' WHERE id = '1' AND author = 'sitmun';\nCOMMIT;\nEXIT\n" >"$TMP/md5.sql"
  run_sql_file "$TMP/md5.sql" >/dev/null
  local colliding
  colliding=$(prestep_count)
  if [[ "$colliding" == "159" ]]; then
    ok "1.2.3 seed has 159 colliding translation rows"
  else
    fail "1.2.3 seed colliding rows=$colliding"
  fi
}

# 1.2.9 changeset 5 has run once 22 is recorded. Below Oracle 23 the
# unmodified 1.2.9 then stops at 22c, which the 1.3.x upgrade finishes.
apply_129_past_changeset_5() {
  local label="$1" output
  output=$(apply_tag "$TAG_129" "$TMP/129" 2>&1)
  if printf '%s\n' "$output" | grep -q "ORA-00001"; then
    printf '%s\n' "$output" | grep -E "Running Changeset|ORA-" | tail -5
    fail "$label: 1.2.9 failed with ORA-00001"
  elif [[ "$(sql_count "SELECT COUNT(*) FROM databasechangelog WHERE id = '22_map_image_task_type'")" == "1" ]]; then
    ok "$label: 1.2.9 ran past changeset 5"
  else
    printf '%s\n' "$output" | grep -E "Running Changeset|ORA-|ERROR" | tail -8
    fail "$label: 1.2.9 stopped before changeset 22"
  fi
}

upgrade_to_head() {
  local label="$1"
  boot_backend
  if wait_health; then
    ok "$label: upgraded database health is UP"
  else
    fail "$label: upgraded database health did not come up"
    tail -60 "$BACKEND_LOG" || true
  fi
  stop_backend
  assert_hop_executed
  local seq top
  seq=$(sql_count "SELECT seq_count FROM stm_sequence WHERE seq_name = 'TRA_ID'")
  top=$(sql_count "SELECT MAX(tra_id) FROM stm_translation")
  if [[ -n "$seq" && -n "$top" && "$seq" -gt "$top" ]]; then
    ok "$label: TRA_ID counter $seq is past the highest id $top"
  else
    fail "$label: TRA_ID counter=$seq highest id=$top"
  fi
}

assert_prestep_changes_nothing() {
  local label="$1" before after output
  before=$(translation_snapshot)
  output=$(run_prestep 2>&1)
  after=$(translation_snapshot)
  if [[ "$before" == "$after" ]] && printf '%s\n' "$output" | grep -q "renumbered: 0"; then
    ok "$label: pre-step renumbered nothing and left STM_TRANSLATION as it was"
  else
    printf '%s\n' "$output"
    fail "$label: pre-step changed $before -> $after"
  fi
}

run_from_123() {
  if [[ "$KIND" == "postgres" ]]; then
    echo "from-1.2.3 runs on Oracle" >&2
    exit 2
  fi
  SERVICE=sitmun3
  [[ "$KIND" == "oracle11" ]] && SERVICE=XE
  if python3 "$REPO_ROOT/tools/bin/generate_translation_id_prestep.py" --check; then
    ok "pre-step SQL matches the 1.2.9 translation CSVs"
  else
    fail "pre-step SQL is out of date; run tools/bin/generate_translation_id_prestep.py"
  fi

  echo "── $ENGINE: 1.2.3 then 1.2.9 stops with ORA-00001 (#152) ──"
  seed_123 || return
  local output
  output=$(apply_tag "$TAG_129" "$TMP/129" 2>&1)
  if printf '%s\n' "$output" | grep -q "ORA-00001" \
    && printf '%s\n' "$output" | grep -q "Running Changeset: master.xml::5::sitmun"; then
    printf '%s\n' "$output" | grep -E "Running Changeset|ORA-00001" | tail -3
    ok "without the pre-step 1.2.9 changeset 5 fails with ORA-00001"
  else
    printf '%s\n' "$output" | grep -E "Running Changeset|ORA-|ERROR" | tail -8
    fail "without the pre-step 1.2.9 did not fail with ORA-00001 at changeset 5"
  fi

  echo "── $ENGINE: pre-step after that failure, then 1.2.9 again ──"
  output=$(run_prestep 2>&1)
  printf '%s\n' "$output" | grep "renumbered" || true
  if printf '%s\n' "$output" | grep -q "renumbered: 159" && [[ "$(prestep_count)" == "0" ]]; then
    ok "pre-step renumbered 159 rows and no collision is left"
  else
    printf '%s\n' "$output"
    fail "pre-step after the failure"
  fi
  apply_129_past_changeset_5 "retry"
  upgrade_to_head "retry"
  assert_prestep_changes_nothing "retry, second run"

  echo "── $ENGINE: pre-step before 1.2.9, the documented order ──"
  seed_123 || return
  output=$(run_prestep 2>&1)
  if printf '%s\n' "$output" | grep -q "renumbered: 159"; then
    ok "documented order: pre-step renumbered 159 rows"
  else
    printf '%s\n' "$output"
    fail "documented order: pre-step output"
  fi
  apply_129_past_changeset_5 "documented order"
  upgrade_to_head "documented order"
  assert_prestep_changes_nothing "documented order, second run"

  echo "── $ENGINE: pre-step on a 1.2.9 database ──"
  start_db
  apply_tag "$TAG_129" "$TMP/129" >/dev/null 2>&1
  if [[ "$(prestep_count)" == "0" ]]; then
    ok "1.2.9 database has no colliding rows"
  else
    fail "1.2.9 database colliding rows=$(prestep_count)"
  fi
  assert_prestep_changes_nothing "1.2.9 database"
}

echo "── Build backend jar ──"
(cd "$REPO_ROOT" && ./gradlew --no-daemon -q :sitmun-backend:bootJar) || { echo "bootJar failed" >&2; exit 1; }
JAR=$(ls -t "$REPO_ROOT"/sitmun-backend/build/libs/*.jar | grep -v -- '-plain\.jar$' | head -1)

if [[ "${3:-}" == "from-1.2.3" ]]; then
  run_from_123
  echo ""
  printf " Results: %d passed, %d failed\n" "$PASS" "$FAIL"
  [[ "$FAIL" -eq 0 ]]
  exit
fi

if [[ "${3:-}" == "stopped-22c" ]]; then
  run_stopped_at_22c
  echo ""
  printf " Results: %d passed, %d failed\n" "$PASS" "$FAIL"
  [[ "$FAIL" -eq 0 ]]
  exit
fi

echo "── $ENGINE: a database that is not 1.2.8 must be refused ──"
start_db
if [[ "$KIND" == "postgres" ]]; then
  "${DOCKER[@]}" exec "$CONTAINER" psql -U "$DB_USER" -d sitmun3 -v ON_ERROR_STOP=1 \
    -c "CREATE TABLE stm_app (app_id integer PRIMARY KEY);"
else
  service=sitmun3
  [[ "$KIND" == "oracle11" ]] && service=XE
  printf 'CREATE TABLE stm_app (app_id NUMBER PRIMARY KEY);\nEXIT\n' \
    | "${DOCKER[@]}" exec -i "$CONTAINER" sqlplus -s "${DB_USER}/${DB_PASS}@//localhost:1521/${service}"
fi
before=0
boot_backend
refused=0
for _ in $(seq 1 40); do
  if grep -q "upgrade to 1.2.8 first" "$BACKEND_LOG"; then
    refused=1
    break
  fi
  if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    break
  fi
  sleep 3
done
stop_backend
after=$(sql_count "SELECT COUNT(*) FROM databasechangelog" 2>/dev/null || echo 0)
if [[ "$refused" == "1" && "$after" == "$before" ]]; then
  ok "non-1.2.8 database refused and changelog stayed at $after rows"
else
  fail "non-1.2.8 refusal refused=$refused rows $before -> $after"
  tail -40 "$BACKEND_LOG" || true
fi

echo "── $ENGINE: 1.2.7 must be refused ──"
start_db
apply_tag "$TAG_127" "$TMP/127"
before=$(sql_count "SELECT COUNT(*) FROM databasechangelog")
boot_backend
refused=0
for _ in $(seq 1 40); do
  if grep -q "upgrade to 1.2.8 first" "$BACKEND_LOG"; then
    refused=1
    break
  fi
  if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    break
  fi
  sleep 3
done
stop_backend
after=$(sql_count "SELECT COUNT(*) FROM databasechangelog")
if [[ "$refused" == "1" && "$before" == "$after" ]]; then
  ok "1.2.7 refused and changelog stayed at $after rows"
else
  fail "1.2.7 refusal refused=$refused rows $before -> $after"
  tail -40 "$BACKEND_LOG" || true
fi

expect_language_refusal() {
  local lang="$1" label="$2"
  local before after refused
  before=$(sql_count "SELECT COUNT(*) FROM databasechangelog")
  boot_backend "$lang"
  refused=0
  for _ in $(seq 1 40); do
    if grep -q "SITMUN_UPGRADE_DEFAULT_LANGUAGE" "$BACKEND_LOG"; then
      refused=1
      break
    fi
    if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
      break
    fi
    sleep 3
  done
  stop_backend
  after=$(sql_count "SELECT COUNT(*) FROM databasechangelog")
  if [[ "$refused" == "1" && "$before" == "$after" ]]; then
    ok "$label"
  else
    fail "$label refused=$refused rows $before -> $after"
    tail -40 "$BACKEND_LOG" || true
  fi
}

echo "── $ENGINE: Catalan default keeps partner text and restores in Catalan ──"
start_db
apply_tag "$TAG_129" "$TMP/129-ca"
SQLFILE="$TMP/catalan.sql"
if [[ "$KIND" == "postgres" ]]; then
  cat >"$SQLFILE" <<'EOF'
UPDATE stm_conf SET cnf_value = 'ca' WHERE cnf_name = 'language.default';
UPDATE stm_codelist SET cod_description = 'Text del soci' WHERE cod_list = 'application.type' AND cod_value = 'E';
DELETE FROM stm_codelist WHERE cod_list = 'cartography.geometryType' AND cod_value = 'LINE';
EOF
else
  cat >"$SQLFILE" <<'EOF'
UPDATE stm_conf SET cnf_value = 'ca' WHERE cnf_name = 'language.default';
UPDATE stm_codelist SET cod_description = 'Text del soci' WHERE cod_list = 'application.type' AND cod_value = 'E';
DELETE FROM stm_codelist WHERE cod_list = 'cartography.geometryType' AND cod_value = 'LINE';
COMMIT;
EXIT
EOF
fi
run_sql_file "$SQLFILE"
boot_backend ca
if wait_health; then
  ok "Catalan upgrade health is UP"
else
  fail "Catalan upgrade health did not come up"
  tail -60 "$BACKEND_LOG" || true
fi
stop_backend
system_flag="cod_system"
[[ "$KIND" != "postgres" ]] && system_flag="cod_system = 1"
partner=$(sql_count "SELECT COUNT(*) FROM stm_codelist WHERE cod_list = 'application.type' AND cod_value = 'E' AND cod_description = 'Text del soci' AND $system_flag")
restored_line=$(sql_count "SELECT COUNT(*) FROM stm_codelist WHERE cod_list = 'cartography.geometryType' AND cod_value = 'LINE' AND cod_description = 'Línia' AND $system_flag")
english_line=$(sql_count "SELECT COUNT(*) FROM stm_translation t JOIN stm_codelist c ON c.cod_id = t.tra_eleid JOIN stm_language lang ON lang.lan_id = t.tra_lanid WHERE c.cod_list = 'cartography.geometryType' AND c.cod_value = 'LINE' AND t.tra_column = 'CodeListValue.description' AND lang.lan_shortname = 'en' AND t.tra_name = 'Line'")
catalan_line=$(sql_count "SELECT COUNT(*) FROM stm_translation t JOIN stm_codelist c ON c.cod_id = t.tra_eleid JOIN stm_language lang ON lang.lan_id = t.tra_lanid WHERE c.cod_list = 'cartography.geometryType' AND c.cod_value = 'LINE' AND t.tra_column = 'CodeListValue.description' AND lang.lan_shortname = 'ca'")
if [[ "$partner" == "1" && "$restored_line" == "1" && "$english_line" == "1" && "$catalan_line" == "0" ]]; then
  ok "Catalan default kept partner text and restored LINE in Catalan"
else
  fail "Catalan default partner=$partner line=$restored_line en=$english_line ca=$catalan_line"
fi

echo "── $ENGINE: 1.2.9 upgrades ──"
start_db
apply_tag "$TAG_129" "$TMP/129"
assert_seed_filenames
echo "── $ENGINE: default language must be confirmed ──"
expect_language_refusal "" "missing SITMUN_UPGRADE_DEFAULT_LANGUAGE refused"
expect_language_refusal "ca" "SITMUN_UPGRADE_DEFAULT_LANGUAGE ca refused while STM_CONF is en"
SQLFILE="$TMP/mutate.sql"
if [[ "$KIND" == "postgres" ]]; then
  cat >"$SQLFILE" <<EOF
DELETE FROM stm_codelist WHERE cod_list = 'application.type' AND cod_value = 'I';
UPDATE stm_literal_translation_value SET ltv_value = 'Text del soci' WHERE ltv_ltrid = (SELECT ltr_id FROM stm_literal_translation WHERE ltr_literal = 'No data') AND ltv_lanid = (SELECT lan_id FROM stm_language WHERE lan_shortname = 'ca');
INSERT INTO databasechangelog (id, author, filename, dateexecuted, orderexecuted, exectype, md5sum, description, liquibase, deployment_id)
SELECT 'partner-extra', 'partner', 'changelog/partner.xml', dateexecuted, 10000, 'EXECUTED', '9:partner', 'sql', liquibase, deployment_id
FROM databasechangelog WHERE orderexecuted = 1;
EOF
else
  cat >"$SQLFILE" <<EOF
DELETE FROM stm_codelist WHERE cod_list = 'application.type' AND cod_value = 'I';
UPDATE stm_literal_translation_value SET ltv_value = 'Text del soci' WHERE ltv_ltrid = (SELECT ltr_id FROM stm_literal_translation WHERE ltr_literal = 'No data') AND ltv_lanid = (SELECT lan_id FROM stm_language WHERE lan_shortname = 'ca');
INSERT INTO databasechangelog (id, author, filename, dateexecuted, orderexecuted, exectype, md5sum, description, liquibase, deployment_id)
SELECT 'partner-extra', 'partner', 'changelog/partner.xml', dateexecuted, 10000, 'EXECUTED', '9:partner', 'sql', liquibase, deployment_id
FROM databasechangelog WHERE orderexecuted = 1;
COMMIT;
EXIT
EOF
fi
run_sql_file "$SQLFILE"
inject_duplicate_literal
old_md5=$(sql_count "SELECT md5sum FROM databasechangelog WHERE id = '1' AND author = 'sitmun'")
boot_backend
if wait_health; then
  ok "upgraded database health is UP"
else
  fail "upgraded database health did not come up"
  tail -60 "$BACKEND_LOG" || true
fi
stop_backend
assert_filenames_restored
assert_hop_executed
if [[ "$KIND" == "postgres" ]]; then
  restored=$(sql_count "SELECT COUNT(*) FROM stm_codelist WHERE cod_list = 'application.type' AND cod_value = 'I' AND cod_system")
else
  restored=$(sql_count "SELECT COUNT(*) FROM stm_codelist WHERE cod_list = 'application.type' AND cod_value = 'I' AND cod_system = 1")
fi
if [[ "$restored" == "1" ]]; then
  ok "deleted application.type/I was restored as a system value"
else
  fail "application.type/I was not restored (count=$restored)"
fi
pt_count=$(sql_count "SELECT COUNT(*) FROM stm_language WHERE lan_shortname = 'pt-PT'")
if [[ "$pt_count" == "1" ]]; then
  ok "upgrade inserted Portuguese once"
else
  fail "Portuguese lan_shortname count=$pt_count"
fi
pt_names=$(sql_count "SELECT COUNT(*) FROM stm_translation t JOIN stm_language ele ON ele.lan_id = t.tra_eleid JOIN stm_language lang ON lang.lan_id = t.tra_lanid WHERE t.tra_column = 'Language.name' AND (ele.lan_shortname = 'pt-PT' OR lang.lan_shortname = 'pt-PT')")
if [[ "$pt_names" -ge 10 ]]; then
  ok "Portuguese Language.name rows present ($pt_names)"
else
  fail "Portuguese Language.name rows=$pt_names"
fi
dangling=$(sql_count "SELECT COUNT(*) FROM stm_translation t WHERE t.tra_column = 'CodeListValue.description' AND NOT EXISTS (SELECT 1 FROM stm_codelist c WHERE c.cod_id = t.tra_eleid)")
if [[ "$dangling" == "0" ]]; then
  ok "code-list translation ids point at code-list rows"
else
  fail "dangling code-list translations: $dangling"
fi
partner_literal=$(sql_count "SELECT COUNT(*) FROM stm_literal_translation_value v JOIN stm_literal_translation ltr ON ltr.ltr_id = v.ltv_ltrid JOIN stm_language lang ON lang.lan_id = v.ltv_lanid WHERE ltr.ltr_literal = 'No data' AND lang.lan_shortname = 'ca' AND v.ltv_value = 'Text del soci'")
if [[ "$partner_literal" == "1" ]]; then
  ok "partner Catalan No data text unchanged"
else
  fail "partner Catalan No data text count=$partner_literal"
fi
assert_duplicate_literal_merged
aranes_ok=0
while IFS='|' read -r literal expected; do
  count=$(sql_count "SELECT COUNT(*) FROM stm_literal_translation_value v JOIN stm_literal_translation ltr ON ltr.ltr_id = v.ltv_ltrid JOIN stm_language lang ON lang.lan_id = v.ltv_lanid WHERE ltr.ltr_literal = '${literal}' AND lang.lan_shortname = 'oc-aranes' AND v.ltv_value = '${expected}'")
  if [[ "$count" == "1" ]]; then
    aranes_ok=$((aranes_ok + 1))
  else
    fail "oc-aranes '${literal}' count=${count}"
  fi
done <<'EOF'
No data|Cap de donades
Error executing task|Error en executar era tasca
Query|Consulta
Invalid child task id|Identificador de tasca hilha non valid
task not executed|Cau executar era tasca
Binary content cannot be embedded: server authentication required|Contengut binari non incrustable: cau autenticacion deth servidor
[binary content]|[contengut binari]
EOF
if [[ "$aranes_ok" == "7" ]]; then
  ok "seven oc-aranes template sentences inserted"
fi
rows_after=$(sql_count "SELECT COUNT(*) FROM databasechangelog")
new_md5=$(sql_count "SELECT md5sum FROM databasechangelog WHERE id = '1' AND author = 'sitmun'")
if [[ "$old_md5" == "$new_md5" && -n "$old_md5" ]]; then
  ok "1.2.9 schema checksum unchanged ($old_md5)"
else
  fail "1.2.9 schema checksum changed from '$old_md5' to '$new_md5'"
fi

echo "── $ENGINE: second start changes nothing ──"
boot_backend
if wait_health; then
  ok "second start health is UP"
else
  fail "second start health did not come up"
fi
stop_backend
rows_second=$(sql_count "SELECT COUNT(*) FROM databasechangelog")
md5_second=$(sql_count "SELECT md5sum FROM databasechangelog WHERE id = '1'")
if [[ "$rows_after" == "$rows_second" && "$new_md5" == "$md5_second" ]]; then
  ok "second start added no changelog rows ($rows_second)"
else
  fail "second start changed changelog $rows_after/$new_md5 -> $rows_second/$md5_second"
fi

echo "── $ENGINE: partner Portuguese row kept ──"
start_db
apply_tag "$TAG_129" "$TMP/129-pt"
SQLFILE="$TMP/partner-pt.sql"
if [[ "$KIND" == "postgres" ]]; then
  cat >"$SQLFILE" <<'EOF'
INSERT INTO stm_language (lan_id, lan_shortname, lan_name, lan_order, lan_enabled)
VALUES (99, 'pt-PT', 'Partner PT', 9, false);
EOF
else
  cat >"$SQLFILE" <<'EOF'
INSERT INTO stm_language (lan_id, lan_shortname, lan_name, lan_order, lan_enabled)
VALUES (99, 'pt-PT', 'Partner PT', 9, 0);
COMMIT;
EXIT
EOF
fi
run_sql_file "$SQLFILE"
boot_backend
if wait_health; then
  ok "partner Portuguese upgrade health is UP"
else
  fail "partner Portuguese upgrade health did not come up"
  tail -60 "$BACKEND_LOG" || true
fi
stop_backend
pt_kept=$(sql_count "SELECT COUNT(*) FROM stm_language WHERE lan_shortname = 'pt-PT' AND lan_id = 99 AND lan_name = 'Partner PT' AND lan_order = 9")
pt_dup=$(sql_count "SELECT COUNT(*) FROM stm_language WHERE lan_shortname = 'pt-PT'")
if [[ "$pt_kept" == "1" && "$pt_dup" == "1" ]]; then
  ok "partner Portuguese id, name, and order kept"
else
  fail "partner Portuguese kept=$pt_kept count=$pt_dup"
fi

echo "── $ENGINE: liquibase validate ──"
if [[ "$KIND" == "postgres" ]]; then
  VALIDATE_URL="jdbc:postgresql://${CONTAINER}:5432/sitmun3"
elif [[ "$KIND" == "oracle11" ]]; then
  VALIDATE_URL="jdbc:oracle:thin:@//${DB_ADDRESS}/XE"
else
  VALIDATE_URL="jdbc:oracle:thin:@//${DB_ADDRESS}/sitmun3"
fi
validate_cmd=( "${LIQUIBASE[@]}" )
if [[ "$KIND" == "oracle11" ]]; then
  validate_cmd+=(-e "JAVA_TOOL_OPTIONS=-Doracle.jdbc.timezoneAsRegion=false")
fi
if "${validate_cmd[@]}" \
  -v "$REPO_ROOT/sitmun-backend/src/main/resources/db/changelog:/liquibase/changelog:ro" \
  liquibase/liquibase:4.29 \
  --search-path=/liquibase/changelog \
  --url="$VALIDATE_URL" --username="$DB_USER" --password="$DB_PASS" \
  --changeLogFile=db.changelog-master.yaml \
  validate \
  -D="upgrade.defaultLanguage=${SITMUN_UPGRADE_DEFAULT_LANGUAGE:-en}"; then
  ok "liquibase validate"
else
  fail "liquibase validate"
fi

run_required_code_lists() {
  local task url envname
  case "$ENGINE" in
    postgres-12)
      task=testRequiredCodeListsPostgres12
      envname=SITMUN_POSTGRES_URL
      url="jdbc:postgresql://127.0.0.1:${PORT}/sitmun3"
      ;;
    postgres-16)
      task=testRequiredCodeListsPostgres16
      envname=SITMUN_POSTGRES_URL
      url="jdbc:postgresql://127.0.0.1:${PORT}/sitmun3"
      ;;
    oracle-23)
      task=testRequiredCodeListsOracle23
      envname=SITMUN_ORACLE_URL
      url="jdbc:oracle:thin:@//127.0.0.1:${PORT}/sitmun3"
      ;;
    oracle-21)
      task=testRequiredCodeListsOracle19
      envname=SITMUN_ORACLE_URL
      url="jdbc:oracle:thin:@//127.0.0.1:${PORT}/sitmun3"
      ;;
    oracle-11)
      task=testRequiredCodeListsOracle11
      envname=SITMUN_ORACLE_URL
      url="jdbc:oracle:thin:@//127.0.0.1:${PORT}/XE"
      ;;
    *)
      fail "no required-code-list task for $ENGINE"
      return
      ;;
  esac
  echo "── $ENGINE: required code lists on the upgraded database ──"
  if (
    cd "$REPO_ROOT" &&
    env "$envname=$url" ./gradlew --no-daemon \
      ":sitmun-backend:${task}" \
      -Dsitmun.test.sequence-counters=false \
      -Dsitmun.test.changelog=shipped
  ); then
    ok "required code lists on the upgraded database"
  else
    fail "required code lists on the upgraded database"
  fi
}

run_required_code_lists

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" == "0" ]]
