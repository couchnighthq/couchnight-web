# Changes from upstream

Upstream is the `web/` directory of
[Silo-Server/silo-server](https://github.com/Silo-Server/silo-server), split out
with `git subtree split --prefix=web` (branch `main` here). This file lists
every upstream file CouchNight modifies or adds on `couchnight`, one line each.
Check it on every upstream merge.

## Repository split (commits on `couchnight`)

Added:

- `LICENSE`, `PLATFORM-EXCEPTION.md`, `TRADEMARK.md`, `THIRD_PARTY_NOTICES.md` — copied unchanged from the server repo root; the split loses them.
- `.gitignore` — the `web/` entries of the server repo's root `.gitignore`.
- `scripts/sync-upstream-contracts.sh` — copies the server-side inputs below into `vendor/silo-contracts/` from a server checkout and ref.
- `vendor/silo-contracts/` — vendored server inputs at their upstream paths; `UPSTREAM_COMMIT` names the source commit:
  - `contracts/api/v2/openapi.json`
  - `contracts/api/v2/fixtures/` (whole directory)
  - `docs/design/schemas/buffering-quality/v1/vectors.json`
  - `contracts/settings/v1/manifest.json`, `contracts/settings/v1/conformance.json` (inputs of the generated `src/lib/settingsContract.ts` and `src/lib/settingsConformance.json`; refresh those with `make settings-bindings` in the server repo and copy them over)

Modified (path references only; each relative `../contracts/...` or `../docs/...` import that left `web/` drops one `../` and gains `vendor/silo-contracts/`):

- `scripts/generate-apiv2.mjs` — reads `vendor/silo-contracts/contracts/api/v2/openapi.json` instead of `../contracts/api/v2/openapi.json`.
- `src/api/v2/admin-marker-history.test.ts` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/api/v2/request.deadline.test.ts` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/api/v2/request.test.ts` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/components/AdminUserPasswordResetDialog.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/components/collections/admin/GroupsBoard.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/hooks/AuthProvider.sessionRestore.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/hooks/queries/admin/catalogTransfer.v2.test.ts` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/hooks/queries/authCore.v2.test.ts` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/hooks/queries/catalogPaging.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/hooks/queries/collectionScope.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/hooks/queries/people.photoRefresh.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/hooks/queries/settingsContractFixtures.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/hooks/queries/settingValues.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/hooks/useAuth.bootRestore.test.ts` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/pages/Catalog.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/pages/CollectionEditorPage.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/pages/ForgotPassword.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/pages/InviteClaim.v2.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/pages/PasswordReset.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/player/buffering-quality.test.ts` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/player/probe-meter.test.ts` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/test/fixtures/collectionAnswers.ts` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/test/signedInBoot.test.tsx` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/test/v2Recorder.test.ts` — fixture/vector import paths point into `vendor/silo-contracts/`.
- `src/test/v2Recorder.ts` — fixture/vector import paths point into `vendor/silo-contracts/`.

## Rename pass 1 (product name → CouchNight)

Added:

- `README.md` — CouchNight header; upstream `web/` has no README.
- `CHANGES-FROM-UPSTREAM.md` — this file.
- `BRANDING-ASSETS.md` — inventory of Silo-branded assets still shipped.

Modified:

- `index.html` — `<title>` Silo → CouchNight (the Silo server rewrites this at runtime; a standalone host does not).
- `public/site.webmanifest` — `name` and `short_name` Silo → CouchNight.
- `public/sw.js` — fallback push-notification title Silo → CouchNight (used when a payload has no title).
- `src/player/hooks/usePlaybackSession.test.ts` — one expected English string follows the `web.player.error.serverUnreachable` rename.
- `src/lib/documentTitle.ts` — `PRODUCT_NAME` string (tab title when the server sets no name) Silo → CouchNight; the identifier is unchanged.
- `src/locales/*.json` (all 41 catalogs) — "Silo" → "CouchNight" in six messages that name this app rather than the server: `web.settings.layout.subtitle`, `web.settings.interface.menuDescription`, `web.settings.notifications.push.description`, `web.player.connection.lostDetail`, `web.player.error.connectionLost.message`, `web.player.error.serverUnreachable`. Inflected forms were adjusted by hand in `fi`, `hu`, `ko` and the `en-XA` pseudo-locale. These catalogs are generated from silo-translations (`scripts/sync-translations` in the server repo): the next sync overwrites them unless the same change lands in couchnight-translations.
