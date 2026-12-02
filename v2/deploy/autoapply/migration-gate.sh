#!/bin/sh
# migration-gate.sh <candidate v2> <base commit> <direct PostgreSQL URL file>
# Only pg_dump connects to Neon. Both app images see the local restored copy.
set -eu
CAND="$1"; BASE="$2"; URL_FILE="$3"; ID=$$
NET="mig-$ID"; DB="migdb-$ID"; APP="migapp-$ID"
CAND_IMG="pi-migration-candidate-$ID"; BASE_IMG="pi-migration-base-$ID"
PG=postgres:18-alpine; S=$(mktemp -d)
trap 'st=$?; docker rm -fv "$DB" "$APP" >/dev/null 2>&1 || :; docker network rm "$NET" >/dev/null 2>&1 || :; docker image rm -f "$CAND_IMG" "$BASE_IMG" >/dev/null 2>&1 || :; rm -rf "$S"; exit "$st"' EXIT
trap 'exit 2' HUP INT TERM
unavailable() { echo "migration gate not available: $1"; exit 2; }
[ -s "$URL_FILE" ] && [ -r "$URL_FILE" ] || unavailable "direct PostgreSQL URL file is missing"
# Build a libpq service on stdin so credentials stay out of arguments and Docker metadata.
# pg_dump opens a read-only transaction. Never print libpq diagnostics containing the source URL.
node --input-type=module - "$URL_FILE" > "$S/pg-service.conf" 2>/dev/null <<'JS' || unavailable "direct PostgreSQL URL is invalid"
import { readFileSync } from "node:fs";
const url = new URL(readFileSync(process.argv[2], "utf8").trim());
if (!["postgresql:", "postgres:"].includes(url.protocol)) process.exit(1);
const fields = {
  host: url.hostname.replace(/^\[|\]$/g, ""), port: url.port || "5432",
  dbname: decodeURIComponent(url.pathname.slice(1)), user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
};
for (const key of ["sslmode", "channel_binding"]) {
  const value = url.searchParams.get(key);
  if (value !== null) fields[key] = value;
}
if (Object.values(fields).some((value) => /[\r\n\0]/.test(value))) process.exit(1);
console.log("[source]");
for (const [key, value] of Object.entries(fields)) console.log(`${key}=${value}`);
JS
docker run --rm -i --network host "$PG" sh -ec '
  umask 077
  PGSERVICEFILE=$(mktemp)
  cat > "$PGSERVICEFILE"
  export PGSERVICEFILE PGSERVICE=source PGCONNECT_TIMEOUT=15 PGOPTIONS="-c default_transaction_read_only=on"
  exec pg_dump -Fc --no-owner --no-privileges
' < "$S/pg-service.conf" > "$S/db.dump" 2>/dev/null || unavailable "PostgreSQL 18 pg_dump failed"
[ -s "$S/db.dump" ] || unavailable "pg_dump returned an empty dump"

ROOT=$(git -C "$CAND" rev-parse --show-toplevel) || unavailable "candidate checkout could not be read"
git -C "$ROOT" archive -o "$S/base.tar" "$BASE" v2 || unavailable "previous build sources could not be read"
tar -xf "$S/base.tar" -C "$S" || unavailable "previous build sources could not be unpacked"
docker build -q -t "$BASE_IMG" "$S/v2" >/dev/null 2>&1 || unavailable "previous build image could not be built"
docker build -q -t "$CAND_IMG" "$CAND" >/dev/null 2>&1 || { echo "candidate image could not be built"; exit 1; }
docker network create "$NET" >/dev/null || unavailable "local Docker network could not be created"
docker run -d --network "$NET" --name "$DB" --tmpfs /var/lib/postgresql \
  -e POSTGRES_USER=profitindex -e POSTGRES_PASSWORD=profitindex -e POSTGRES_DB=profitindex \
  "$PG" -c fsync=off -c synchronous_commit=off -c full_page_writes=off >/dev/null || unavailable "local PostgreSQL 18 could not start"
for _ in $(seq 1 30); do
  # TCP only: the initialization process briefly serves local sockets before PostgreSQL restarts.
  docker exec "$DB" pg_isready -h 127.0.0.1 -U profitindex >/dev/null 2>&1 && break
  sleep 2
done
docker exec -i "$DB" pg_restore --exit-on-error --no-owner --no-privileges -U profitindex -d profitindex \
  < "$S/db.dump" >/dev/null 2>&1 || unavailable "dump could not be restored to local PostgreSQL 18"

curl_() { docker run --rm --network "$NET" curlimages/curl:8.10.1 -fsS -m 10 "$@" 2>/dev/null; }
serve_and_smoke() {
  docker rm -f "$APP" >/dev/null 2>&1 || :
  docker run -d --network "$NET" --name "$APP" -e DATABASE_URL="postgresql://profitindex:profitindex@$DB:5432/profitindex" \
    -e PORT=4199 "$1" >/dev/null || unavailable "could not run either image against the restored database"
  for _ in $(seq 1 60); do
    [ "$(docker inspect -f '{{.State.Running}}' "$APP")" = true ] ||
      { echo "$2: app exited during startup"; return 1; }
    curl_ "http://$APP:4199/api/health" | grep -q '"ok":true' && break
    sleep 2
  done
  curl_ "http://$APP:4199/api/health" | grep -q '"ok":true' || { echo "$2: not healthy"; return 1; }
  curl_ "http://$APP:4199/api/books/check" | grep -q '"sound":true' || { echo "$2: books unsound"; return 1; }
  for path in /api/feedback /api/items /api/purchase-orders /api/reports/to-receive; do
    curl_ "http://$APP:4199$path" >/dev/null || { echo "$2: GET $path failed"; return 1; }
  done
}
# Start the candidate first to apply migrations to the restored copy, then start the old image on that same schema.
serve_and_smoke "$CAND_IMG" "candidate"
serve_and_smoke "$BASE_IMG" "previous build on the upgraded database"
echo "migration gate passed"
