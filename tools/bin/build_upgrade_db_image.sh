#!/usr/bin/env bash
# Install one released SITMUN version on one engine and keep the database as a
# local Docker image, so upgrade checks start from it instead of installing again.
#
# Usage: bash tools/bin/build_upgrade_db_image.sh postgres-16 1.2.9
#        bash tools/bin/build_upgrade_db_image.sh oracle-23 1.3.0
#        bash tools/bin/build_upgrade_db_image.sh oracle-11 fb86bac49 diba-dev
#
# The image is sitmun-db:<version>-<engine>. When the release cannot finish on
# that engine the database is kept as it stopped, as sitmun-db:<version>-<engine>-stopped.
# build/db-images/<version>-<engine>.txt records the outcome and the last changeset.
# Start one with: docker run -d -p 5432:5432 sitmun-db:1.2.9-postgres-16
#
# The release is installed as it shipped. The one rewrite is the CSV width of
# 1.2.2 to 1.2.6, which only the Liquibase CLI needs.
#
# 1.1.0 to 1.2.1 ship one master with dev and prod data. SITMUN_DB_IMAGE_CONTEXTS
# picks the Liquibase context. The default is dev, the one their application.yml
# sets: prod stops at changeset 4, whose STM_USER.csv has a USE_GENERIC column the
# schema lacks. 1.3.0 is installed by its published backend image, as
# test_liquibase_upgrade_from_old_releases.sh does for 1.3.0.
#
# A commit instead of a version installs that commit's profile changelog with
# Liquibase 4.31.1; the third argument names the image (sitmun-db:<name>-<engine>).
#
# SITMUN_DB_IMAGE_CHECK_ONLY=1 installs and reports without keeping an image.
# Saving an Oracle 11 image under emulation takes longer than the install.
#
# oracle-11 and oracle-21 are amd64 only. On macOS the Colima oracle-xe profile
# runs their database and nothing else, so this script refuses them there; use
# tools/bin/check_release_installs.sh.
set -uo pipefail

USAGE="usage: postgres-12|postgres-16|oracle-23|oracle-21|oracle-11 <version|commit> [image-name]"
ENGINE="${1:?$USAGE}"
VERSION="${2:?$USAGE}"
LABEL="${3:-$VERSION}"
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TAG="legacy/sitmun-application-stack/sitmun-application-stack/${VERSION}"
CONTEXTS=""
DB_USER=sitmun3
DB_PASS=sitmun3
# Outside the volume the postgres image declares, so docker commit keeps the data.
PGDATA=/var/lib/postgresql/sitmun-data
DOCKER=(docker)

case "$ENGINE" in
  postgres-16) IMAGE=postgres:16-alpine; KIND=postgres; PROFILE=postgres ;;
  postgres-12) IMAGE=postgres:12-alpine; KIND=postgres; PROFILE=postgres ;;
  oracle-23) IMAGE=gvenzl/oracle-free:23-slim; KIND=oracle; PROFILE=oracle; SERVICE=sitmun3 ;;
  oracle-21) IMAGE=gvenzl/oracle-xe:21-slim; KIND=oracle; PROFILE=oracle; SERVICE=sitmun3 ;;
  oracle-11) IMAGE=gvenzl/oracle-xe:11; KIND=oracle; PROFILE=oracle; SERVICE=XE ;;
  *) echo "$USAGE" >&2; exit 2 ;;
esac
if [[ "$ENGINE" == oracle-11 || "$ENGINE" == oracle-21 ]] && [[ "$(uname -s)" == "Darwin" ]]; then
  echo "$ENGINE on macOS: Colima runs the database only, not Liquibase, the backend or docker commit." >&2
  echo "Check installs with: bash tools/bin/check_release_installs.sh $ENGINE $VERSION" >&2
  exit 2
fi
TREE="profiles/$PROFILE/liquibase"

