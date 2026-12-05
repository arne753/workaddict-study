# Workaddict Study handoff

## Status

**GitHub App sign-in works for the owner; production acceptance remains pending.** The owner reported signing in and opening the private synthetic sandbox after the OAuth fix. This UI iteration did not change the App, token expiration, Worker, or deployment variables. Two-account synchronization has not been tested; no original data repository was opened or changed. Do not connect it without explicit approval.

- Site: [Workaddict Study](https://arne753.github.io/workaddict-study/). Source: [arne753/workaddict-study](https://github.com/arne753/workaddict-study), `main`.
- Authentication: [`workaddict-study-by-arne753`](https://github.com/apps/workaddict-study-by-arne753), [Study Worker](https://workaddict-study-login.arne753.workers.dev), callback `https://arne753.github.io/workaddict-study/`.
- Owner setup, two-account script, identity rehearsal, and backup/cutover/rollback: [DEPLOYMENT.md](DEPLOYMENT.md).
- External reviewer conversation and evidence: [REVIEW.md](REVIEW.md). [CHANGELOG.md](CHANGELOG.md) covers the release changes.
- Upstream: [Workaddict/workaddict](https://github.com/Workaddict/workaddict) at `4f88b46b1e7191973ddc3311197b513e845cf1ff` (upstream package `1.0.0`); AGPL-3.0, attribution and commit history retained.

## Implementation and trust boundary

React/Vite on static Pages, hash routing, TanStack Query for workspace-local read caches, and the GitHub REST API for repository data. The Cloudflare Worker holds the App client secret and only exchanges OAuth codes. It does not store data or act with an installation credential. OAuth requires state and PKCE S256 tied to the exact callback. The owner intentionally turned off scheduled GitHub App user-token expiration. Saving a workspace on a trusted device stores the access token in the encrypted vault, never a refresh token. Replacing a rejected App credential requires the same GitHub account and an unlocked vault. Revoke the App authorization promptly after device loss or credential compromise.

GitHub access is the outer security boundary. [App permissions](src/domain/permissions.ts) and [repository mutations](src/storage/repoAdapter.ts) prevent Workers from modifying other users’ entries or timers **in the app**. A stored Editor has Worker permissions without a migration. GitHub repository admins are Team Leaders and only they assign roles. Direct GitHub Write collaborators can bypass app policy. [Study assignments](src/domain/study.ts) limit project choices for new work, not historical visibility. Only run trusted apps on the Pages origin or use a dedicated hostname.

Data stays in the upstream-compatible `tracker.json`, `workspace.json`, `roles.json`, `timers/<login>.json`, and `entries/<login>/<YYYY-MM>.json` layout. Existing projects without assignments default to shared. **Projects → Assign access** replaces access for the selected projects only, including any old individual exceptions. Tags, issue and board references, AI attribution, IDs, and unknown metadata stay in existing records. Reassignment uses count previews and rejects stale previews and ID collisions; no production records were mapped. The Study interface does not register browser AI tools or expose AI/MCP setup.

## Time entry editing — December 5, 2026

- Tracker: click a start time, end time, or duration, type freely, then press Enter or leave the field to save. Escape cancels. Edit either part of a clock with normal text-selection keys, or replace the whole value. `0900` and `09:00` both work; duration accepts `1:10`, `1h 10m`, and `70m`.
- In the dialog and manual form, leaving a field confirms its value and updates the preview; Save or Add entry writes the complete form. Changing duration keeps the exact start. A clock end before the start is on the next day; future completed entries are visible in Tracker. Invalid dates and nonexistent local clock times are rejected, and actual running timers cannot be moved into the future.
- Confirmed writes update the history caches used by all four views. A failed write keeps the draft visible and does not change totals. Cross-month edits preserve the entry ID and metadata and update both monthly files in one commit.
- Browser verification used only synthetic data: all four duration examples, keyboard selection and Escape, invalid blur and failed writes, future manual and dialog edits, refresh persistence without duplication, Tracker/Calendar/Statistics/Dashboard totals, and Worker versus non-owner Team Leader permissions. Details are in [REVIEW.md](REVIEW.md#time-entry-editing--december-5-2026). This does not satisfy live two-account GitHub acceptance.
- Verification: 1,131 tests in 83 files, production build, login-helper and MCP type-checks, and MCP build passed. ESLint reported 0 errors and 17 warnings. Both audits reported no high or critical findings; the existing moderate [ExcelJS transitive `glob` advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) remains.

## Study interface redesign — December 5, 2026

- Source release: [`28253121a27102bc9203015410eca4a59d7006af`](https://github.com/arne753/workaddict-study/commit/28253121a27102bc9203015410eca4a59d7006af). [GitHub Pages run 47498322400](https://github.com/arne753/workaddict-study/actions/runs/47498322400) succeeded; [the public site](https://arne753.github.io/workaddict-study/) returned HTTP 200 and served the redesigned landing page and built assets.
- **Dashboard** shows the entire team, active timers first, and a daily comparison. Update the description from Tracker or Team Now without restarting the timer. The foreground eight-second timer poll remains unchanged; history and timers still use separate reads.
- **Calendar** defaults to the current Monday–Sunday week and your own calendar. Day and Week use a fixed 00:00–24:00 wall-clock axis in the effective zone, with elapsed-duration block heights. Overnight sessions split at midnight and overlaps get separate lanes. Clock changes split blocks at the offset transition: skipped times stay empty; repeated times share the row in separate lanes. Totals sum elapsed times, even for overlapping entries. Month remains a compact overview; narrow weeks scroll horizontally and Day fits without horizontal scrolling.
- **People** manages groups, bulk add, and role changes for GitHub admins. **Projects** manages shared and group-only access, including assignment when creating a project. Settings keeps appearance, account, time zone and timer preferences. Sensitive data tools live under **Advanced / Data Management** for Team Leaders; browser-local credential recovery stays available to the individual user.
- [Synthetic screenshots](docs/screenshots/README.md) show five desktop views and mobile layouts; the populated weekly image uses 21 demo sessions. See [REVIEW.md](REVIEW.md) for the UI verification and remaining acceptance checks.

**Local verification:** clean `npm ci --ignore-scripts`; 1,107 tests in 83 files (`--maxWorkers=2 --testTimeout=15000` for the slower local Excel test); lint (0 errors, 19 warnings); Pages build; Worker and MCP type-checks; MCP build. Both dependency audits show no high or critical findings. The moderate [`glob` advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) is reported against six packages through ExcelJS’s archive dependencies. No compatible fix was available; Excel export was kept rather than forcing a breaking dependency change.

**Public verification:** `node scripts/verify-study-deployment.mjs https://workaddict-study-login.arne753.workers.dev` passed Pages CSP and callback referrer-policy checks, Worker CORS, invalid callback and `no-store` checks, and GitHub’s rejection of an inert code through the live Worker. That probe did not use an authorized user credential or open a data repository.

## Authentication diagnosis and verification

- Wrangler confirmed the current Worker and the presence (not the value) of its encrypted client-secret binding. The deployed Pages bundle, Worker public bindings and public App metadata match the owner's client ID, the Worker origin, and the exact callback configuration. The public GitHub API also confirmed `Contents: write`, `Metadata: read`, and no subscribed events. Private App settings and an actual user bearer session were not exposed to these checks.
- The pre-fix Worker returned `502 github_unavailable` even with an exact-callback inert code. Under Cloudflare's pinned `2026-11-01` compatibility date, `redirect: 'error'` throws before issuing a subrequest. Local `workerd` reproduced the `TypeError`. The fix uses `redirect: 'manual'` and explicitly rejects `3xx`; the secret cannot be forwarded to a redirect destination.
- Deployed Worker version `28579db3-3c41-4963-9151-56826876d989`. Filtered `wrangler tail` recorded GitHub `200` with JSON `bad_verification_code` for an inert code, translated to Worker `400` with `no-store`. The extended public smoke now checks this exchange boundary as well as CORS, CSP, and the exact callback. The browser also reports allowlisted diagnostic codes and next steps for callback, exchange, identity, and repository failures; it never renders raw GitHub responses or credentials.

## Earlier verification

- The external reviewer independently confirmed the [previous final Pages run](https://github.com/arne753/workaddict-study/actions/runs/47381562308) and the original repo's private status. Earlier browser smoke covered the synthetic demo, timer editing, calendar and reporting. That was not a real GitHub login test. [Pages workflow and latest runs](https://github.com/arne753/workaddict-study/actions/workflows/deploy.yml).
- The earlier readiness follow-up ran **1,113 tests / 85 files**. The default Pages CSP excludes any OAuth helper; a build with all three public values adds only the configured HTTPS helper origin, and partial configuration fails the build.
- The [synthetic test workspace](https://github.com/arne753/workaddict-study-sandbox) was verified private before seeding. Seed commit `26966ea0c1281081f046db031e02bcb3c34c6445`: 12 projects and six entries under two fictional Clockify identities. The owner reported opening it through the App. Private vulnerability reporting is enabled on the source repository; see the [private report form](https://github.com/arne753/workaddict-study/security/advisories/new).

## Next handoff

When a second account is available, follow the [owner and friend runbook](DEPLOYMENT.md#prove-two-account-synchronization-on-the-sandbox): separate GitHub App sessions, the approved sandbox only, and start/edit/project-change/stop observed in both directions. Keep any run evidence free of secrets. Only after acceptance may the owner approve a private backup and real-data cutover. Large first-load histories, write-branch protections, and timing under rate limits are deployment-specific; the foreground poll interval is a target, not a guarantee.
