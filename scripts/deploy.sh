#!/bin/sh
# Publish merged CouchNight web code to the folder Caddy serves for
# media.couchnight.net (bind-mounted read-only into the Caddy container).
#
#   npm run deploy                      # build tip of origin/couchnight, publish
#   npm run deploy -- --ref <sha>       # build an older commit of origin/couchnight
#   npm run deploy -- --rollback        # re-publish the previous release (no build)
#   npm run deploy -- --list            # show releases and which one is live
#   npm run deploy -- --init            # first deploy into a folder this script
#                                       # did not publish (e.g. an older build)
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
# given with --ref) and cleaned with `git clean -fdx`. The rest of the deploy
# is then run by origin/couchnight's own copy of this script (the tip's, even
# with --ref, when it supports this hand-off), as a child process, so the
# checks that run are the merged ones.
# `npm ci` and `npm run build` run with a clean environment (env -i, minimal
# PATH), so variables exported in the caller's shell cannot change the bundle.
#
# Each build is stored as RELEASES_DIR/<12-char sha>/ with a version.json
# (served at /version.json; "deployedBy": "couchnight-deploy" marks folders
# this script publishes). The newest 3 releases are kept, plus the live and
# previous ones if they are older. RELEASES_DIR/state (not served) records the
# live and previous release ids; --rollback publishes the previous one and
# swaps the two, so a second --rollback undoes the first.
#
# DEPLOY_DIR must be empty or hold a version.json this script wrote, because
# publishing deletes everything else in it. To take over a folder that holds
# an older build once, pass --init (it must contain an index.html).
#
# Publishing updates files inside DEPLOY_DIR; the folder itself is never
# replaced (a bind mount keeps serving the old folder if a new one is moved
# into place), and its own owner, group, mode and times are left alone.
# Order matters:
#   1. new hashed assets (and everything else) except index.html,
#   2. index.html, so the shell only points at assets that already exist,
#   3. --delete, to drop files left from the previous build.
# No Silo restart or Caddy reload is needed: file_server reads from disk.
#
# Files are compared by checksum, so a file whose size and time match the
# live copy is still replaced when its content differs.
#
# Locks: RELEASES_DIR/.lock for the release set and live folder, and
# .<name>.lock next to BUILD_DIR for the build clone, held from checkout until
# at least the build is stored. A second deploy refuses rather than waits.
# The process that takes a lock always removes it, however the deploy ends.
#
# couchnight-deploy-protocol: 1
set -eu
umask 022
# A caller's git environment (e.g. from a hook) must not redirect git -C.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY \
  GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR GIT_NAMESPACE

KEEP=3
BRANCH=couchnight
MARKER=couchnight-deploy
PROTOCOL=1
RSYNC_PUBLISH='-rlt --checksum --omit-dir-times --chmod=D755,F644'

die() {
  echo "deploy: $*" >&2
  exit 1
}

usage() {
  sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'
}

MODE=
REF=
INIT=
set_mode() {
  [ -z "$MODE" ] || [ "$MODE" = "$1" ] || die "--$MODE and --$1 cannot be combined"
  MODE="$1"
}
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
    --rollback) set_mode rollback; shift ;;
    --list) set_mode list; shift ;;
    --init) INIT=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option '$1' (try --help)" ;;
  esac
done
MODE="${MODE:-deploy}"
[ -z "$REF" ] || [ "$MODE" = deploy ] || die "--ref cannot be combined with --$MODE"
[ -z "$INIT" ] || [ "$MODE" = deploy ] || die "--init cannot be combined with --$MODE"
if [ -n "$REF" ]; then
  case "$REF" in
    *[!0-9a-fA-F]*) die "--ref must be a commit sha, got '$REF'" ;;
  esac
  [ "${#REF}" -ge 7 ] && [ "${#REF}" -le 40 ] ||
    die "--ref must be a 7-40 character commit sha, got '$REF'"
fi

# Stage 2 = this script re-run from the build clone by stage 1 (see below).
STAGE="${CN_DEPLOY_STAGE:-1}"
case "$STAGE" in
  1|2) ;;
  *) die "bad CN_DEPLOY_STAGE '$STAGE'" ;;
