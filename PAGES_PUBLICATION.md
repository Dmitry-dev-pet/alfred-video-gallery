# Static gallery publication

Pages publishes twelve explicitly listed files from `docs/`. The staging step
checks each regular, nonempty file against the Git blob at the checked-out
commit and compares each installed copy with its source. The `recovery/`
directory holds nine byte-identical copies from the same commit, covering
the application modules, stylesheet and isolated document launcher.
Documentation, tests, Git metadata and project data are excluded.
There is no application build, package installation, backend, database, or
access to Google Drive during publication.

The GitHub Pages workflow runs only on the owner-authored main branch push
or manual owner dispatch of main in this repository. It does not run on
pull requests, forks, schedules, or other branches. The package job has
contents-read only; the deployment job has Pages-write and OIDC permission
only. Checkout does not persist credentials. Actions use pinned commits
from official release tags. The one-day Pages artifact is solely the
deployment handoff. No external API keys, OAuth tokens or repository secrets
are needed.

Before merging this workflow, verify the application source has been
reviewed and integrated, Pages is configured for Actions builds, and the
deployment environment is appropriately restricted to main. Verify the
exact workflow run, deployed URL and static file contents. Compare the decoded
response body for each primary and recovery URL against its Git source. An
empty response can still have HTTP status 200.
A working static shell does not establish a working Google login.

Do not configure the shared OAuth client or authorize any real account
until the Google consent/scope review and the hosting-origin review are
complete. In particular, different project paths on one github.io host
are not isolated origins. A dedicated origin may be required.
