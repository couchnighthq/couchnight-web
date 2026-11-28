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
pnpm install --frozen-lockfile   # pnpm 10.32.1 (see packageManager); `npx pnpm@10.32.1` works
pnpm run build                   # typecheck, then vite build into dist/
```

## Serving

Upstream, the Silo server embeds `dist/` and templates `index.html` at runtime
(branding title, manifest, CSP). Served on its own, the host (Caddy for
CouchNight) has to provide the page title, `site.webmanifest`, the CSP, and
proxy `/api` to the Silo server.

See LICENSE (AGPL-3.0-or-later), PLATFORM-EXCEPTION.md, TRADEMARK.md and
THIRD_PARTY_NOTICES.md.
