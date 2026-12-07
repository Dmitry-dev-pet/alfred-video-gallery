# Alfred Studio — Video Gallery

Static read-only, Russian-language viewer of a user-selected private Drive catalog. The main library reads only the unique root catalog.json (alfred.reel-catalog/1) and bounded named cover images. No scan of ordinary video files on sign-in. Cards sorted by latest declared export, then project ID. Opening a card resolves the actual project.json (alfred.reel-project/1), verifies the seven category folders and declared current variants, chooses RU if present, and warns about a stale index. History is taken from explicit manifest references; media loads only on user selection. Missing or invalid index fails closed. Legacy archive and material-category listings are explicit user actions. No Drive writes, backend, analytics, publication controls or private archive identifiers in the source.

Optional folder preference remains local to the browser. Sign-in always starts at the saved root catalog rather than an old subfolder; sign out clears the preference. Google OAuth drive.readonly is account-wide, not a folder permission. Existing OAuth scope, origin and account access are unchanged.

Run `node --test tests/*.test.mjs` (Node 18+ with Web Crypto enabled; Node 22 recommended). See docs/GALLERY_SETUP.md for release requirements. The prior discovery modules remain offline compatibility code and are not shipped in the Pages runtime.
