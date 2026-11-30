#!/bin/sh
# Ship the current branch: push it, start the deploy unit at once (no timer),
# and wait until the live API reports the pushed commit. Prints the timings.
#
#   sh v2/deploy/ship.sh            # push + deploy + wait (default 600 s)
#   SHIP_WAIT_S=900 sh v2/deploy/ship.sh
#
# The deploy itself is unchanged: profitindex-autodeploy.service runs
# autodeploy.sh (flock, HALT check, update.sh, health wait, ntfy on failure).
# It used to be started by a 5-minute timer; since 2026-11-29 it is started here.
set -eu
cd "$(git rev-parse --show-toplevel)"

branch=$(git rev-parse --abbrev-ref HEAD)
[ "$branch" = "profitindex" ] || { echo "ship.sh deploys the profitindex branch; you are on $branch"; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "uncommitted changes to tracked files: commit them first"; exit 1; }

short=$(git rev-parse --short=7 HEAD)
url=${SHIP_HEALTH_URL:-https://decorating-linda-revealed-numeric.trycloudflare.com/api/health}
t0=$(date +%s)

git push --quiet origin "$branch"
t1=$(date +%s)
echo "pushed $short in $((t1 - t0)) s"

sudo systemctl start --no-block profitindex-autodeploy.service
echo "deploy started (journalctl -u profitindex-autodeploy -f to watch)"

deadline=$((t1 + ${SHIP_WAIT_S:-600}))
while :; do
  build=$(curl -fsS -m 10 "$url" 2>/dev/null | sed -n 's/.*"build":"\([^"]*\)".*/\1/p') || true
  if [ "$build" = "$short" ]; then
    t2=$(date +%s)
    echo "live $short: push $((t1 - t0)) s, deploy $((t2 - t1)) s, total $((t2 - t0)) s"
    exit 0
  fi
  [ "$(date +%s)" -lt "$deadline" ] || { echo "not live after ${SHIP_WAIT_S:-600} s (live build: ${build:-none}); see journalctl -u profitindex-autodeploy"; exit 1; }
  sleep 3
done
