# Drive gallery MVP (review candidate)

Generic, browser-only viewer for **any user's** Google Drive archive. All project names and IDs come from the selected account at runtime.

- Static `docs/` source. No build, packages, server, database, service worker, analytics, Drive writes or automatic publication.
- One public OAuth web client ID in config.mjs after approved setup. The development-only input is not the normal visitor flow; no user needs their own Cloud project once the shared client is configured.
- Users enter a Drive folder URL/ID, select their own Google account, browse arbitrary nested folders, filter names, preview small raster images, audio and video, open files in Drive. No fixed category names or owner account restriction.
- Restricted scope `drive.readonly` grants account-wide read access; selected folder is a UI/API navigation constraint, not an OAuth security boundary. Do not describe this as folder-only permission. No access token, account identity, resource key, file name or media is saved in persistent browser storage, the HTTP path or query, Git or analytics. An explicit Remember this folder option stores only the root and last folder IDs in namespaced local storage after successful authenticated listing. This metadata is visible to other pages on the same origin; sign out clears it. Stored IDs are untrusted and last-folder ancestry is verified after every new authorization. The Google token model requires a user gesture for renewed access, using an empty prompt when resuming and explicit account selection otherwise. Only GET requests are made to the fixed Google API. Object URLs are revoked and UI cleared on logout/expiry/pagehide. Large (>64 MiB), unsupported or denied previews fall back to Drive. No shortcut traversal or recursive cross-folder search. The library-first bounded project inspection described below is an exception to direct-folder browsing only. The optional Load covers button reads only supported videos/images visible when the button is clicked (the batch may finish after a search/filter change) via the existing bounded Drive media API (8 MiB/file, 8 files and 32 MiB per batch, 24 cached covers per folder). Covers are decoded locally into small JPEG blobs; no thumbnail URLs, extra origins or persistence. Explicitly named small catalog cover images may be read automatically as described below; video downloads remain user initiated. Cover blobs and in-flight work are cleared on navigation, logout, expiry and pagehide. Direct-ID ancestry verification is bounded to 64 parent edges. Shared-drive folder searches use the folder's drive ID; resource keys supplied in links or returned by Drive are held only in session memory and sent only for referenced items. Not an authoritative archive catalog or checksum receipt.

## Before deployment (separate reviewed actions)
1. Review exact diff and pass offline tests. Publish only the allowlisted static assets on the approved GitHub Pages origin. Do not add a hosted runner or server; confirm the hosting and release route before enabling Pages.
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

## Optional project view
When the open folder has at least four distinct recognized project category subfolders, including Project and Exports (plain names or 01_Research through 07_Exports), read only the Project and Exports direct children. Show video exports, category navigation and optional metadata from a uniquely listed project.json in the current folder or Project subfolder. No recursive project scan or automatic video download. The manifest is limited to 256 KiB and revalidated by name, MIME type, parent, size and download permission before UTF-8 JSON decoding. Only bounded scalar title, version, status, language, duration and notes are rendered as text. Optional latest_export ID/name references match only already listed exports; never automatically query unlisted IDs. No status is inferred from filenames, and newest visible export is not represented as an approved current version. Missing, invalid, duplicate, inaccessible or incomplete manifest/listings retain ordinary browsing and show an explicit notice. This is a proposed tolerant presentation contract; actual producer schema compatibility needs a real private manifest acceptance test. No project data or IDs belong in this public repository.

## Library-first viewer
The default screen is a portrait video catalog. It discovers projects in the bounded grouped catalog described below, recognizes structured video project folders or folders containing direct video files, and represents loose video files individually. It checks up to twelve candidates per batch, at most three folder inspections concurrently; further batches require the visitor to select Load more. The source folder tree is not an unlimited recursive index. Small uniquely named cover/poster/thumbnail JPEG, PNG or WebP files (up to 1 MiB each, at most 12 candidates per batch and 24 covers in memory) may be read automatically from listed project, Project or Exports folders. No video bytes are automatically downloaded for the catalog. Missing covers have an explicit neutral no-cover placeholder. The project detail shows export versions, a click-to-play viewer, declared manifest metadata and direct category file lists only when selected. The optional original-files recovery panel is collapsed by default; generic folders remain browsable. Plain UTF-8 text files (.txt, .md, .srt, .vtt, .json; allowlisted MIME; up to 256 KiB) can be read on explicit selection after metadata and parent revalidation, rendered only as text. Catalog and material metadata, generated cover blobs and pending work are cleared on navigation, logout and expiry. No write APIs, publication controls, analytics, editorial actions or private data in source. Real archive coverage and actual OAuth still require acceptance.

## Grouped catalogs and viewing controls
The catalog can discover projects under up to three folder levels (e.g. archive / collection / topic / project). Discovery skips recognized technical category folders; never walks inside a recognized project. Each user-visible scan reads at most 12 candidates per batch, with up to three batches when no rows have appeared, three concurrent inspections, and 240 queued candidates total. Additional folders are scanned only by Load more; depth/candidate limits are reported. Opening a card revalidates the full path within the selected archive. Loose videos remain separate rather than guessed into projects. Language/version selectors use explicit delimited filename tokens; unknown/ambiguous languages remain unspecified. Changing selection does not fetch video bytes until Play. Materials are read on demand. Only named bounded poster images are loaded automatically; producers must store real-frame posters to populate the library. No source media is generated or written by the gallery.