esac
[ "$STAGE" = 1 ] || [ "$MODE" = deploy ] || die "stage 2 is only for a deploy"

DEPLOY_DIR="${DEPLOY_DIR:-/opt/mediastack/www/couchnight-web}"
RELEASES_DIR="${RELEASES_DIR:-$(dirname -- "$DEPLOY_DIR")/couchnight-web-releases}"
DEFAULT_BUILD=
if [ "$MODE" = deploy ] && [ -z "${BUILD_DIR:-}" ]; then
  cache="${XDG_CACHE_HOME:-}"
  if [ -z "$cache" ]; then
    [ -n "${HOME:-}" ] || die "HOME and XDG_CACHE_HOME are not set; set BUILD_DIR"
    cache="$HOME/.cache"
  fi
  BUILD_DIR="$cache/couchnight-deploy/src"
  DEFAULT_BUILD=1
fi
BUILD_DIR="${BUILD_DIR:-}"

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
if [ "$MODE" = deploy ]; then
  if [ -d "$BUILD_DIR" ]; then
    BUILD_DIR="$(resolve "$BUILD_DIR")"
  else
    [ -z "$DEFAULT_BUILD" ] || mkdir -p -- "$(dirname -- "$BUILD_DIR")"
    [ -d "$(dirname -- "$BUILD_DIR")" ] ||
      die "BUILD_DIR's parent '$(dirname -- "$BUILD_DIR")' does not exist; create it first"
    BUILD_DIR="$(resolve "$(dirname -- "$BUILD_DIR")")/$(basename -- "$BUILD_DIR")"
  fi
fi

# REPO is the checkout the deploy was started from. In stage 2 this script
# runs from a copy taken from git, so stage 1 passes the caller's repo along.
if [ "$STAGE" = 2 ]; then
  [ -n "${CN_DEPLOY_CALLER_REPO:-}" ] && [ -d "$CN_DEPLOY_CALLER_REPO" ] ||
    die "stage 2 needs CN_DEPLOY_CALLER_REPO"
  REPO="$(resolve "$CN_DEPLOY_CALLER_REPO")"
else
  REPO="$(resolve "$(dirname -- "$0")/..")"
fi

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

json_field() { # file key
  sed -n "s/^  \"$2\": \"\\(.*\\)\",\{0,1\}\$/\\1/p" "$1" 2>/dev/null
}

# A folder is ours if its version.json says this script wrote it.
is_ours() { # dir
  [ -f "$1/version.json" ] && [ "$(json_field "$1/version.json" deployedBy)" = "$MARKER" ]
}

# Publishing deletes everything in DEPLOY_DIR that is not in the release.
check_deploy_dir() {
  [ -n "$(ls -A "$DEPLOY_DIR")" ] || return 0
  is_ours "$DEPLOY_DIR" && return 0
  if [ -n "$INIT" ]; then
    [ -f "$DEPLOY_DIR/index.html" ] ||
      die "--init: '$DEPLOY_DIR' has no index.html, so it is not a web app folder; refusing"
    [ "$STAGE" = 2 ] ||
      echo "deploy: --init: taking over '$DEPLOY_DIR'; files not in the new build will be deleted"
    return 0
  fi
  die "'$DEPLOY_DIR' is not empty and was not published by this script (no version.json with \"deployedBy\": \"$MARKER\"); publishing would delete its files. If it is the CouchNight web folder, run once with --init"
}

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

STATE="$RELEASES_DIR/state"
LIVE=
PREVIOUS=
read_state() {
  LIVE=
  PREVIOUS=
  if [ -f "$STATE" ]; then
    LIVE="$(sed -n 's/^live=//p' "$STATE")"
    PREVIOUS="$(sed -n 's/^previous=//p' "$STATE")"
  fi
}