# The Liquibase each backend release ran at startup; see test_liquibase_upgrade_from_1.2.9.sh.
# sitmun-backend-core 1.1.0 pins 4.33.0 as 1.2.0 does; 1.1.1 has no core tag here and is taken as the same.
case "$VERSION" in
  1.1.[01]|1.2.[01]) LIQUIBASE=4.33.0; TREE=back/backend/config/liquibase; CONTEXTS="${SITMUN_DB_IMAGE_CONTEXTS:-dev}" ;;
  1.2.[2-9]) LIQUIBASE=4.31.1 ;;
  1.3.0) LIQUIBASE="backend image"; TAG=v1.3.0; TREE="profiles/$PROFILE" ;;
  *)
    git -C "$REPO_ROOT" cat-file -e "${VERSION}^{commit}" 2>/dev/null || { echo "$VERSION is not a version or a commit" >&2; exit 2; }
    [[ -n "${3:-}" ]] || { echo "a commit needs an image name as third argument" >&2; exit 2; }
    LIQUIBASE=4.31.1; TAG="$VERSION"
    ;;
esac

NAME="sitmun-db-build-${LABEL//./}-${ENGINE}"
NETWORK="sitmun_db_build_${LABEL//[.-]/}_${ENGINE//-/}"
WORK="$REPO_ROOT/build/db-images/${LABEL}-${ENGINE}"
REPORT="$REPO_ROOT/build/db-images/${LABEL}-${ENGINE}.txt"
if [[ "$KIND" == postgres ]]; then
  URL="jdbc:postgresql://${NAME}:5432/sitmun3"
else
  URL="jdbc:oracle:thin:@//${NAME}:1521/${SERVICE}"
fi

