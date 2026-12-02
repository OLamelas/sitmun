#!/usr/bin/env bash
# Apply a tagged production profile changelog and dump DATABASECHANGELOG.
# Usage: dump_1_2_9_databasechangelog.sh postgres-12|postgres-16|oracle-23|oracle-21|oracle-11 [1.2.9]
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ENGINE="${1:?engine}"
VERSION="${2:-1.2.9}"
TAG="legacy/sitmun-application-stack/sitmun-application-stack/${VERSION}"
OUT="$REPO_ROOT/sitmun-backend/src/test/resources/db/databasechangelog/${VERSION}/${ENGINE}.csv"
mkdir -p "$(dirname "$OUT")"

case "$ENGINE" in
  postgres-12) IMAGE=postgres:12-alpine; PROFILE=postgres; KIND=postgres; PORT=54380 ;;
  postgres-16) IMAGE=postgres:16-alpine; PROFILE=postgres; KIND=postgres; PORT=54381 ;;
  oracle-23) IMAGE=gvenzl/oracle-free:23-slim; PROFILE=oracle; KIND=oracle; PORT=15250; SERVICE=sitmun3 ;;
  oracle-21) IMAGE=gvenzl/oracle-xe:21-slim; PROFILE=oracle; KIND=oracle; PORT=15251; SERVICE=sitmun3 ;;
  oracle-11) IMAGE=gvenzl/oracle-xe:11; PROFILE=oracle; KIND=oracle11; PORT=15252; SERVICE=XE ;;
  *) echo "unknown engine $ENGINE" >&2; exit 2 ;;
esac

# Oracle 11 and 21 images are amd64. On macOS only the database runs in the
# Colima oracle-xe profile; Liquibase runs in this machine's Docker against the
# published port.
DOCKER=(docker)
if [[ "$ENGINE" == "oracle-11" || "$ENGINE" == "oracle-21" ]] && [[ "$(uname -s)" == "Darwin" ]]; then
  DOCKER=(colima ssh --profile oracle-xe -- sudo docker)
fi
TMP="$(mktemp -d)"
CONTAINER="sitmun-cl-129-${ENGINE}"
container_rm() { "${DOCKER[@]}" rm -f "$CONTAINER" >/dev/null 2>&1 || true; }
trap 'container_rm; rm -rf "$TMP"' EXIT
container_rm

git -C "$REPO_ROOT" archive "$TAG" "profiles/$PROFILE/liquibase" | tar -x -C "$TMP"
CHANGELOG="$TMP/profiles/$PROFILE/liquibase"
USER=sitmun3
PASS=sitmun3

if [[ "$KIND" == "postgres" ]]; then
  "${DOCKER[@]}" run -d --name "$CONTAINER" -p "${PORT}:5432" \
    -e POSTGRES_DB=sitmun3 -e POSTGRES_USER=sitmun3 -e POSTGRES_PASSWORD=sitmun3 \
    "$IMAGE" >/dev/null
  for _ in $(seq 1 60); do
    "${DOCKER[@]}" exec "$CONTAINER" pg_isready -U sitmun3 -d sitmun3 -q && break
    sleep 1
  done
  URL="jdbc:postgresql://host.docker.internal:${PORT}/sitmun3"
else
  "${DOCKER[@]}" pull "$IMAGE"
  env=(-e ORACLE_PASSWORD=password -e APP_USER=sitmun3 -e APP_USER_PASSWORD=sitmun3)
  [[ "$KIND" == "oracle11" ]] || env+=(-e ORACLE_DATABASE=sitmun3)
  "${DOCKER[@]}" run -d --name "$CONTAINER" -p "${PORT}:1521" "${env[@]}" "$IMAGE" >/dev/null
  URL="jdbc:oracle:thin:@//host.docker.internal:${PORT}/${SERVICE}"
  ready=0
  tries=180
  if [[ "$KIND" == "oracle11" || "$ENGINE" == "oracle-21" ]]; then
    tries=360
  fi
  for _ in $(seq 1 "$tries"); do
    if "${DOCKER[@]}" logs "$CONTAINER" 2>&1 | grep -q "DATABASE IS READY TO USE"; then
      ready=1
      break
    fi
    sleep 10
  done
  [[ "$ready" == "1" ]] || { echo "$ENGINE did not become ready" >&2; "${DOCKER[@]}" logs "$CONTAINER" | tail -40 >&2; exit 1; }
fi

# Same path the 1.2.9 profile uses: file:/usr/src/config/liquibase/master.xml
# Mounting at /liquibase/changelog and passing changelog/master.xml stored
# FILENAME as changelog/changelog/...
lb=(docker run --rm --add-host=host.docker.internal:host-gateway)
[[ "$KIND" == "oracle11" ]] && lb+=(-e "JAVA_TOOL_OPTIONS=-Doracle.jdbc.timezoneAsRegion=false")
"${lb[@]}" -v "$CHANGELOG:/usr/src/config/liquibase:ro" \
  liquibase/liquibase:4.29 \
  --search-path=/usr/src/config/liquibase \
  --url="$URL" --username="$USER" --password="$PASS" \
  --changeLogFile=master.xml \
  update

if [[ "$KIND" == "postgres" ]]; then
  "${DOCKER[@]}" exec "$CONTAINER" psql -U sitmun3 -d sitmun3 -c \
    "COPY (SELECT id, author, filename, md5sum, orderexecuted FROM databasechangelog ORDER BY orderexecuted) TO STDOUT WITH CSV HEADER" \
    > "$OUT"
else
  "${DOCKER[@]}" exec "$CONTAINER" bash -c "printf '%s\n' 'SET HEADING OFF FEEDBACK OFF PAGESIZE 0 LINESIZE 400 TRIMSPOOL ON' \"SELECT ID||','||AUTHOR||','||FILENAME||','||MD5SUM||','||ORDEREXECUTED FROM DATABASECHANGELOG ORDER BY ORDEREXECUTED;\" 'EXIT' | sqlplus -s ${USER}/${PASS}@//localhost:1521/${SERVICE}" > "$OUT"
  # sqlplus has no CSV header. Prepend it.
  tmp_csv="$(mktemp)"
  printf 'id,author,filename,md5sum,orderexecuted\n' | cat - "$OUT" > "$tmp_csv"
  mv "$tmp_csv" "$OUT"
fi

if grep -q 'changelog/changelog/' "$OUT"; then
  echo "FILENAME is doubled (changelog/changelog/); dump does not match a ${VERSION} install" >&2
  exit 1
fi
echo "wrote $OUT ($(wc -l < "$OUT") lines)"
