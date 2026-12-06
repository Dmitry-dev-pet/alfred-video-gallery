# Drive gallery MVP (review candidate)

Generic, browser-only viewer for **any user's** Google Drive archive. All project names and IDs come from the selected account at runtime.

- Static `docs/` source. No build, packages, server, database, service worker, analytics, Drive writes or automatic publication.
- One public OAuth web client ID in config.mjs after approved setup. The development-only input is not the normal visitor flow; no user needs their own Cloud project once the shared client is configured.
- Users enter a Drive folder URL/ID, select their own Google account, browse arbitrary nested folders, filter names, preview small raster images, audio and video, open files in Drive. No fixed category names or owner account restriction.
- Restricted scope `drive.readonly` grants account-wide read access; selected folder is a UI/API navigation constraint, not an OAuth security boundary. Do not describe this as folder-only permission. No access token, account identity, resource key, file name or media is saved in persistent browser storage, the site URL, Git or analytics. An explicit Remember this folder option stores only the root and last folder IDs in namespaced local storage after successful authenticated listing. This metadata is visible to other pages on the same origin; sign out clears it. Stored IDs are untrusted and last-folder ancestry is verified after every new authorization. The Google token model requires a user gesture for renewed access, using an empty prompt when resuming and explicit account selection otherwise. Only GET requests are made to the fixed Google API. Object URLs are revoked and UI cleared on logout/expiry/pagehide. Large (>64 MiB), unsupported or denied previews fall back to Drive. No shortcut traversal, automatic thumbnails, or cross-folder search in v0.1. Direct-ID ancestry verification is bounded to 64 parent edges. Shared-drive folder searches use the folder's drive ID; resource keys supplied in links or returned by Drive are held only in session memory and sent only for referenced items. Not an authoritative archive catalog or checksum receipt.

## Before deployment (separate reviewed actions)
1. Review exact diff and pass offline tests. Publish only the static `docs/` directory on the approved GitHub Pages origin. Do not add a hosted runner or server; confirm the hosting and release route before enabling Pages.
2. Google Cloud: enable Drive API, create dedicated Web OAuth client, consent screen, external test users during development, exact approved HTTPS JavaScript origin (no project path). Review shared-origin risk of other GitHub Pages projects/service workers before granting account-wide scope; isolated origin may be required. No client secret in frontend. Add public client ID to config after review.
3. For public access without restricted-scope unverified-app limits, complete applicable Google verification and privacy policy/branding/domain requirements. No claims of universal sign-in until verified. The alternative drive.file grants specific files with write capability, not a proven read-only recursive archive browser.
4. After exact authorization and review, test two independent accounts with unrelated private folders; deny consent, verify wrong-account denial and cross-root direct-ID rejection, listing pagination and known-ID recovery, expiry, logout, reload with optional folder memory, wrong-account and stale/malicious saved-folder recovery, one-click reauthorization, small MP4/WAV/image and large-file fallback, desktop/tablet/mobile. Confirm no private data in public assets. Verify deployed HTTPS page independently. Do not publish/share Drive files or change permissions.

## Offline
Run `node --test tests/*.test.mjs` (Node 18+). Test HTML locally with `python3 -m http.server 8000 --directory docs`; do not authorize an unapproved origin. Offline mocks are not evidence of live OAuth or media playback.

Official contracts:
- https://developers.google.com/identity/oauth2/web/guides/use-token-model
- https://developers.google.com/workspace/drive/api/guides/api-specific-auth
- https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list
- https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site
