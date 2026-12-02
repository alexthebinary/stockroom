#!/bin/sh
# Restore drill for a Neon dump. Restores into a throwaway Postgres 18
# container (tmpfs), prints five core-table counts, and exits non-zero unless
# they match the <dump>.counts sidecar written at dump time. Does not connect
# to Neon.
#
#   sh v2/deploy/backup/drill.sh ~/.local/share/profitdoctor/backups/profitdoctor-YYYYMMDD-HHMM.dump
set -eu

file=${1:?usage: drill.sh <dump>}
[ -f "$file" ] || { echo "no such dump: $file" >&2; exit 1; }
file=$(readlink -f "$file")
counts="$file.counts"
[ -f "$counts" ] || { echo "missing counts sidecar: $counts" >&2; exit 1; }

here=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
image=${BACKUP_IMAGE:-profitdoctor-backup}
name="profitdoctor-drill-$$"
dumpdir=$(dirname "$file")
base=$(basename "$file")

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

if ! docker image inspect "$image" >/dev/null 2>&1; then
  echo "building $image"
  docker build -t "$image" "$here"
fi

# PG 18 keeps its data in /var/lib/postgresql/18/docker. A tmpfs there is the
# whole database, and it is gone when the container is removed. TCP ready
# means the real server is up: init's temporary server does not listen on TCP.
docker run -d --name "$name" \
  --tmpfs /var/lib/postgresql:rw,nosuid,nodev,size=1024m \
  -e POSTGRES_USER=drill \
  -e POSTGRES_PASSWORD=drill \
  -e POSTGRES_DB=drill \
  -e POSTGRES_HOST_AUTH_METHOD=trust \
  postgres:18-bookworm >/dev/null

i=0
while [ "$i" -lt 90 ]; do
  if docker exec "$name" pg_isready -h 127.0.0.1 -U drill -d drill >/dev/null 2>&1; then
    break
  fi
  i=$((i + 1))
  sleep 1
done
docker exec "$name" pg_isready -h 127.0.0.1 -U drill -d drill >/dev/null \
  || { echo "scratch database did not start" >&2; exit 1; }

docker run --rm \
  --network "container:$name" \
  -e PGDATABASE="postgresql://drill@127.0.0.1:5432/drill" \
  -e HOME=/tmp \
  -v "$dumpdir:/dumps:ro" \
  --entrypoint /usr/local/bin/restore-db.sh \
  "$image" "/dumps/$base"

n=0
status=0
while read -r schema_table expected; do
  [ -n "${schema_table:-}" ] || continue
  schema=${schema_table%%.*}
  table=${schema_table#*.}
  case "$schema" in
    *[!A-Za-z0-9_]*) echo "bad schema in sidecar: $schema" >&2; exit 1 ;;
  esac
  case "$table" in
    *[!A-Za-z0-9_]*) echo "bad table in sidecar: $table" >&2; exit 1 ;;
  esac
  got=$(docker exec "$name" psql -v ON_ERROR_STOP=1 -q -At -U drill -d drill \
    -c "SELECT count(*) FROM \"${schema}\".\"${table}\"")
  echo "$schema.$table $got"
  if [ "$got" != "$expected" ]; then
    echo "mismatch $schema.$table: dump-time $expected, restored $got" >&2
    status=1
  fi
  n=$((n + 1))
done < "$counts"

[ "$n" -eq 5 ] || { echo "expected 5 counts, got $n" >&2; exit 1; }
[ "$status" -eq 0 ] || exit "$status"
echo "counts match"
