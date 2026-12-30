#!/usr/bin/env bash
# Scaffolds a BUSY Bar JS app with busy-tools and adds the shared kit.
# usage: kit/new-app.sh <dir-name> <app-id> "<Name>" "<description>"
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$1"; ID="$2"; NAME="$3"; DESC="$4"
cd "$ROOT"
if [ ! -d "$DIR" ]; then
  npm create @busy-app/app@latest "$DIR" -- --author "${AUTHOR:-$(git config user.name)}" --id "$ID" --name "$NAME" --description "$DESC" --api-version 27.12.0 --no-git >/dev/null
  # The template's main.ts uses the busy-lib client; start from the kit instead.
  cp "$ROOT/kit/template/main.ts" "$DIR/src/main.ts"
  # The generated AGENTS.md describes the template's helpers; point it at the kit.
  sed -i '' \
    -e 's#send the elements with `device.DisplayDraw({ application_name: APP, priority: 50, elements })`#or use the kit: `Screen` + `Frame` from `@shared/screen` / `@shared/frame` (see ../kit/README.md)#' \
    -e 's#Read them with `loadValues()` from `@shared/settings` and fall back to the defaults in code when it returns `null`; persist with `saveValues()`.#Read them with `loadSettings(APP, DEFAULTS)` from `@shared/settings` (apps can read settings, not write them).#' \
    "$DIR/AGENTS.md"
fi
cp "$ROOT"/kit/shared/*.ts "$DIR/shared/"
grep -q "^.emu" "$DIR/.gitignore" 2>/dev/null || printf '\n.emu/\n' >> "$DIR/.gitignore"
echo "scaffolded $DIR ($ID)"
