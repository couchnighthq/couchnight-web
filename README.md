# CouchNight Web

**CouchNight web app — a fork of Silo's web client ([Silo-Server/silo-server](https://github.com/Silo-Server/silo-server), `web/`).**
CouchNight is not affiliated with or endorsed by Silo Media L.L.C.

---

Upstream keeps the web client in the `web/` directory of the Silo server
repository and has no README there; this repository is that directory split
out with its history (`git subtree split --prefix=web`). Everything below this
line describes how the split repo is kept in step with upstream.

## Branches

- `main` — pristine upstream split. Refreshed by re-running
  `git subtree split --prefix=web` on a newer upstream checkout and pushing the
  result. Never commit to it.
- `couchnight` (default) — CouchNight work, merged from `main`.

## Server-side inputs

The app reads a few files that live outside `web/` upstream (the v2 OpenAPI
document, its fixtures, a buffering-quality test vector file, and the settings
manifest). They are vendored in `vendor/silo-contracts/` at their upstream
paths; `vendor/silo-contracts/UPSTREAM_COMMIT` records the server commit.
Refresh them with:

```sh
scripts/sync-upstream-contracts.sh ~/couchnight/couchnight-server [<tag-or-commit>]
```

(any clone of `couchnighthq/couchnight-server` or `Silo-Server/silo-server`).

## Build

```sh
npm ci          # install the exact versions in package-lock.json
npm run build   # typecheck, then vite build into dist/
```

## Serving

Upstream, the Silo server embeds `dist/` and templates `index.html` at runtime
(branding title, manifest, CSP). Served on its own, the host (Caddy for
CouchNight) has to provide the page title, `site.webmanifest`, the CSP, and
proxy `/api` to the Silo server.

## Deploying to media.couchnight.net

CouchNight serves this app from Caddy at `https://media.couchnight.net`, with
`/api` proxied to Silo. On the server, from any checkout of this repo:

```sh
npm run deploy                  # publish the tip of origin/couchnight
npm run deploy -- --list        # show kept releases and which one is live
npm run deploy -- --rollback    # put the previous release back (no build)
npm run deploy -- --ref <sha>   # publish an older commit of origin/couchnight
npm run deploy -- --init        # once: take over a folder holding an older build
```

**Only merged code is published.** `scripts/deploy.sh` never builds the
checkout you run it from; its branch, uncommitted changes and untracked files
make no difference. It keeps its own clone of this repo's `origin` in
`BUILD_DIR` (default `${XDG_CACHE_HOME:-$HOME/.cache}/couchnight-deploy/src`),
and only reuses a clone it created itself. For each deploy it:

