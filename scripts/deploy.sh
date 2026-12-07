#!/bin/sh
# Build the app and sync dist/ into the folder Caddy serves for
# media.couchnight.net (bind-mounted read-only into the Caddy container).
#
#   npm run deploy                      # default DEPLOY_DIR
#   DEPLOY_DIR=/some/dir npm run deploy
#
# Files are updated inside DEPLOY_DIR; the folder itself is never replaced,
# because a bind mount keeps serving the old folder if a new one is moved
# into place. Order matters:
#   1. new hashed assets (and everything else) except index.html,
#   2. index.html, so the shell only points at assets that already exist,
#   3. --delete, to drop files left from the previous build.
# No Silo restart or Caddy reload is needed: file_server reads from disk.
set -eu

DEPLOY_DIR="${DEPLOY_DIR:-/opt/mediastack/www/couchnight-web}"

if [ ! -d "$DEPLOY_DIR" ]; then
  echo "deploy: DEPLOY_DIR '$DEPLOY_DIR' does not exist; create it first" >&2
  exit 1
fi
# Resolve before leaving the caller's directory, so a relative path works.
DEPLOY_DIR="$(CDPATH= cd -P -- "$DEPLOY_DIR" && pwd -P)"

CDPATH= cd -P -- "$(dirname -- "$0")/.."

# rsync --delete empties whatever DEPLOY_DIR points at, so refuse anything
# that is not plausibly a deploy target, before building or syncing.
REPO="$(pwd -P)"
case "$DEPLOY_DIR" in
  /|"$REPO"|"$REPO"/*)
    echo "deploy: refusing DEPLOY_DIR '$DEPLOY_DIR'" >&2
    exit 1
    ;;
esac
case "$REPO/" in
  "$DEPLOY_DIR"/*)
    echo "deploy: DEPLOY_DIR '$DEPLOY_DIR' contains the repo" >&2
    exit 1
    ;;
esac
if [ -n "$(ls -A "$DEPLOY_DIR")" ] && [ ! -f "$DEPLOY_DIR/index.html" ]; then
  echo "deploy: '$DEPLOY_DIR' is not empty and has no index.html; refusing" >&2
  exit 1
fi

npm run build

if [ ! -f dist/index.html ]; then
  echo "deploy: dist/index.html is missing after the build; nothing deployed" >&2
  exit 1
fi

rsync -a --exclude /index.html dist/ "$DEPLOY_DIR/"
rsync -a dist/index.html "$DEPLOY_DIR/"
rsync -a --delete dist/ "$DEPLOY_DIR/"

echo "deploy: synced dist/ to $DEPLOY_DIR"