if [ "$MODE" = list ]; then
  read_state
  if is_ours "$DEPLOY_DIR"; then
    served="$(json_field "$DEPLOY_DIR/version.json" shortCommit)"
  else
    served=
  fi
  echo "releases in $RELEASES_DIR (newest first):"
  found=
  for id in $(list_releases); do
    found=1
    mark="        "
    [ "$id" = "$PREVIOUS" ] && mark="previous"
    [ "$id" = "$LIVE" ] && mark="live    "
    v="$RELEASES_DIR/$id/version.json"
    printf '  %s %s  committed %s  built %s  ref %s\n' "$mark" "$id" \
      "$(json_field "$v" commitDate)" "$(json_field "$v" deployedAt)" "$(json_field "$v" ref)"
  done
  [ -n "$found" ] || echo "  (none)"
  echo "served from $DEPLOY_DIR: ${served:-unknown (no version.json from this script)}"
  if [ -n "$LIVE" ] && [ "$served" != "$LIVE" ]; then
    echo "deploy: warning: state says '$LIVE' is live but $DEPLOY_DIR/version.json says '${served:-nothing}'" >&2
  fi
  exit 0
fi

# --- locks ----------------------------------------------------------------------
RELEASES_LOCK="$RELEASES_DIR/.lock"
BUILD_LOCK=
[ "$MODE" != deploy ] || BUILD_LOCK="$(dirname -- "$BUILD_DIR")/.$(basename -- "$BUILD_DIR").lock"
HELD_RELEASES_LOCK=
HELD_BUILD_LOCK=
INCOMING=

take_lock() { # dir what held-flag-variable
  if mkdir -- "$1" 2>/dev/null; then
    # Held from here on, so cleanup removes it even if writing info fails.
    eval "$3=1"
    now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf 'pid=%s\nstarted=%s\n' "$$" "$now" > "$1/info"
    return 0
  fi
  info="$(tr '\n' ' ' < "$1/info" 2>/dev/null || true)"
  die "another deploy is using $2 (lock '$1': ${info:-no info}). If no deploy is running (check the pid with 'ps -p <pid>'), clear it with: rm -r -- '$1'"
}
# Stage 2 works under its parent's (stage 1's) locks; stage 1 removes them.
adopt_lock() { # dir
  [ -n "${CN_DEPLOY_PARENT_PID:-}" ] && [ "$CN_DEPLOY_PARENT_PID" = "$PPID" ] &&
    [ "$(sed -n 's/^pid=//p' "$1/info" 2>/dev/null)" = "$PPID" ] ||
    die "stage 2's parent does not hold lock '$1'"
}
release_build_lock() {
  if [ -n "$HELD_BUILD_LOCK" ]; then
    rm -rf -- "$BUILD_LOCK"
    HELD_BUILD_LOCK=
  fi
}
cleanup() {
  [ -z "$INCOMING" ] || rm -rf -- "$INCOMING"
  release_build_lock
  [ -z "$HELD_RELEASES_LOCK" ] || rm -rf -- "$RELEASES_LOCK"
}

trap cleanup EXIT
trap 'exit 1' HUP INT TERM
if [ "$STAGE" = 2 ]; then
  adopt_lock "$RELEASES_LOCK"
  adopt_lock "$BUILD_LOCK"
  # Only the copy stage 1 took from origin/couchnight may run as stage 2.
  [ "$(resolve "$(dirname -- "$0")")/$(basename -- "$0")" = "$BUILD_LOCK/deploy.sh" ] ||
    die "stage 2 must run from the copy stage 1 made ('$BUILD_LOCK/deploy.sh')"
  TIP="$(git -C "$BUILD_DIR" rev-parse --verify "refs/remotes/origin/$BRANCH^{commit}")"
  git -C "$BUILD_DIR" show "$TIP:scripts/deploy.sh" | cmp -s - "$0" ||
    die "stage 2 script is not origin/$BRANCH's scripts/deploy.sh"
else
  take_lock "$RELEASES_LOCK" "RELEASES_DIR '$RELEASES_DIR'" HELD_RELEASES_LOCK
fi

# Leftovers from an interrupted deploy (we hold the lock, so none is in use).
for d in "$RELEASES_DIR"/.incoming-*; do
  [ ! -e "$d" ] || rm -rf -- "$d"
done

read_state