1. fetches `couchnight` and checks out `origin/couchnight` detached;
2. resets the clone and runs `git clean -fdx`;
3. hands the rest of the deploy to `origin/couchnight`'s own
   `scripts/deploy.sh` (always the tip's, even with `--ref`), run as a child
   process, so the checks that run are the merged ones. The running copy
   keeps the locks and removes them however the child ends, and passes on
   its exit code. If the tip has no compatible script, the running copy
   carries on itself;
4. runs `npm ci` and `npm run build` with a clean environment (`env -i`, a
   minimal `PATH`, `HOME`, and proxy settings only), so `VITE_*` or other
   variables exported in your shell cannot change the bundle.

`--ref` accepts only a commit sha that is an ancestor of `origin/couchnight`;
anything else is refused.

**Releases and undo.** Each build is stored as `RELEASES_DIR/<12-char sha>/`
(default `/opt/mediastack/www/couchnight-web-releases`, next to the live
folder) and then published to `DEPLOY_DIR` (default
`/opt/mediastack/www/couchnight-web`). Both folders must already exist; the
script does not create them. It keeps the newest 3 releases, plus the live
and previous ones if they are older. `--rollback` re-publishes the previous
release and swaps the two, so running it again undoes the rollback.
`--list` and `--rollback` don't need `HOME`, so they also work from cron.

**What is live.** Each release contains `version.json`, so
`https://media.couchnight.net/version.json` shows the deployed commit. Its
fields are `commit`, `shortCommit`, `commitDate`, `deployedAt` (when that
release was built and first published), `ref`, and
`"deployedBy": "couchnight-deploy"`. `RELEASES_DIR/state` (not served)
records the `live` and `previous` release ids; `--list` shows both and warns
if the served `version.json` disagrees.

**First deploy on the server.** Create the two folders empty, owned by the
user who deploys (`/opt/mediastack/www` doesn't exist yet), then run
`npm run deploy`. An empty `DEPLOY_DIR` needs no `--init`.

**Which folders it will touch.** Publishing deletes everything in `DEPLOY_DIR`
that isn't in the release, so `DEPLOY_DIR` must be empty or hold a
`version.json` with `"deployedBy": "couchnight-deploy"`. A folder that holds
an older build (for example one copied in by hand) is refused until you run
`npm run deploy -- --init` once; `--init` still requires the folder to
contain an `index.html`. The script also refuses `/`, the repo, a folder
containing the repo, and overlapping `DEPLOY_DIR`, `RELEASES_DIR` and
`BUILD_DIR`.

**One at a time.** `RELEASES_DIR/.lock` covers the releases and the live
folder. `.<name>.lock` next to `BUILD_DIR` covers the build clone from
checkout until at least the build is stored, so deploys with different
`RELEASES_DIR`s still can't share the clone. The process that takes a lock
removes it on exit, including when the deploy fails or is interrupted. A second deploy refuses rather
than waits. If a deploy was killed, the message names the pid and the
`rm -r` command that clears the stale lock.

**Publishing.** A release is synced into `DEPLOY_DIR` in three steps:
everything except `index.html`, then `index.html`, then `rsync --delete` to
remove files left from the previous build. Files are updated in place (never
a folder swap, which Caddy's read-only bind mount would not see), so no Silo
restart or Caddy reload is needed. The sync uses
`rsync -rlt --checksum --omit-dir-times --chmod=D755,F644` (not `-a`):
`--checksum` replaces a file whose content changed even when its size and
time match the live copy; files come out world-readable; and `DEPLOY_DIR`'s
own owner, group and mode are left alone.
Override the folders with `DEPLOY_DIR`, `RELEASES_DIR` and `BUILD_DIR`, for
example to try the script in scratch folders.

### Dev server against the deployed API

`npm run dev` proxies `/api` to `VITE_API_PROXY_TARGET`:

- On the server itself: `VITE_API_PROXY_TARGET=http://127.0.0.1:8090 npm run dev`
  (use `127.0.0.1`, not `localhost`, which resolves to `::1` first, while
  Silo listens on IPv4).
- Anywhere else: `VITE_API_PROXY_TARGET=https://media.couchnight.net npm run dev`.

### Caddy site block (reference)

The live Caddyfile is part of the server configuration, not this repo. The
Caddy container mounts the deploy directory read-only at `/srv/couchnight-web`
and shares a Docker network with Silo (`silo:8080`). The
`Content-Security-Policy` value is `frontendContentSecurityPolicy` from the
Silo server's `internal/server/frontend.go`; keep them in step.

```caddyfile
media.couchnight.net {
    encode zstd gzip
    header {
        Strict-Transport-Security "max-age=31536000"
        X-Content-Type-Options "nosniff"
        -Server
    }
    @silo path /api /api/*
    handle @silo {
        reverse_proxy silo:8080 {
            flush_interval -1
        }
    }
    handle {
        root * /srv/couchnight-web
        @assets path /assets/*
        handle @assets {
            @sidecar path *.br *.gz
            respond @sidecar 404
            @hit {
                file
                not path *.br *.gz
            }
            header @hit Cache-Control "public, max-age=31536000, immutable"
            file_server {
                precompressed br gzip
            }
        }
        handle {
            header {
                Cache-Control "no-cache"
                Referrer-Policy "strict-origin"
                Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' blob:; img-src 'self' blob: data: http: https:; font-src 'self' blob: data:; media-src 'self' blob: http: https:; connect-src 'self' ws: wss: http: https:; worker-src 'self' blob:; frame-src 'self' blob: https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; form-action 'self'"
            }
            try_files {path} /index.html
            file_server {
                precompressed br gzip
            }
        }
    }
}
```

- Missing files under `/assets/` return 404 rather than the app shell, so a
  stale tab that asks for an old chunk fails and reloads onto the new build.
  Direct `.br`/`.gz` requests also return 404, as with Silo.
- Every non-asset response gets the CSP and `no-cache`: Caddy's header
  matchers run before the `try_files` rewrite, so they cannot single out the
  app shell.
- Only `/api` is proxied, so Silo's built-in web UI is not reachable here.

### Silo public URL

Set `SILO_PUBLIC_URL=https://media.couchnight.net` in Silo's environment. Silo
builds invite and password-reset links, the TV sign-in address, OAuth
callbacks and the base URL it gives plugins from this value; setting it by
environment also locks it in the admin settings.

See LICENSE (AGPL-3.0-or-later), PLATFORM-EXCEPTION.md, TRADEMARK.md and
THIRD_PARTY_NOTICES.md.
