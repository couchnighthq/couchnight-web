# Branding assets

Silo-branded assets this repository still ships. Rename pass 1 changes text
only; nothing here has been replaced. `public/NOTICE` (upstream) states that
Silo's logo, wordmark and app icons are trademarks of Silo Media L.L.C., are
not covered by the AGPL, and must be removed or replaced in a fork before it
is redistributed. Replace every row marked **Silo brand** before CouchNight is
deployed publicly.

## Icons and logos (`public/`)

| Path | What it is | Used by |
| --- | --- | --- |
| `public/favicon.ico` | Silo favicon (multi-size ICO) | `index.html` `<link rel="icon">`; `src/contexts/BrandingProvider.tsx` falls back to it when the server has no custom favicon. **Silo brand** |
| `public/apple-touch-icon.png` | Silo app icon, 180×180 | `index.html` `<link rel="apple-touch-icon">`. **Silo brand** |
| `public/web-app-icon-192.png` | Silo PWA icon, 192×192 | `public/site.webmanifest`; `public/sw.js` notification icon and badge. **Silo brand** |
| `public/web-app-icon-512.png` | Silo PWA icon, 512×512 | `public/site.webmanifest`. **Silo brand** |
| `public/maskable-icon-512.png` | Silo maskable PWA icon, 512×512 | `public/site.webmanifest` (`purpose: maskable`). **Silo brand** |
| `public/silo-icon-1024.png` | Silo mark, 1024×1024 | Default "mark" in `src/components/SiloBrand.tsx` and `src/components/admin/brandingAssetSpecs.ts` (shown when the server has no custom mark). **Silo brand** |
| `public/silo-wordmark-sidebar.png` | Silo wordmark, white on transparent, 191×100 | Default wordmark in `src/components/SiloBrand.tsx` (sidebar, admin sidebar, setup wizard, layout) and `brandingAssetSpecs.ts`. **Silo brand** |
| `public/NOTICE` | Silo brand-asset notice | Keep while any Silo asset remains; rewrite once all are replaced. |

The server can override the wordmark, mark, favicon and login background at
runtime (Admin › Appearance, served from `/theme/branding`); the files above
are what shows when it does not.

## Theme and colour

| Location | What it is |
| --- | --- |
| `public/site.webmanifest` `theme_color` / `background_color` `#1718c9` | Silo brand blue (PWA splash and title bar). |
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