publish() { # release id
  src="$RELEASES_DIR/$1"
  [ -f "$src/index.html" ] || die "release '$1' has no index.html; nothing published"
  is_ours "$src" || die "release '$1' has no version.json from this script; nothing published"
  # No -a: owner/group/perms/times of DEPLOY_DIR itself are left alone.
  # shellcheck disable=SC2086
  rsync $RSYNC_PUBLISH --exclude /index.html "$src/" "$DEPLOY_DIR/"
  # shellcheck disable=SC2086
  rsync $RSYNC_PUBLISH "$src/index.html" "$DEPLOY_DIR/"
  # shellcheck disable=SC2086
  rsync $RSYNC_PUBLISH --delete "$src/" "$DEPLOY_DIR/"
}

write_state() { # live previous
  printf 'live=%s\nprevious=%s\n' "$1" "$2" > "$STATE.tmp"
  mv -f -- "$STATE.tmp" "$STATE"
}

if [ "$MODE" = rollback ]; then
  check_deploy_dir
  [ -n "$PREVIOUS" ] || die "no previous release recorded in $STATE; nothing to roll back to"
  is_release_id "$PREVIOUS" && [ -d "$RELEASES_DIR/$PREVIOUS" ] ||
    die "previous release '$PREVIOUS' is missing from $RELEASES_DIR"
  publish "$PREVIOUS"
  write_state "$PREVIOUS" "$LIVE"
  echo "deploy: rolled back to $PREVIOUS (was ${LIVE:-unknown}); live in $DEPLOY_DIR"
  exit 0
fi

check_deploy_dir