## Multilingual manifest compatibility
The recognized alfred.reel-project/1 schema can declare current.<language>.version/status and current.<language>.export.drive_id/filename/duration_s. Match only a unique already listed export ID (and exact filename if provided). Ignore missing/conflicting references rather than following arbitrary IDs; the first valid declared language in manifest order is the default selection, not an editorial or publication decision. The language selector prioritizes that language's matched current version, and older files remain selectable. A declaration is not verified content integrity, legal clearance, or approval. No private manifest or archive IDs are included in this repository.

The current release uses the explicit runtime file list in the Pages workflow. Discovery warnings persist across all catalog pages until a new scan. Background project metadata cannot close an existing user-selected preview; standalone navigation clears folder covers.

## Current JSON-first reader (supersedes the previous library-discovery sections)
The primary library uses the unique root catalog.json with schema alfred.reel-catalog/1 and never recursively discovers videos. Missing, duplicate, malformed or incomplete index results display an explicit notice without a discovery fallback. Bounded 256 KiB UTF-8 JSON, 240 rows, 24 language variants; SHA-256 computed for downloaded JSON and indexed media in Web Crypto. The first 24 explicitly named covers are read automatically only after project ancestry and exact parent/filename/type/size checks; no automatic video download. Index rows are declared metadata, not proof that all underlying references remain accessible. Selecting a project validates manifest ancestry and exact project identity, all seven category folders and declared current exports. If the manifest or its declared state changed, the view reports the stale index and uses newly verified current variants; never guesses from filenames. RU current is the default when present. History uses explicitly declared history and predecessor references; no historical media is fetched until requested. Material tabs resolve declared selected-version references; listing a category is a separate user action. The collapsed archive uses ordinary direct-child navigation only when opened. Back to library preserves in-memory cards, covers and scroll. Saved root ID remains an opt-in local preference; old last-folder state is ignored and rewritten to root on sign-in; sign-out clears preference. No OAuth, sharing, permissions or provider changes. The workflow publishes the runtime allowlist and its recovery copies. Legacy discovery helpers remain available for offline compatibility tests.

The folder button reopens authenticated setup without storing any access token. A root preference is saved only after authenticated folder metadata validation. Before an indexed media preview, revalidate the entire current ancestry to the selected root, exact metadata, and (for downloaded bytes) SHA-256. A moved or changed reference does not trigger a fallback scan.


## Research cards

Place a single private `research.json` beside `catalog.json` in the selected Drive folder. Keep the index and its referenced files private. A sample with synthetic values follows.

```json
{
  "schema": "alfred.research-index/1",
  "atlases": [
    {
      "title": "Sample atlas",
      "description": "Two paintings",
      "drive_id": "sample000001",
      "filename": "latest.html"
    }
  ]
}
```

The optional index supports up to 24 different file IDs, titles up to 100 characters and optional descriptions up to 220 characters. The same 256 KiB UTF-8 limit and metadata checks apply as for the video catalog. Missing indexes hide the section. Duplicate or malformed indexes display a notice and leave the video catalog available. The viewer checks the current folder ancestry, exact filename, type, size and download permission before reading an atlas. Replace file contents in place and keep the same ID and filename to update a card without redeploying. Reopen the card to read the new content.

On reload, the current history entry holds only a one-way selection hint for the atlas. After sign-in the viewer compares it with the freshly loaded private index and rechecks access. The hint cannot locate a file by itself. Use the existing folder preference to skip entering the catalog folder again on a trusted device. Closing the atlas, changing folders or signing out clears the hint. The viewer never stores the token for a reload.

## Private atlas bookmarks

Use the copy button in a supported atlas preview. The private link contains a fragment of the form `#atlas=<file-id>&root=<folder-id>`. Keep these links private. A bookmark is a locator, never an access grant. It has no resource key, token, project name or server-side mapping. The viewer removes the fragment from the current history entry before loading Google Identity Services. After a reload, a bookmarked atlas can reopen through a matching research card in your authorized catalog. Otherwise reopen the original bookmark. A copy may survive outside the app in bookmarks, browser history or clipboard.

On a user-initiated Google sign-in, a valid bookmark opens only that file after checking the folder ancestry, type, download permission and size. It skips library discovery, catalog loading and preference changes. Standalone releases also use an exact-name query for one archive in the selected file’s parent. The file must still be readable under the specified root. Denial, a missing parent, a shortcut or an incompatible file cannot trigger an archive scan. Closing the linked view ends its browser session. Explicit logout clears the gallery state. Revoking the grant in Google is a separate action.

Use “Войти через Google и открыть атлас” only for a trusted bookmark. This single action requests sign-in and an isolated launch of the specified atlas after verification. The page explains the JavaScript behavior before the click. Cancellation, switching bookmarks and signing out invalidate the request. The gallery does not store it in the URL, history or browser preferences. A cached page without this action still requires the separate Open button.

