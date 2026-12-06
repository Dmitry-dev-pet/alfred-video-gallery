# Alfred Studio — Video Gallery

A static read-only video library for a Google Drive archive. Visitors connect their own Google account and choose an archive. All names, project metadata and media come from that archive at runtime.

## Two screens
- Portrait catalog with real named cover images when available, title-only placeholders otherwise, project metadata, search and export-availability filters. Bounded direct-child discovery; no automatic video downloads.
- Video detail with a focused player, version list, optional declared manifest metadata and on-demand material lists for voice, music, graphics, footage, research and scripts/subtitles. Small media and plain UTF-8 text are previewed locally; larger or unsupported files open in Drive.

The original-files panel is secondary recovery navigation. No editor, backend, database, analytics, publication controls or Drive writes. No account data or media is hosted by the application.

## Verification
Run `node --test tests/*.test.mjs` (Node 18+). Serve static `docs/` with `python3 -m http.server 8000 --directory docs`. See [setup and release checks](docs/GALLERY_SETUP.md). The OAuth scope `drive.readonly` permits account-wide reading; the selected folder is a navigation constraint, not a Google permission boundary. Live OAuth, approved origin, real producer manifest compatibility and deployed revision require separate acceptance. No secrets or private project data belong here.
