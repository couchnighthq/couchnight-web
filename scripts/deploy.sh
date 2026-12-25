#!/bin/sh
# Publish merged CouchNight web code to the folder Caddy serves for
# media.couchnight.net (bind-mounted read-only into the Caddy container).
#
#   npm run deploy                      # build tip of origin/couchnight, publish
#   npm run deploy -- --ref <sha>       # build an older commit of origin/couchnight
#   npm run deploy -- --rollback        # re-publish the previous release (no build)
#   npm run deploy -- --list            # show releases and which one is live
#
# Environment (all optional):
#   DEPLOY_DIR    live folder Caddy serves; must exist
#                 (default /opt/mediastack/www/couchnight-web)
#   RELEASES_DIR  where builds are kept, one folder per commit; must exist
#                 (default: DEPLOY_DIR's sibling couchnight-web-releases)
#   BUILD_DIR     dedicated clean clone used for builds; created if missing
#                 (default ${XDG_CACHE_HOME:-$HOME/.cache}/couchnight-deploy/src)
#                 a custom BUILD_DIR's parent must already exist
#
# What gets built never comes from the caller's checkout: BUILD_DIR is a
# clone of this repo's `origin`, reset to origin/couchnight (or an ancestor
# given with --ref) and cleaned with `git clean -fdx` before `npm ci` and
# `npm run build`. Each build is stored as RELEASES_DIR/<12-char sha>/ with a
# version.json (served at /version.json). The newest 3 releases are kept, and
# the live and previous releases are never pruned.
#
# RELEASES_DIR/state (not served) records the live and previous release ids.
# --rollback publishes the previous one and swaps the two, so a second
# --rollback undoes the first.
#
# Publishing updates files inside DEPLOY_DIR; the folder itself is never
# replaced, because a bind mount keeps serving the old folder if a new one is
# moved into place. Order matters:
#   1. new hashed assets (and everything else) except index.html,
#   2. index.html, so the shell only points at assets that already exist,
#   3. --delete, to drop files left from the previous build.
# No Silo restart or Caddy reload is needed: file_server reads from disk.
set -eu

KEEP=3
BRANCH=couchnight

die() {
  echo "deploy: $*" >&2
  exit 1
}

usage() {
  sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'
}

MODE=deploy
REF=
while [ $# -gt 0 ]; do
  case "$1" in
    --ref)
      [ $# -ge 2 ] || die "--ref needs a commit sha"
      REF="$2"
      shift 2
      ;;
    --ref=*)
      REF="${1#--ref=}"
      shift
      ;;
    --rollback) MODE=rollback; shift ;;
    --list) MODE=list; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option '$1' (try --help)" ;;
  esac
done
if [ -n "$REF" ]; then
  [ "$MODE" = deploy ] || die "--ref cannot be combined with --$MODE"
  case "$REF" in
    *[!0-9a-fA-F]*) die "--ref must be a commit sha, got '$REF'" ;;
  esac
  [ "${#REF}" -ge 7 ] && [ "${#REF}" -le 40 ] ||
    die "--ref must be a 7-40 character commit sha, got '$REF'"
fi

DEPLOY_DIR="${DEPLOY_DIR:-/opt/mediastack/www/couchnight-web}"
RELEASES_DIR="${RELEASES_DIR:-$(dirname -- "$DEPLOY_DIR")/couchnight-web-releases}"
DEFAULT_BUILD_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/couchnight-deploy/src"
BUILD_DIR="${BUILD_DIR:-$DEFAULT_BUILD_DIR}"

# Resolve an existing directory to an absolute physical path, relative to the
# caller's directory, without CDPATH redirecting it.
resolve() {
  CDPATH='' cd -P -- "$1" && pwd -P
}

[ -d "$DEPLOY_DIR" ] || die "DEPLOY_DIR '$DEPLOY_DIR' does not exist; create it first"
[ -d "$RELEASES_DIR" ] || die "RELEASES_DIR '$RELEASES_DIR' does not exist; create it first"
DEPLOY_DIR="$(resolve "$DEPLOY_DIR")"
RELEASES_DIR="$(resolve "$RELEASES_DIR")"
# BUILD_DIR may not exist yet: resolve its parent instead. Only the default
# parent (in the user's cache) is created; a custom BUILD_DIR's parent must
# already exist.
if [ -d "$BUILD_DIR" ]; then
  BUILD_DIR="$(resolve "$BUILD_DIR")"
elif [ "$MODE" = deploy ]; then
  if [ "$BUILD_DIR" = "$DEFAULT_BUILD_DIR" ]; then
    mkdir -p -- "$(dirname -- "$BUILD_DIR")"
  fi
  [ -d "$(dirname -- "$BUILD_DIR")" ] ||
    die "BUILD_DIR's parent '$(dirname -- "$BUILD_DIR")' does not exist; create it first"
  BUILD_DIR="$(resolve "$(dirname -- "$BUILD_DIR")")/$(basename -- "$BUILD_DIR")"
