# Branding assets

Silo-branded assets this repository still ships. Rename pass 1 changed text
only; the branding pass (below) replaced the artwork. `public/NOTICE` (upstream) states that
Silo's logo, wordmark and app icons are trademarks of Silo Media L.L.C., are
not covered by the AGPL, and must be removed or replaced in a fork before it
is redistributed. Replace every row marked **Silo brand** before CouchNight is
deployed publicly.

## Icons and logos (`public/`)

Branding pass (2026-11-27): every Silo icon/logo slot now carries CouchNight
artwork, same path, file name, pixel size and colour mode as before. Refreshed
2026-12-21 with the "Projectionist head" mark from couchnight-brand
`dist/assets` (the source names in the table are paths there).

| Path | What it is | Used by | Status |
| --- | --- | --- | --- |
| `public/favicon.ico` | Favicon, 16/32/48 ICO | `index.html` `<link rel="icon">`; `src/contexts/BrandingProvider.tsx` fallback | **Done** (`web/favicon.ico`) |
| `public/apple-touch-icon.png` | App icon, 180×180 RGB | `index.html` `<link rel="apple-touch-icon">` | **Done** (`web/apple-touch-icon.png`) |
| `public/web-app-icon-192.png` | PWA icon, 192×192 RGB | `public/site.webmanifest`; `public/sw.js` default notification icon | **Done** (full-bleed `icon-master-1024` resized) |
| `public/web-app-icon-512.png` | PWA icon, 512×512 RGB | `public/site.webmanifest` | **Done** (full-bleed `icon-master-1024` resized) |
| `public/maskable-icon-512.png` | Maskable PWA icon, 512×512 RGB | `public/site.webmanifest` (`purpose: maskable`) | **Done** (`web/icon-maskable-512.png`) |
| `public/notification-badge-96.png` | NEW: notification badge, white mark silhouette on transparent, 96×96 | `public/sw.js` `badge` (was the full-colour 192 icon) | **Done** (`common/mark-silhouette-white.png`, 82% of 96 px) |
| `public/silo-icon-1024.png` | Default mark, 1024×1024 RGB | `src/components/SiloBrand.tsx`, `brandingAssetSpecs.ts` | **Done** (`common/icon-master-1024.png`; file name kept) |
| `public/silo-wordmark-sidebar.png` | Default wordmark, 532×144 RGBA (for dark surfaces) | `SiloBrand.tsx` (sidebar, admin sidebar, setup wizard, layout), `brandingAssetSpecs.ts` | **Done** (`web/nav-lockup-400h.png`: mark + one-colour cream wordmark, fitted to 532×144; file name kept) |
| `public/NOTICE` | Silo brand-asset notice | — | **Pending owner decision**: no Silo artwork remains in `public/`; kept unchanged (notice files are not removed by agents). |
| Social / OG image | — | not shipped: `index.html` has no `og:`/`twitter:` tags | **N/A** (`web/og-image-1200x630.png` is available if tags are added) |

The server can override the wordmark, mark, favicon and login background at
runtime (Admin › Appearance, served from `/theme/branding`); the files above
are what shows when it does not.

## Theme and colour

| Location | What it is |
| --- | --- |
| `public/site.webmanifest` `theme_color` / `background_color` | **Done**: Silo blue `#1718c9` → CouchNight Indigo `#1D1238` (PWA splash and title bar). |
| `index.html` `data-theme="midnight-cinema"` | Default theme name. |
| `src/app.css` (`[data-theme="midnight-cinema"]` and the token blocks around it) | Theme palette ("Cinema Dark" surfaces); the accent can be overridden by the server's branding accent colour (`src/lib/accentColor.ts`). |
| `src/themeBoot.js` | Applies the cached theme before first paint (no brand imagery; `silo-ui-*` storage keys are identifiers, kept). |

## Other artwork (probably not brand assets, listed for review)

| Path | What it is |
| --- | --- |
| `public/images/collection-templates/` (107 JPEGs, ~43 MB) | Silo-generated collection poster artwork (see THIRD_PARTY_NOTICES.md). No Silo logo checked; review whether they carry Silo styling. |
| `assets-source/collection-templates/raw/` (~220 MB) | Source images for the posters above. |
| `public/profile-avatars/avatar-1.svg` … `avatar-8.svg` | Default profile avatars (generic illustrations). |
| `src/assets/tmdb/tmdb-logo.svg` | TMDB attribution logo (third-party, required attribution; not Silo). |
