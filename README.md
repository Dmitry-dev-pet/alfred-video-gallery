# Alfred Video Gallery

A generic, browser-only, read-only viewer for video and media archives on Google Drive. Visitors sign into their own Google account and choose any folder. No media or account data is hosted by the application.

## Features (MVP review candidate)

- Browse nested folders with breadcrumbs and parent navigation, search names in the current folder, filter by media type, sort by name/date/size, and open items by Drive link or ID (direct-ID ancestry verification is bounded to 64 parent edges).
- Responsive media cards (five/four desktop, three tablet, two mobile); optional locally decoded covers for small supported files, with no automatic downloads.
- Preview small supported images, audio and video; open larger or unsupported files in Drive.
- No backend, database, analytics, media duplication or Drive write operations.
- Static site in `docs/`. One app-owned public OAuth web Client ID is configured for visitors after approved setup.

## Status

Not deployed. Offline Drive API contract tests passed in a JavaScript sandbox; real browser, account consent, playback and public OAuth verification are pending.

## Development

Run `node --test tests/*.test.mjs` (Node 18+). Serve the static UI with `python3 -m http.server 8000 --directory docs`. See [setup and release checks](docs/GALLERY_SETUP.md) before configuring Google OAuth or Pages.

The OAuth scope `drive.readonly` permits account-wide reading; the selected folder limits application navigation, not Google's permission grant. No secrets should ever be committed. Do not grant the app access to real accounts before reviewing the hosting origin and the code.

Optional project view recognizes the seven-category media project layout, prioritizes listed video exports and links to source categories. A uniquely listed, bounded project.json can supply declared editorial metadata; missing manifests fall back to ordinary browsing. No project-specific data is included.
