#!/usr/bin/env bash
# Layer 1 (software-factory, 2026-12-09): every Edit/Write of a .ts/.tsx file type-checks ITS workspace
# (v2/apps/api, v2/apps/web or v2/packages/domain) incrementally (~3 s warm, 8 s cold). Exit 2 hands the
# errors back to the agent at once. No linter in this repo. Auto-apply's claude -p runs with hooks disabled.
FILE_PATH=$(jq -r '.tool_input.file_path // empty')
[[ "$FILE_PATH" =~ \.(ts|tsx)$ ]] || exit 0
[[ "$FILE_PATH" == "$CLAUDE_PROJECT_DIR"/* ]] || exit 0
rel=${FILE_PATH#"$CLAUDE_PROJECT_DIR"/}
case "$rel" in
  v2/apps/api/*) ws=apps/api ;; v2/apps/web/*) ws=apps/web ;; v2/packages/domain/*) ws=packages/domain ;; *) exit 0 ;;
esac
cache="$HOME/.cache/pd-tsc/$(printf %s "$CLAUDE_PROJECT_DIR" | md5sum | cut -c1-8)"; mkdir -p "$cache"
cd "$CLAUDE_PROJECT_DIR/v2" || exit 0
if ! OUT=$(npx tsc --noEmit -p "$ws" --incremental --tsBuildInfoFile "$cache/${ws//\//-}.tsbuildinfo" 2>&1); then
  echo "$OUT" | grep -m 15 'error TS' >&2
  echo "Type check of v2/$ws failed after editing $rel. Fix it before moving on." >&2; exit 2
fi
exit 0