# --- stage 1: check out merged code in the dedicated clone --------------------
if [ "$STAGE" = 1 ]; then
  take_lock "$BUILD_LOCK" "BUILD_DIR '$BUILD_DIR'" HELD_BUILD_LOCK

  REMOTE="$(git -C "$REPO" remote get-url origin)" ||
    die "the repo at '$REPO' has no 'origin' remote"
  if [ -e "$BUILD_DIR" ]; then
    # Only reuse a clone this script made (marked in its own .git/config), and
    # only at its top level, because it is reset and cleaned with git clean -fdx.
    [ "$(git -C "$BUILD_DIR" rev-parse --show-toplevel 2>/dev/null || true)" = "$BUILD_DIR" ] &&
      [ "$(git -C "$BUILD_DIR" config --local --get couchnight.deployClone 2>/dev/null || true)" = true ] ||
      die "BUILD_DIR '$BUILD_DIR' exists but is not a deploy build clone; refusing to clean it"
  else
    git clone --no-checkout --branch "$BRANCH" -- "$REMOTE" "$BUILD_DIR"
    git -C "$BUILD_DIR" config --local couchnight.deployClone true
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

  git -C "$BUILD_DIR" checkout --quiet --force --detach "$SHA"
  git -C "$BUILD_DIR" reset --quiet --hard "$SHA"
  git -C "$BUILD_DIR" clean -fdxq

  # Hand the rest over to origin/couchnight's own copy of this script (the
  # tip's, whichever commit is being built), if it speaks this protocol. It
  # runs as a child, so this process keeps its traps and removes the locks
  # however the child ends. Stage 2 never hands over again.
  handoff="$BUILD_LOCK/deploy.sh"
  if git -C "$BUILD_DIR" show "$TIP:scripts/deploy.sh" > "$handoff" 2>/dev/null &&
    grep -qx "# couchnight-deploy-protocol: $PROTOCOL" "$handoff"; then
    echo "deploy: continuing with origin/$BRANCH's scripts/deploy.sh (${TIP%"${TIP#????????????}"})"
    set --
    [ -z "$INIT" ] || set -- --init
    rc=0
    env CN_DEPLOY_STAGE=2 CN_DEPLOY_PARENT_PID="$$" CN_DEPLOY_SHA="$SHA" \
      CN_DEPLOY_REF_LABEL="$REF_LABEL" CN_DEPLOY_CALLER_REPO="$REPO" \
      DEPLOY_DIR="$DEPLOY_DIR" RELEASES_DIR="$RELEASES_DIR" BUILD_DIR="$BUILD_DIR" \
      sh "$handoff" "$@" || rc=$?
    exit "$rc"
  fi
  rm -f -- "$handoff"
  echo "deploy: origin/$BRANCH has no compatible scripts/deploy.sh; using this one"
else
  SHA="${CN_DEPLOY_SHA:-}"
  REF_LABEL="${CN_DEPLOY_REF_LABEL:-}"
  [ -n "$SHA" ] && [ -n "$REF_LABEL" ] || die "stage 2 needs CN_DEPLOY_SHA and CN_DEPLOY_REF_LABEL"
  [ "$(git -C "$BUILD_DIR" rev-parse HEAD)" = "$SHA" ] ||
    die "build clone is not at $SHA"
  git -C "$BUILD_DIR" merge-base --is-ancestor "$SHA" "$TIP" ||
    die "$SHA is not on origin/$BRANCH (not an ancestor of $TIP); refusing"
  [ -z "$(git -C "$BUILD_DIR" status --porcelain --ignored)" ] ||
    die "build clone is not clean"
fi
ID="$(printf '%s' "$SHA" | cut -c1-12)"

# --- build with a clean environment -------------------------------------------
# Minimal PATH: where node and npm live (skipping any node_modules/.bin that
# `npm run` put on PATH), plus the system directories.
find_bin() { # name
  old_ifs="$IFS"
  IFS=:
  for d in $PATH; do
    case "$d" in
      ''|*/node_modules|*/node_modules/*) continue ;;
    esac
    if [ -x "$d/$1" ]; then
      IFS="$old_ifs"
      echo "$d"
      return 0
    fi
  done
  IFS="$old_ifs"
  die "'$1' not found on PATH"
}
BUILD_PATH="$(find_bin npm):$(find_bin node):/usr/local/bin:/usr/bin:/bin"
BUILD_HOME="${HOME:-$(dirname -- "$BUILD_DIR")}"
clean_env() {
  env -i PATH="$BUILD_PATH" HOME="$BUILD_HOME" LANG=C.UTF-8 \
    ${http_proxy:+"http_proxy=$http_proxy"} \
    ${https_proxy:+"https_proxy=$https_proxy"} \
    ${no_proxy:+"no_proxy=$no_proxy"} \
    ${HTTP_PROXY:+"HTTP_PROXY=$HTTP_PROXY"} \
    ${HTTPS_PROXY:+"HTTPS_PROXY=$HTTPS_PROXY"} \
    ${NO_PROXY:+"NO_PROXY=$NO_PROXY"} \
    "$@"
}
echo "deploy: building $ID ($REF_LABEL) in $BUILD_DIR"
(
  CDPATH='' cd -P -- "$BUILD_DIR"
  clean_env npm ci
  clean_env npm run build
)
[ -f "$BUILD_DIR/dist/index.html" ] ||
  die "dist/index.html is missing after the build; nothing deployed"

# --- store the release ----------------------------------------------------------
INCOMING="$RELEASES_DIR/.incoming-$ID"
mkdir -- "$INCOMING"
rsync -rlt --chmod=D755,F644 "$BUILD_DIR/dist/" "$INCOMING/"
cat > "$INCOMING/version.json" <<EOF
{
  "commit": "$SHA",
  "shortCommit": "$ID",
  "commitDate": "$(git -C "$BUILD_DIR" show -s --format=%cI "$SHA")",
  "deployedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "ref": "$REF_LABEL",
  "deployedBy": "$MARKER"
}
EOF
chmod 644 "$INCOMING/version.json"
rm -rf -- "${RELEASES_DIR:?}/$ID"
mv -- "$INCOMING" "$RELEASES_DIR/$ID"
INCOMING=
touch -- "$RELEASES_DIR/$ID"
# The build clone is free again; the release lock is held until the end.
release_build_lock

publish "$ID"
if [ "$ID" = "$LIVE" ]; then
  write_state "$ID" "$PREVIOUS"
else
  write_state "$ID" "$LIVE"
  PREVIOUS="$LIVE"
fi
LIVE="$ID"

# --- prune: keep the newest $KEEP, plus live and previous if older ------------
n=0
for id in $(list_releases); do
  n=$((n + 1))
  [ "$n" -le "$KEEP" ] && continue
  [ "$id" = "$LIVE" ] || [ "$id" = "$PREVIOUS" ] && continue
  rm -rf -- "${RELEASES_DIR:?}/$id"
  echo "deploy: pruned old release $id"
done

echo "deploy: published $ID ($REF_LABEL) to $DEPLOY_DIR"
