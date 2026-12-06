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
- `src/locales/*.json`, `src/locales/keys.ts` — superseded in pass 2: the pass-1 hand edits were dropped and the catalogs are now generated from couchnight-translations (see below).

## Rename pass 2 (owner decisions: CouchNight everywhere)

Added:

- `scripts/sync-translations` — vendored from the server repo's `scripts/sync-translations` (= silo-translations `tools/sync-translations.sh`). Differences, all marked `CouchNight`: `REPO` is `couchnighthq/couchnight-translations`, and web outputs install at `src/locales/` instead of `web/src/locales/` because this repo's root is upstream's `web/`. Regenerate with `scripts/sync-translations --local ~/couchnight/couchnight-translations` (first run also passed `--platform web`).
- `.silo-translations` — sync pin (`platform=web`, `version=local-<commit>` of couchnight-translations, `sha256=-`). Upstream keeps it at the server repo root.
- `.silo-translations-files` — the generated file list the sync uses to prune dropped languages.

Modified:

- `src/locales/*.json` (41 catalogs), `src/locales/keys.ts` — regenerated from couchnight-translations `feat/cue-settings-strings` (e1af402), which adds the `web.cue.*` strings of couchnight-translations#3 and the `web.admin.plugins.configForm.options*` strings of couchnight-translations#4 to `rename/pass1` (260a5d0); replaces the pass-1 hand edits. Never edit by hand; change couchnight-translations and re-run the sync. Re-run the sync from couchnight-translations `couchnight` once #3 and #4 merge.
- `src/contexts/BrandingProvider.tsx` — `DEFAULT_SERVER_NAME` (server name shown when the server sets none) Silo → CouchNight.
- `src/pages/admin-settings/GeneralSettings.tsx` — `DEFAULT_SERVER_NAME` (server-name placeholder) Silo → CouchNight.
- `src/pages/SetupWizard.tsx` — setup wizard wordmark text Silo → CouchNight (logo component unchanged).
- `src/pages/setup-wizard/steps/ServerStep.tsx` — server-name example hint Silo → CouchNight.
- `src/pages/admin-settings/EmailSettings.tsx` — email "from name" example hint Silo → CouchNight.
- `src/api/v2/request.ts` — `X-Silo-Client` header value `Silo Web` → `CouchNight Web` (header name kept).
- `src/api/v2/request.test.ts` — expects the new `X-Silo-Client` value.
- `src/lib/plexAuth.ts` — `X-Plex-Product` Silo → CouchNight, `X-Plex-Device-Name` `Silo Web` → `CouchNight Web` (what Plex shows for the history-import sign-in).
- `src/lib/loginSessionDevice.ts` — sessions list labels a CouchNight (or Silo) app user agent "CouchNight app" instead of "Silo app".
- `src/player/hooks/useSubtitleTracks.ts` — label of the programmatic subtitle text track (visible in some browsers' native caption menus) Silo → CouchNight.

Unchanged on purpose:

- Diagnostics: the web app sends no crash/diagnostic reports to Silo's hosted service; Admin → Client Diagnostics only reads reports that clients upload to the admin's own server. Nothing to switch off.
- Source-code / AGPL links: the web app has none of its own (plugin "Source code" links point at each plugin's repository).
- `PUSH_RELAY_TITLE` "Silo Push Relay", `https://push.siloserver.org` and `PUSH_RELAY_SOURCE_URL` (Silo's own hosted service); `X-Silo-*` header names, `siloserver.org/cap/silo`, problem-type URLs, `silo-*` storage keys, code identifiers.
- `src/lib/settingsContract.ts` — generated from the server's settings manifest; its English descriptions still say Silo but the UI shows the catalog strings (`settingsManifest.*`).


## Branding pass (Silo artwork → CouchNight artwork)

Contents replaced at the same paths (same size and colour mode); sources in `~/couchnight/brand/generated/`.

- `public/favicon.ico` — CouchNight favicon (16/32/48).
- `public/apple-touch-icon.png` — CouchNight icon 180×180.
- `public/web-app-icon-192.png`, `public/web-app-icon-512.png` — CouchNight full-bleed icon.
- `public/maskable-icon-512.png` — CouchNight maskable icon (mark inside the safe zone).
- `public/silo-icon-1024.png` — default mark → CouchNight icon master (file name kept).
- `public/silo-wordmark-sidebar.png` — default wordmark → CouchNight two-tone wordmark (file name kept).
- `public/notification-badge-96.png` — new file: white play silhouette for the notification badge.
- `public/sw.js` — notification `badge` → `/notification-badge-96.png` (was the full-colour app icon).
- `public/site.webmanifest` — `theme_color` / `background_color` Silo blue `#1718c9` → CouchNight Indigo `#1D1238`.
- `package.json` — package manager pnpm → npm: dropped `packageManager` and the `pnpm` block; its security `overrides` moved to npm's top-level `overrides`.
- `pnpm-lock.yaml` — deleted; `package-lock.json` replaces it. On upstream sync, keep it deleted and run `npm install` to pick up upstream's package changes.
- `README.md`, `.prettierignore`, `.gitignore`, `scripts/check-bundle-budget.mjs`, `src/app.css`, `wasm/audio-decoders/README.md` — pnpm commands in docs and comments → npm.

## Live choices for plugin settings (couchnight-web#10)

Modified:

- `src/components/admin/plugins/PluginConfigForm.tsx` — fetches live options for fields with `x-couchnight-options-route` and refreshes them after a save.
- `src/components/admin/plugins/schemaFormUtils.ts` — reads `x-couchnight-options-route` from `json_schema`.
- `src/components/admin/plugins/PluginDetailSections.tsx` — passes the installation id the live options call needs.

Added (CouchNight-only, no upstream counterpart): `src/api/adminPluginFieldOptions.ts`, `src/hooks/queries/admin/pluginFieldOptions.ts`, `src/components/admin/plugins/LiveFieldOptions.tsx` and their tests.

### For plugin authors: `x-couchnight-options-route`

A plugin can give a text setting a dropdown of live choices in CouchNight web. In the settings entry's `json_schema`, add the keyword to a `string` property:

```json
"model": { "type": "string", "title": "Model", "x-couchnight-options-route": "/v1/admin/models" }
```

- The value is a route of the same plugin. It must start with `/` and hold only letters, digits and `-._~/`, with no `..` or `//`. CouchNight web ignores any other value.
- CouchNight web calls `GET /api/v2/plugin-content/plugins/{installation_id}<route>` as the signed-in admin and does not follow a redirect. Declare the route for admins only.
- The route answers JSON: `{"success": true, "message": "", "options": [{"value": "llama3", "label": "Llama 3"}]}`. An empty `label` shows the value; a repeated `value` keeps its first option.
- `"success": false`, or `"success": true` with no options, makes the field a text box. The form shows the plugin's `message` under it, or a general reason when `message` is empty. Any other answer, an error status, or no answer within 15 seconds gives the general reason.
- The form asks again after any plugin admin change, such as a settings save. Silo restarts the plugin before the save answers, so the route sees the saved settings.
- The keyword works on a plain text field only. A secret, multi-line or select field, or a field the environment manages, ignores it. Silo's own web app ignores it and keeps a text box.
