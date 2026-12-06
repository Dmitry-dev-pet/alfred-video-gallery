# AGENTS.md — Alfred Video Gallery

- This repository contains only generic, public, read-only browser viewer source. No private data, project names, archive IDs, tokens, cookies, client secrets, operational records or private repository history.
- The selected folder constrains app navigation, not OAuth permissions. Never advertise account-wide Drive permission as folder-only access.
- Keep the implementation static, read-only and dependency-light; no backend, analytics, Drive writes or automatic publication.
- Work on focused branches, run the offline tests and verify the exact diff. Independent browser/OAuth checks are required before release. Do not change access, OAuth configuration, hosting, billing, visibility or production without explicit authorization.
- Preserve the exact public-source boundary when preparing releases.
