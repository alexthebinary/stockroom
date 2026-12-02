#!/bin/sh
# Host wrapper: dump the live Neon database into
# ~/.local/share/profitdoctor/backups using the profitdoctor-backup image.
# The database URL is the first line of ~/.config/neon/profitdoctor-direct.url.
# It is passed to the container and never printed.
# On failure, post a ntfy message titled "Backup FAILED".
set -eu

here=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
backup_dir=${BACKUP_DIR:-$HOME/.local/share/profitdoctor/backups}
url_file=${NEON_URL_FILE:-$HOME/.config/neon/profitdoctor-direct.url}
ntfy_file=${NTFY_FILE:-$HOME/.config/ntfy/profitdoctor.url}
r2_file=${R2_FILE:-$HOME/.config/profitdoctor/r2.env}
image=${BACKUP_IMAGE:-profitdoctor-backup}

notify_fail() {
  if [ ! -f "$ntfy_file" ]; then
    echo "warning: no ntfy url file, failure was not sent" >&2
    return 0
  fi
  ntfy=$(sed -n '1{s/\r$//;p;}' "$ntfy_file")
  if [ -z "$ntfy" ]; then
    echo "warning: ntfy url file is empty, failure was not sent" >&2
    return 0
  fi
  curl -fsS -m 10 -H "Title: Backup FAILED" --data-binary "$1" "$ntfy" >/dev/null \
    || echo "warning: could not reach ntfy" >&2
}

[ -f "$url_file" ] || { echo "missing database url file: $url_file" >&2; notify_fail "missing database url file"; exit 1; }
dburl=$(sed -n '1{s/\r$//;p;}' "$url_file")
[ -n "$dburl" ] || { echo "database url file is empty" >&2; notify_fail "database url file is empty"; exit 1; }

# Optional R2 keys. The file is not created here. Only known names are read,
# so a line cannot run a command.
r2_access=${RCLONE_CONFIG_R2_ACCESS_KEY_ID:-}
r2_secret=${RCLONE_CONFIG_R2_SECRET_ACCESS_KEY:-}
r2_endpoint=${RCLONE_CONFIG_R2_ENDPOINT:-}
r2_type=${RCLONE_CONFIG_R2_TYPE:-}
r2_provider=${RCLONE_CONFIG_R2_PROVIDER:-}
r2_nocheck=${RCLONE_CONFIG_R2_NO_CHECK_BUCKET:-}
r2_bucket=${R2_BUCKET:-}
r2_account=
r2_key_id=${R2_ACCESS_KEY_ID:-}
r2_key_secret=${R2_SECRET_ACCESS_KEY:-}
if [ -f "$r2_file" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      ''|\#*) continue ;;
    esac
    case "$line" in
      export\ *) line=${line#export } ;;
    esac
    case "$line" in
      *=*) ;;
      *) continue ;;
    esac
    key=${line%%=*}
    val=${line#*=}
    case "$val" in
      \"*\") val=${val#\"}; val=${val%\"} ;;
      \'*\') val=${val#\'}; val=${val%\'} ;;
    esac
    case "$key" in
      RCLONE_CONFIG_R2_ACCESS_KEY_ID) r2_access=$val ;;
      RCLONE_CONFIG_R2_SECRET_ACCESS_KEY) r2_secret=$val ;;
      RCLONE_CONFIG_R2_ENDPOINT) r2_endpoint=$val ;;
      RCLONE_CONFIG_R2_TYPE) r2_type=$val ;;
      RCLONE_CONFIG_R2_PROVIDER) r2_provider=$val ;;
      RCLONE_CONFIG_R2_NO_CHECK_BUCKET) r2_nocheck=$val ;;
      R2_BUCKET) r2_bucket=$val ;;
      R2_ACCOUNT_ID) r2_account=$val ;;
      R2_ACCESS_KEY_ID) r2_key_id=$val ;;
      R2_SECRET_ACCESS_KEY) r2_key_secret=$val ;;
    esac
  done < "$r2_file"
fi
if [ -z "$r2_access" ] && [ -n "$r2_key_id" ]; then
  r2_access=$r2_key_id
  r2_secret=$r2_key_secret
  r2_type=${r2_type:-s3}
  r2_provider=${r2_provider:-Cloudflare}
  r2_nocheck=${r2_nocheck:-true}
  if [ -z "$r2_endpoint" ] && [ -n "$r2_account" ]; then
    r2_endpoint="https://${r2_account}.r2.cloudflarestorage.com"
  fi
fi

mkdir -p "$backup_dir" || { echo "cannot create $backup_dir" >&2; notify_fail "cannot create backup directory"; exit 1; }
chmod 700 "$backup_dir" || { echo "cannot restrict $backup_dir" >&2; notify_fail "cannot restrict backup directory"; exit 1; }
envfile=$(mktemp)
chmod 600 "$envfile"
cleanup() { rm -f "$envfile"; }
trap 'cleanup' EXIT
trap 'cleanup; notify_fail "Neon backup interrupted"; exit 1' TERM INT

# env-file, not -e PGDATABASE: the value is a URI and must reach libpq intact.
printf 'PGDATABASE=%s\n' "$dburl" >>"$envfile"
printf 'BACKUP_DIR=/backups\n' >>"$envfile"
printf 'KEEP_LOCAL=%s\n' "${KEEP_LOCAL:-14}" >>"$envfile"
printf 'PREFIX=%s\n' "${PREFIX:-profitdoctor}" >>"$envfile"
printf 'HOME=/tmp\n' >>"$envfile"
if [ -n "$r2_access" ]; then
  printf 'RCLONE_CONFIG_R2_ACCESS_KEY_ID=%s\n' "$r2_access" >>"$envfile"
  printf 'RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=%s\n' "$r2_secret" >>"$envfile"
  printf 'RCLONE_CONFIG_R2_ENDPOINT=%s\n' "$r2_endpoint" >>"$envfile"
  printf 'RCLONE_CONFIG_R2_TYPE=%s\n' "$r2_type" >>"$envfile"
  printf 'RCLONE_CONFIG_R2_PROVIDER=%s\n' "$r2_provider" >>"$envfile"
  printf 'RCLONE_CONFIG_R2_NO_CHECK_BUCKET=%s\n' "$r2_nocheck" >>"$envfile"
  printf 'R2_BUCKET=%s\n' "$r2_bucket" >>"$envfile"
fi
unset dburl r2_access r2_secret r2_key_id r2_key_secret

echo "building $image"
if ! docker build -t "$image" "$here"; then
  echo "backup image build failed" >&2
  notify_fail "backup image build failed"
  exit 1
fi

echo "dumping into $backup_dir"
if ! docker run --rm \
  --env-file "$envfile" \
  --user "$(id -u):$(id -g)" \
  -v "$backup_dir:/backups" \
  "$image"; then
  echo "backup failed" >&2
  notify_fail "pg_dump failed"
  exit 1
fi
