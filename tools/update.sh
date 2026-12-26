#!/bin/bash
# Builds Arkush and installs it into VS Code.
#   npm run update        build and install now
#   npm run auto on       do it by itself after every commit, pull and merge
#   npm run auto off      stop that
#   npm run auto status   say whether it is on, and how the last run went
set -euo pipefail

cd "$(dirname "$0")/.."
GIT_DIR_PATH="$(git rev-parse --absolute-git-dir)"
LOG="$GIT_DIR_PATH/arkush-update.log"
LOCK="$GIT_DIR_PATH/arkush-update.lock"
OLD_ID=mohinska.markdown-preview-vscode # the name before Arkush

find_code() {
  local candidate
  for candidate in "${ARKUSH_CODE:-}" "$(command -v code || true)" \
    "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
    "$HOME/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"; do
    if [ -n "$candidate" ] && [ -x "$candidate" ]; then echo "$candidate"; return; fi
  done
  echo "VS Code was not found. Set ARKUSH_CODE to the path of its 'code' command." >&2
  return 1
}

now() {
  # One run at a time. A run that starts meanwhile leaves a note, so the newest code still gets in.
  if ! mkdir "$LOCK" 2>/dev/null; then
    if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +10)" ]; then rm -rf "$LOCK"; mkdir "$LOCK"
    else touch "$LOCK/again"; echo "Another update is running; it will pick this up."; return; fi
  fi
  trap 'rm -rf "$LOCK"' EXIT
  local code; code="$(find_code)"
  while :; do
    rm -f "$LOCK/again"
    if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
      npm ci --no-audit --no-fund
    fi
    npm test --silent >/dev/null || { echo "Tests fail, so the installed version stays. Run: npm test" >&2; return 1; }
    # The last number is the minute of the build, so every build is newer than the one before.
    local version; version="$(node -p 'require("./package.json").version.split(".").slice(0, 2).join(".")').$((($(date +%s) - 1767225600) / 60))"
    node tools/build.mjs
    node tools/readme.mjs
    npx vsce package "$version" --no-dependencies --no-rewrite-relative-links --readme-path dist/README.md \
      --no-git-tag-version --no-update-package-json --out dist/arkush.vsix >/dev/null
    "$code" --install-extension dist/arkush.vsix --force
    if "$code" --list-extensions 2>/dev/null | grep -qix "$OLD_ID"; then "$code" --uninstall-extension "$OLD_ID"; fi
    echo "Arkush $version is installed. VS Code offers a reload within a few seconds."
    [ -e "$LOCK/again" ] || break
  done
}

case "${1:-status}" in
  now) now ;;
  hook) # called by tools/hooks; the commit does not wait for it
    { date; now; } >"$LOG" 2>&1 || {
      command -v osascript >/dev/null && osascript -e 'display notification "The update failed. Run: npm run auto status" with title "Arkush"' || true
    } ;;
  on)
    hooks="$(git config --local core.hooksPath || true)"
    if [ -n "$hooks" ] && [ "$hooks" != tools/hooks ]; then echo "This repository already uses the hooks in $hooks." >&2; exit 1; fi
    git config --local core.hooksPath tools/hooks
    # Git apps start without the shell's PATH, so remember where Node is.
    git config --local arkush.node "$(dirname "$(command -v node)")"
    echo "On: Arkush now updates itself after every commit, pull and merge."
    now ;;
  off)
    if [ "$(git config --local core.hooksPath || true)" = tools/hooks ]; then git config --local --unset core.hooksPath; fi
    echo "Off." ;;
  status)
    if [ "$(git config --local core.hooksPath || true)" = tools/hooks ]; then echo "On."; else echo "Off."; fi
    if [ -f "$LOG" ]; then tail -n 15 "$LOG"; fi ;;
  *) sed -n '2,6p' "$0" | cut -c3-; exit 1 ;;
esac
