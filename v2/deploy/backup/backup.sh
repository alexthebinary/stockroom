#!/bin/sh
# Nightly backup: a pg_dump of the whole database, checked readable, kept
# locally and copied to Cloudflare R2. Connection comes from PG* variables.
# A URI in PGDATABASE is passed with -d (libpq treats that as conninfo; the
# variable alone is only a database name).
# Exits non-zero on any failure, and tells HEALTHCHECK_URL either way.
# PREFIX is the dump file stem (default profitdoctor-). A <dump>.counts
# sidecar records five core-table counts from the dump's own snapshot.
set -eu
umask 077

BACKUP_DIR="${BACKUP_DIR:-/backups}"
KEEP_LOCAL="${KEEP_LOCAL:-14}"
PREFIX="${PREFIX:-profitdoctor}"
# Prisma model names in schema public (v2/apps/api/prisma/schema.prisma).
COUNT_SQL="
SELECT 'public.Company ' || count(*)::text FROM public.\"Company\";
SELECT 'public.Account ' || count(*)::text FROM public.\"Account\";
SELECT 'public.Item ' || count(*)::text FROM public.\"Item\";
SELECT 'public.JournalEntry ' || count(*)::text FROM public.\"JournalEntry\";
SELECT 'public.Feedback ' || count(*)::text FROM public.\"Feedback\";
"
export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-30}"

stamp=$(date -u +%Y%m%d-%H%M)
file="$BACKUP_DIR/$PREFIX-$stamp.dump"
counts="$file.counts"
hold=
hold_pid=

ping_health() {
  [ -n "${HEALTHCHECK_URL:-}" ] || return 0
  curl -fsS -m 10 --retry 3 "$HEALTHCHECK_URL$1" >/dev/null || echo "warning: could not reach the healthcheck URL" >&2
}

release_snapshot() {
  if [ -n "$hold_pid" ]; then
    printf '%s\n' 'COMMIT;' '\q' >&3 2>/dev/null || true
    exec 3>&- 2>/dev/null || true
    wait "$hold_pid" 2>/dev/null || true
    hold_pid=
  fi
  if [ -n "$hold" ]; then
    rm -rf "$hold"
    hold=
  fi
}

# Open one repeatable-read session, record its snapshot id and the five
# counts, and leave the transaction open so pg_dump --snapshot matches them.
open_snapshot() {
  hold=$(mktemp -d)
  mkfifo "$hold/in" "$hold/out"
  if [ -n "${PGDATABASE:-}" ]; then
    stdbuf -o0 psql -X -v ON_ERROR_STOP=1 -q -At -d "$PGDATABASE" <"$hold/in" >"$hold/out" &
  else
    stdbuf -o0 psql -X -v ON_ERROR_STOP=1 -q -At <"$hold/in" >"$hold/out" &
  fi
  hold_pid=$!
  exec 3>"$hold/in"
  exec 4<"$hold/out"
  printf '%s\n' \
    "SET client_min_messages TO error;" \
    "BEGIN ISOLATION LEVEL REPEATABLE READ;" \
    "SET idle_in_transaction_session_timeout = 0;" \
    "SELECT pg_export_snapshot();" >&3
  IFS= read -r snap <&4 || { echo "snapshot session ended before it exported a snapshot" >&2; exit 1; }
  [ -n "$snap" ] || { echo "empty snapshot id" >&2; exit 1; }
  printf '%s\n' "$COUNT_SQL" >&3
  : >"$counts.partial"
  n=0
  while [ "$n" -lt 5 ]; do
    IFS= read -r line <&4 || { echo "snapshot session ended while counting" >&2; exit 1; }
    printf '%s\n' "$line" >>"$counts.partial"
    n=$((n + 1))
  done
}

trap 'status=$?; rm -f "$file.partial" "$counts.partial"; release_snapshot; [ "$status" -eq 0 ] || ping_health /fail' EXIT

mkdir -p "$BACKUP_DIR"
open_snapshot

if [ -n "${PGDATABASE:-}" ]; then
  pg_dump --snapshot="$snap" --format=custom --no-owner -d "$PGDATABASE" --file="$file.partial"
else
  pg_dump --snapshot="$snap" --format=custom --no-owner --file="$file.partial"
fi
release_snapshot

# A dump that pg_restore can't list is not a backup.
pg_restore --list "$file.partial" >/dev/null
mv "$file.partial" "$file"
mv "$counts.partial" "$counts"
echo "dumped $(basename "$file") ($(du -h "$file" | cut -f1))"

# Keep the newest KEEP_LOCAL dumps on this machine (and their sidecars).
ls -1t "$BACKUP_DIR"/"$PREFIX"-*.dump 2>/dev/null | tail -n +"$((KEEP_LOCAL + 1))" | while read -r old; do
  rm -f "$old" "$old.counts"
done

# R2 counts as set up once its access key is in the environment (the bucket
# name comes pre-filled, so it can't be the signal). Half set up is an error,
# not a skip.
if [ -n "${RCLONE_CONFIG_R2_ACCESS_KEY_ID:-}" ]; then
  : "${R2_BUCKET:?the R2 keys are set but R2_BUCKET is empty}"
  rclone copyto "$file" "r2:$R2_BUCKET/$(basename "$file")"
  echo "copied to r2:$R2_BUCKET"
else
  echo "warning: R2 isn't set up yet (no R2_ACCESS_KEY_ID in .env), so this backup exists only on this machine" >&2
fi

ping_health ""
