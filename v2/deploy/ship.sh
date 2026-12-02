#!/bin/sh
# Check and push the current branch, start the deploy unit at once, and wait
# until the live API reports the pushed commit. Prints the stage timings.
#
#   sh v2/deploy/ship.sh            # check + push + deploy + wait (default 600 s)
#   sh v2/deploy/ship.sh --skip-check
#   SHIP_WAIT_S=900 sh v2/deploy/ship.sh
#
# Since 2026-12-01 the deploy is `wrangler deploy` of the Cloudflare Worker +
# container (v2/deploy/cloudflare/). The branch is still named `profitindex`
# (kept through the Profit.Doctor rebrand: the remote and tooling track it).
set -eu
cd "$(git rev-parse --show-toplevel)"

case "${1:-}" in
  "") skip_check=0 ;;
  --skip-check) skip_check=1 ;;
  *) echo "usage: sh v2/deploy/ship.sh [--skip-check]" >&2; exit 2 ;;
esac
[ "$#" -le 1 ] || { echo "usage: sh v2/deploy/ship.sh [--skip-check]" >&2; exit 2; }

branch=$(git rev-parse --abbrev-ref HEAD)
[ "$branch" = "profitindex" ] || { echo "ship.sh deploys the profitindex branch; you are on $branch"; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "uncommitted changes to tracked files: commit them first"; exit 1; }

sha=$(git rev-parse HEAD)
short=$(git rev-parse --short=7 "$sha")
url=${SHIP_HEALTH_URL:-https://profit.doctor/api/health}
t0=$(date +%s)

if [ "$skip_check" -eq 0 ]; then
  (cd v2 && npm run check)
  t_check=$(date +%s)
  echo "related check passed in $((t_check - t0)) s"
else
  t_check=$t0
  echo "related check skipped"
fi

git push --quiet origin "$sha:refs/heads/$branch"
t1=$(date +%s)
echo "pushed $short in $((t1 - t_check)) s"

# Cloudflare Worker + container since 2026-12-01 (the Dell no longer serves the app).
[ -d v2/deploy/cloudflare/node_modules ] || (cd v2/deploy/cloudflare && npm ci --no-audit --no-fund >/dev/null)
(cd v2/deploy/cloudflare \
  && CLOUDFLARE_API_TOKEN=${CLOUDFLARE_API_TOKEN:-$(cat ~/.config/cloudflare/claude.token)} \
     CLOUDFLARE_ACCOUNT_ID=${CLOUDFLARE_ACCOUNT_ID:-$(cat ~/.config/cloudflare/account.id)} \
     npx wrangler deploy --containers-rollout=immediate --var "APP_VERSION:$short")
t_wr=$(date +%s)
echo "wrangler (build, push, upload) took $((t_wr - t1)) s; waiting for the container to report $short"

deadline=$((t1 + ${SHIP_WAIT_S:-600}))
while :; do
  build=$(curl -fsS -m 10 "$url" 2>/dev/null | sed -n 's/.*"build":"\([^"]*\)".*/\1/p') || true
  if [ "$build" = "$short" ]; then
    t2=$(date +%s)
    echo "live $short: check $((t_check - t0)) s, push $((t1 - t_check)) s, wrangler $((t_wr - t1)) s, rollout $((t2 - t_wr)) s, total $((t2 - t0)) s"
    exit 0
  fi
  [ "$(date +%s)" -lt "$deadline" ] || { echo "not live after ${SHIP_WAIT_S:-600} s (live build: ${build:-none}); see the Containers tab in the Cloudflare dashboard"; exit 1; }
  sleep 3
done