cleanup() {
  "${DOCKER[@]}" rm -f "$NAME" "$NAME-backend" >/dev/null 2>&1 || true
  "${DOCKER[@]}" network rm "$NETWORK" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

rm -rf "$WORK"
mkdir -p "$WORK"
git -C "$REPO_ROOT" archive "$TAG" "$TREE" | tar -x -C "$WORK" || exit 2
CHANGELOG="$WORK/$TREE"
# 1.2.2 to 1.2.6 ship CSVs the Liquibase CLI reads wider than the columns. The
# older releases install as shipped, and the rewrite breaks their 13_tourism_data CSVs.
if [[ "$VERSION" == 1.2.[2-6] ]]; then
  python3 "$REPO_ROOT/tools/bin/prepare_extracted_liquibase.py" --csv-width "$CHANGELOG" || exit 2
fi

"${DOCKER[@]}" network create "$NETWORK" >/dev/null
if [[ "$KIND" == postgres ]]; then
  "${DOCKER[@]}" run -d --name "$NAME" --network "$NETWORK" -e PGDATA="$PGDATA" \
    -e POSTGRES_DB=sitmun3 -e POSTGRES_USER="$DB_USER" -e POSTGRES_PASSWORD="$DB_PASS" "$IMAGE" >/dev/null
  for _ in $(seq 1 60); do
    ready=$("${DOCKER[@]}" logs "$NAME" 2>&1 | grep -c "database system is ready to accept connections" || true)
    [[ "$ready" -ge 2 ]] && "${DOCKER[@]}" exec "$NAME" psql -U "$DB_USER" -d sitmun3 -c 'SELECT 1' >/dev/null 2>&1 && break
    sleep 1
  done
else
  env=(-e ORACLE_PASSWORD=password -e APP_USER="$DB_USER" -e APP_USER_PASSWORD="$DB_PASS")
  [[ "$ENGINE" == oracle-11 ]] || env+=(-e ORACLE_DATABASE=sitmun3)
  "${DOCKER[@]}" run -d --name "$NAME" --network "$NETWORK" "${env[@]}" "$IMAGE" >/dev/null
  for _ in $(seq 1 180); do
    "${DOCKER[@]}" logs "$NAME" 2>&1 | grep -q "DATABASE IS READY TO USE" && break
    sleep 5
  done
fi

if [[ "$VERSION" == "1.3.0" ]]; then
  "${DOCKER[@]}" run -d --name "$NAME-backend" --network "$NETWORK" -v "$CHANGELOG:/usr/src/config:ro" \
    -e SPRING_PROFILES_ACTIVE="prod,$PROFILE" \
    -e SPRING_DATASOURCE_URL="$URL" \
    -e SPRING_DATASOURCE_USERNAME="$DB_USER" -e SPRING_DATASOURCE_PASSWORD="$DB_PASS" \
    -e SPRING_LIQUIBASE_CHANGE_LOG=file:/usr/src/config/liquibase/master.xml \
    -e SPRING_LIQUIBASE_CONTEXTS= -e SPRING_JPA_HIBERNATE_DDL_AUTO=validate \
    -e SITMUN_USER_SECRET=ci-db-boot-user-secret-at-least-32-chars \
    -e SITMUN_PROXY_MIDDLEWARE_SECRET=ci-db-boot-middleware-secret-32-chars \
    ghcr.io/sitmun/backend:1.3.0 >/dev/null
  STATUS=1
  for _ in $(seq 1 150); do
    if "${DOCKER[@]}" exec "$NAME-backend" curl -fsS -m 5 http://localhost:8080/api/dashboard/health >/dev/null 2>&1; then
      STATUS=0
      break
    fi
    [[ "$("${DOCKER[@]}" inspect -f '{{.State.Running}}' "$NAME-backend")" == "true" ]] || break
    sleep 2
  done
  "${DOCKER[@]}" logs "$NAME-backend" >"$WORK/liquibase.log" 2>&1
  "${DOCKER[@]}" rm -f "$NAME-backend" >/dev/null
else
  lb=("${DOCKER[@]}" run --rm --network "$NETWORK")
  [[ "$ENGINE" == oracle-11 ]] && lb+=(-e "JAVA_TOOL_OPTIONS=-Doracle.jdbc.timezoneAsRegion=false")
  "${lb[@]}" -v "$CHANGELOG:/usr/src/config/liquibase:ro" \
    "liquibase/liquibase:$LIQUIBASE" --search-path=/usr/src/config/liquibase \
    --url="$URL" --username="$DB_USER" --password="$DB_PASS" \
    --changeLogFile=master.xml ${CONTEXTS:+--contexts="$CONTEXTS"} update >"$WORK/liquibase.log" 2>&1
  STATUS=$?
fi

query() {
  if [[ "$KIND" == postgres ]]; then
    "${DOCKER[@]}" exec "$NAME" psql -U "$DB_USER" -d sitmun3 -tAc "$1" 2>/dev/null
  else
    printf 'SET HEADING OFF FEEDBACK OFF PAGESIZE 0 LINESIZE 400 TRIMSPOOL ON\n%s;\nEXIT\n' "$1" \
      | "${DOCKER[@]}" exec -i "$NAME" sqlplus -s "${DB_USER}/${DB_PASS}@//localhost:1521/${SERVICE}" 2>/dev/null \
      | sed '/^$/d' | tr -d '\r'
  fi
}
ROWS=$(query "SELECT COUNT(*) FROM databasechangelog" | tr -d '[:space:]')
query "SELECT id||','||author||','||filename||','||md5sum||','||exectype FROM databasechangelog ORDER BY orderexecuted" \
  >"$WORK/databasechangelog.csv"
LAST=$(tail -1 "$WORK/databasechangelog.csv" | cut -d, -f1)
SUFFIX=""
OUTCOME=installed
if [[ "$STATUS" != "0" ]]; then
  SUFFIX="-stopped"
  OUTCOME="stopped: $(grep -m1 -E 'Primary Reason|ORA-[0-9]+|Caused by' "$WORK/liquibase.log" | cut -c1-200)"
fi

KEPT="sitmun-db:${LABEL}-${ENGINE}${SUFFIX}"
if [[ -n "${SITMUN_DB_IMAGE_CHECK_ONLY:-}" ]]; then
  KEPT="none (check only)"
else
  "${DOCKER[@]}" stop -t 120 "$NAME" >/dev/null
  "${DOCKER[@]}" commit "$NAME" "$KEPT" >/dev/null || exit 2
fi
printf 'image: %s\nsource: %s\nliquibase: %s\ncontexts: %s\noutcome: %s\nchangelog rows: %s\nlast changeset: %s\n' \
  "$KEPT" "$TAG" "$LIQUIBASE" "${CONTEXTS:-none}" "$OUTCOME" "${ROWS:-0}" "${LAST:-none}" | tee "$REPORT"