The legacy renderer extracts JSON data from an unmarked atlas. It accepts UTF-8 HTML up to 8 MiB, at most 24 paintings, 600 records and 4096 references, with embedded JPEG previews limited to 16 million pixels and 8192 pixels per side. HTML, scripts and embedded markup never become page content. Source navigation requires a click on a validated HTTPS link. The authenticated page keeps its strict script policy.

## Standalone releases

Use UTF-8 without a BOM and LF line endings. The first three lines of a release look like this.

```html
<!doctype html>
<!-- alfred-document:standalone/1 -->
<!-- alfred-release:v02 -->
```

For example, write the reviewed self-contained HTML to `sample_v02.html`, verify the archive, then replace the bytes of `sample_latest.html` in place. Keep the latest ID in the catalog and bookmark. The stem accepts 1–100 ASCII letters, digits, underscores or hyphens. Versions start at v01, with at least two digits and at most nine. Use a new numbered archive for each release. The reader never writes to Drive.

Both items and their direct parent must be private and owned by the signed-in user. The reader enforces the 8 MiB limit, hashes the downloaded bytes locally and checks the latest metadata and a single distinct numbered archive in that parent. It fetches only metadata for the copy. Missing ownership, ambiguity, incomplete results, unavailable digests and mismatches block execution. Both launch paths recheck the path, ownership, archive ID and digests immediately before starting the isolated viewer. A marker or bookmark alone cannot authorize code. Ordinary gallery sign-in, card selection and restoring a previous selection require a separate launch click. Both copies are under one account, so only archive trusted builds.

The fixed launcher and inner document each have `sandbox="allow-scripts"` without same-origin, forms, popups or top-navigation permission. The launcher transfers a dedicated one-use port to the gallery origin. The gallery accepts it from that sandbox only and sends the selected HTML, with an optional image-only port for verified tile indexes. The inner document inherits the launcher's restrictive CSP. Inline scripts, blob modules and embedded assets work offline. Provide a copyable HTTPS address for sources. The document cannot submit Drive queries or choose arbitrary files or ranges. Closing the preview, page exit and sign-out remove the frames.

## Startup and offline verification

The sign-in panel becomes visible after initialization. An independent module can retry a failed entry from the same release under `recovery/`. The stylesheet can also use its recovery copy. If neither application entry starts, retry the same page to preserve a pending bookmark. If the recovery module itself is unavailable, the static loading panel provides reload instructions. When previewing the source directly, only the primary files exist. The Pages packaging step creates the recovery copies.

The isolated launcher has a single retry after three seconds without a valid ready message, within the original ten-second timeout. Once a port is accepted, the gallery never retries the handoff. Closing the preview or signing out cancels pending work.

After launch the document fills the window beneath the Gallery controls. A separate click on “На весь экран” can put the parent viewer in browser fullscreen where supported. Choose “В окно” or press Escape to return. The sandbox has no fullscreen permission. Closing the preview restores the library controls and exits viewer fullscreen.

Run `node --test tests/*.test.mjs` with Web Crypto enabled, Git and Bash installed. On Node 18 use `node --experimental-global-webcrypto --test tests/*.test.mjs`. With Python Playwright and its Chromium installed, run `python3 tests/gallery_chromium.py`, `python3 tests/research_chromium.py`, `python3 tests/standalone_chromium.py` and `python3 tests/startup_chromium.py`. The browser tests intercept all requests and use synthetic data. Live OAuth, account boundaries and the deployed HTTPS origin still need separate verification.

### Optional private image tiles

An owner-verified standalone release can embed a single inert `<script type="application/json" id="alfred-tiles">` block of up to 512 Ki characters. A valid index has `schema: "alfred.tiles/1"`, `edge: 1024`, `packs` of [SHA-256, byte length] and `tiles` of [zero-based pack, byte offset, byte length, SHA-256]. Tiles cover each pack contiguously, in order. Limits are 64 packs of up to 8 MiB each, 4096 tiles and 2 MiB per tile. The reader ignores image layout metadata. Indexes lacking this contract have no tile port.

Only after explicit launch, the opaque child may transfer a one-use port to the fixed shell with `alfred-tiles-ready/1`. Its reply `alfred-tiles/1` transfers a dedicated port. Requests are [increasing integer serial, tile index]. Replies are [serial, ArrayBuffer or null]. There is no general URL, identifier, metadata or token interface. Four requests can be outstanding, with up to 4096 requests per open document. Closing or signing out aborts pending requests.

The parent rechecks folder ancestry and looks for exactly one private owner-only sibling named `tiles-<sha256>.bin`. Drive can classify concatenated JPEG data as binary or JPEG. The file name, size, digest and access must all match. Each [partial read](https://developers.google.com/workspace/drive/api/guides/manage-downloads#partial_download) must return HTTP 206 with the expected length and tile digest. A full-file response fails closed. Documents should retain a usable preview when the channel or a tile is unavailable. Existing unindexed documents keep their previous behavior.