fi

REPO="$(resolve "$(dirname -- "$0")/..")"

# rsync --delete empties DEPLOY_DIR and pruning/cleaning removes files in
# RELEASES_DIR and BUILD_DIR, so refuse anything that is not plausibly one of
# them before building or syncing.
refuse_unsafe() { # name dir
  case "$2" in
    /|"$REPO"|"$REPO"/*) die "refusing $1 '$2'" ;;
  esac
  case "$REPO/" in
    "$2"/*) die "$1 '$2' contains the repo" ;;
  esac
}
refuse_overlap() { # nameA dirA nameB dirB
  case "$2/" in
    "$4"/*) die "$1 '$2' and $3 '$4' overlap; use separate folders" ;;
  esac
  case "$4/" in
    "$2"/*) die "$1 '$2' and $3 '$4' overlap; use separate folders" ;;
  esac
}
refuse_unsafe DEPLOY_DIR "$DEPLOY_DIR"
refuse_unsafe RELEASES_DIR "$RELEASES_DIR"
refuse_overlap DEPLOY_DIR "$DEPLOY_DIR" RELEASES_DIR "$RELEASES_DIR"
if [ "$MODE" = deploy ]; then
  refuse_unsafe BUILD_DIR "$BUILD_DIR"
  refuse_overlap BUILD_DIR "$BUILD_DIR" DEPLOY_DIR "$DEPLOY_DIR"
  refuse_overlap BUILD_DIR "$BUILD_DIR" RELEASES_DIR "$RELEASES_DIR"
fi
if [ -n "$(ls -A "$DEPLOY_DIR")" ] && [ ! -f "$DEPLOY_DIR/index.html" ]; then
  die "'$DEPLOY_DIR' is not empty and has no index.html; refusing"
fi

STATE="$RELEASES_DIR/state"
LIVE=
PREVIOUS=
if [ -f "$STATE" ]; then
  LIVE="$(sed -n 's/^live=//p' "$STATE")"
  PREVIOUS="$(sed -n 's/^previous=//p' "$STATE")"
fi

is_release_id() {
  case "$1" in
    ''|*[!0-9a-f]*) return 1 ;;
  esac
  [ "${#1}" -eq 12 ]
}

# Release ids, newest first (by folder mtime, set when the release is built).
list_releases() {
  set -f
  # ls -t gives the mtime order; every name is checked by is_release_id.
  # shellcheck disable=SC2045
  for d in $(ls -1t -- "$RELEASES_DIR"); do
    is_release_id "$d" && [ -d "$RELEASES_DIR/$d" ] && echo "$d"
  done
  set +f
}

json_field() { # file key
  sed -n "s/^  \"$2\": \"\\(.*\\)\",\{0,1\}\$/\\1/p" "$1" 2>/dev/null
}

if [ "$MODE" = list ]; then
  served=
  [ -f "$DEPLOY_DIR/version.json" ] && served="$(json_field "$DEPLOY_DIR/version.json" shortCommit)"
  echo "releases in $RELEASES_DIR (newest first):"
  found=
  for id in $(list_releases); do
    found=1
    mark="        "
    [ "$id" = "$PREVIOUS" ] && mark="previous"
    [ "$id" = "$LIVE" ] && mark="live    "
    v="$RELEASES_DIR/$id/version.json"
    printf '  %s %s  commit %s  deployed %s  ref %s\n' "$mark" "$id" \
      "$(json_field "$v" commitDate)" "$(json_field "$v" deployedAt)" "$(json_field "$v" ref)"
  done
  [ -n "$found" ] || echo "  (none)"
  echo "served from $DEPLOY_DIR: ${served:-unknown (no version.json)}"
  if [ -n "$LIVE" ] && [ "$served" != "$LIVE" ]; then
    echo "deploy: warning: state says '$LIVE' is live but $DEPLOY_DIR/version.json says '${served:-nothing}'" >&2
  fi
  exit 0
fi

# One deploy or rollback at a time.
LOCK="$RELEASES_DIR/.lock"
mkdir -- "$LOCK" 2>/dev/null ||
  die "another deploy is running (remove '$LOCK' if it is stale)"
INCOMING=
cleanup() {
  [ -z "$INCOMING" ] || rm -rf -- "$INCOMING"
  rmdir -- "$LOCK" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

publish() { # release id
  src="$RELEASES_DIR/$1"
  [ -f "$src/index.html" ] || die "release '$1' has no index.html; nothing published"
  rsync -a --exclude /index.html "$src/" "$DEPLOY_DIR/"
  rsync -a "$src/index.html" "$DEPLOY_DIR/"
  rsync -a --delete "$src/" "$DEPLOY_DIR/"
}

write_state() { # live previous
  printf 'live=%s\nprevious=%s\n' "$1" "$2" > "$STATE.tmp"
  mv -f -- "$STATE.tmp" "$STATE"
}

if [ "$MODE" = rollback ]; then
  [ -n "$PREVIOUS" ] || die "no previous release recorded in $STATE; nothing to roll back to"
  is_release_id "$PREVIOUS" && [ -d "$RELEASES_DIR/$PREVIOUS" ] ||
    die "previous release '$PREVIOUS' is missing from $RELEASES_DIR"
  publish "$PREVIOUS"
  write_state "$PREVIOUS" "$LIVE"
  echo "deploy: rolled back to $PREVIOUS (was ${LIVE:-unknown}); live in $DEPLOY_DIR"
  exit 0
fi

# --- build merged code in the dedicated clone ---------------------------------
REMOTE="$(git -C "$REPO" remote get-url origin)" ||
  die "the repo at '$REPO' has no 'origin' remote"

if [ -e "$BUILD_DIR" ]; then
  # Only reuse a clone this script made (marked in its .git/config), and only
  # at its top level, because it is reset and cleaned with git clean -fdx.
  [ "$(git -C "$BUILD_DIR" rev-parse --show-toplevel 2>/dev/null || true)" = "$BUILD_DIR" ] &&
    [ "$(git -C "$BUILD_DIR" config --get couchnight.deployClone 2>/dev/null || true)" = true ] ||
    die "BUILD_DIR '$BUILD_DIR' exists but is not a deploy build clone; refusing to clean it"
else
  git clone --no-checkout --branch "$BRANCH" -- "$REMOTE" "$BUILD_DIR"
  git -C "$BUILD_DIR" config couchnight.deployClone true
fi
git -C "$BUILD_DIR" remote set-url origin "$REMOTE"
git -C "$BUILD_DIR" fetch --prune origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH"

TIP="$(git -C "$BUILD_DIR" rev-parse --verify "refs/remotes/origin/$BRANCH^{commit}")"
if [ -n "$REF" ]; then
  SHA="$(git -C "$BUILD_DIR" rev-parse --verify --quiet "$REF^{commit}")" ||
    die "--ref '$REF' is not a commit on origin/$BRANCH"
  git -C "$BUILD_DIR" merge-base --is-ancestor "$SHA" "$TIP" ||
    die "--ref '$REF' is not on origin/$BRANCH (not an ancestor of $TIP); refusing"
  REF_LABEL="$REF"
else
  SHA="$TIP"
  REF_LABEL="origin/$BRANCH"
fi
ID="$(printf '%s' "$SHA" | cut -c1-12)"

git -C "$BUILD_DIR" checkout --quiet --force --detach "$SHA"
git -C "$BUILD_DIR" reset --quiet --hard "$SHA"
git -C "$BUILD_DIR" clean -fdxq
echo "deploy: building $ID ($REF_LABEL) in $BUILD_DIR"
(
  CDPATH='' cd -P -- "$BUILD_DIR"
  npm ci
  npm run build
)
[ -f "$BUILD_DIR/dist/index.html" ] ||
  die "dist/index.html is missing after the build; nothing deployed"

# --- store the release ----------------------------------------------------------
INCOMING="$RELEASES_DIR/.incoming-$ID"
rm -rf -- "$INCOMING"
mkdir -- "$INCOMING"
rsync -a "$BUILD_DIR/dist/" "$INCOMING/"
cat > "$INCOMING/version.json" <<EOF
{
  "commit": "$SHA",
  "shortCommit": "$ID",
  "commitDate": "$(git -C "$BUILD_DIR" show -s --format=%cI "$SHA")",
  "deployedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "ref": "$REF_LABEL"
}
EOF
rm -rf -- "${RELEASES_DIR:?}/$ID"
mv -- "$INCOMING" "$RELEASES_DIR/$ID"
INCOMING=
touch -- "$RELEASES_DIR/$ID"

publish "$ID"
if [ "$ID" = "$LIVE" ]; then
  write_state "$ID" "$PREVIOUS"
else
  write_state "$ID" "$LIVE"
  PREVIOUS="$LIVE"
fi
LIVE="$ID"

# --- prune: keep the newest $KEEP, never the live or previous one -------------
n=0
for id in $(list_releases); do
  n=$((n + 1))
  [ "$n" -le "$KEEP" ] && continue
  [ "$id" = "$LIVE" ] || [ "$id" = "$PREVIOUS" ] && continue
  rm -rf -- "${RELEASES_DIR:?}/$id"
  echo "deploy: pruned old release $id"
done

echo "deploy: published $ID ($REF_LABEL) to $DEPLOY_DIR"
