#!/usr/bin/env bash
# Check which released SITMUN versions install on one Oracle server, without keeping images.
#
# Usage: bash tools/bin/check_release_installs.sh oracle-11 1.2.9 1.2.8 fb86bac49=diba-dev
#
# One database container serves every version: each gets its own schema, and
# Liquibase runs from this machine's Docker against the published port. On macOS
# the oracle-11 and oracle-21 servers run in the Colima oracle-xe profile, where an
# emulated Liquibase is several times slower than the install itself.
# build/release-installs/<engine>/<name>.txt records the outcome; the changelog
# rows, with checksums, go to <name>.csv beside it.
set -uo pipefail

ENGINE="${1:?usage: oracle-11|oracle-21|oracle-23 <version|commit=name>...}"
shift
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STACK="legacy/sitmun-application-stack/sitmun-application-stack"
DB=(docker)
case "$ENGINE" in
  oracle-23) IMAGE=gvenzl/oracle-free:23-slim; SERVICE=FREEPDB1; PORT=15330 ;;
  oracle-21) IMAGE=gvenzl/oracle-xe:21-slim; SERVICE=XEPDB1; PORT=15331 ;;
  oracle-11) IMAGE=gvenzl/oracle-xe:11; SERVICE=XE; PORT=15332 ;;
  *) echo "unknown engine $ENGINE" >&2; exit 2 ;;
esac
if [[ "$ENGINE" != oracle-23 && "$(uname -s)" == "Darwin" ]]; then
  DB=(colima ssh --profile oracle-xe -- sudo docker)
fi
NAME="sitmun-release-installs-${ENGINE}"
OUT="$REPO_ROOT/build/release-installs/$ENGINE"
mkdir -p "$OUT"

sqlplus() { "${DB[@]}" exec -i "$NAME" sqlplus -s "$1@//localhost:1521/${SERVICE}"; }

if ! "${DB[@]}" ps --format '{{.Names}}' | grep -qx "$NAME"; then
  "${DB[@]}" rm -f "$NAME" >/dev/null 2>&1 || true
  "${DB[@]}" run -d --name "$NAME" -p "${PORT}:1521" -e ORACLE_PASSWORD=password "$IMAGE" >/dev/null || exit 2
  for _ in $(seq 1 180); do
    "${DB[@]}" logs "$NAME" 2>&1 | grep -q "DATABASE IS READY TO USE" && break
    sleep 5
  done
fi

for spec in "$@"; do
  source="${spec%%=*}"
  name="${spec#*=}"
  contexts=""
  tree=profiles/oracle/liquibase
  case "$source" in
    1.1.[01]|1.2.[01]) liquibase=4.33.0; tag="$STACK/$source"; tree=back/backend/config/liquibase; contexts="${SITMUN_DB_IMAGE_CONTEXTS:-dev}" ;;
    1.2.[2-9]) liquibase=4.31.1; tag="$STACK/$source" ;;
    *) liquibase=4.31.1; tag="$source" ;;
  esac
  schema="R$(printf '%s' "$name" | tr -c 'A-Za-z0-9' '_' | tr 'a-z' 'A-Z')"
  work="$OUT/$name"
  rm -rf "$work"
  mkdir -p "$work"
  git -C "$REPO_ROOT" archive "$tag" "$tree" | tar -x -C "$work" || { echo "$name: cannot read $tag" >&2; continue; }
  if [[ "$source" == 1.2.[2-6] ]]; then
    python3 "$REPO_ROOT/tools/bin/prepare_extracted_liquibase.py" --csv-width "$work/$tree" || continue
  fi
  printf 'BEGIN EXECUTE IMMEDIATE '"'"'DROP USER %s CASCADE'"'"'; EXCEPTION WHEN OTHERS THEN NULL; END;\n/\nCREATE USER %s IDENTIFIED BY sitmun3;\nGRANT CONNECT, RESOURCE, CREATE VIEW, UNLIMITED TABLESPACE TO %s;\nEXIT\n' \
    "$schema" "$schema" "$schema" | sqlplus system/password >/dev/null
  lb=(docker run --rm --add-host=host.docker.internal:host-gateway)
  [[ "$ENGINE" == oracle-11 ]] && lb+=(-e "JAVA_TOOL_OPTIONS=-Doracle.jdbc.timezoneAsRegion=false")
  "${lb[@]}" -v "$work/$tree:/usr/src/config/liquibase:ro" "liquibase/liquibase:$liquibase" \
    --search-path=/usr/src/config/liquibase \
    --url="jdbc:oracle:thin:@//host.docker.internal:${PORT}/${SERVICE}" --username="$schema" --password=sitmun3 \
    --changeLogFile=master.xml ${contexts:+--contexts="$contexts"} update >"$work.log" 2>&1
  status=$?
  printf 'SET HEADING OFF FEEDBACK OFF PAGESIZE 0 LINESIZE 400 TRIMSPOOL ON\nSELECT id||'"'"','"'"'||author||'"'"','"'"'||filename||'"'"','"'"'||md5sum||'"'"','"'"'||exectype FROM databasechangelog ORDER BY orderexecuted;\nEXIT\n' \
    | sqlplus "$schema/sitmun3" 2>/dev/null | sed '/^$/d' | tr -d '\r' >"$OUT/$name.csv"
  outcome=installed
  if [[ "$status" != 0 ]]; then
    failed=$(grep -m1 -o 'Migration failed for changeset [^ ]*' "$work.log" | sed 's/.*changeset //; s/:$//')
    outcome="stopped at ${failed:-?}: $(grep -m1 -o -E 'ORA-[0-9]+[^\\"]*' "$work.log" | cut -c1-120)"
  fi
  printf '%s on %s (Liquibase %s%s): %s; %s changelog rows\n' "$name" "$ENGINE" "$liquibase" \
    "${contexts:+, context $contexts}" "$outcome" "$(wc -l <"$OUT/$name.csv" | tr -d ' ')" | tee "$OUT/$name.txt"
  rm -rf "$work"
done
