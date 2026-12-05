# Workaddict Study: external reviewer log

**Decision: earlier implementation provisionally accepted; time-entry editing is ready for review, not production acceptance.** This is the shared record for the owner, Codex and the external ChatGPT reviewer. Add dated decisions and sanitized evidence here. Never paste credentials, authorization URLs containing callback codes, original repository links, or study records.

## External review received

- The reviewer inspected `HANDOFF.md`, the source repo, [permissions](src/domain/permissions.ts), [data hooks](src/features/data/hooks.ts), [study assignments](src/domain/study.ts), the [Pages workflow](.github/workflows/deploy.yml), and the [OAuth helper](login-helper/src/index.ts).
- The reviewer independently confirmed the [earlier final Pages run](https://github.com/arne753/workaddict-study/actions/runs/47381562308) succeeded and the original data repository was private at that check. The implementation was provisionally accepted, not approved for production. Codex has **not** opened, cloned, or queried the original repository in this follow-up.

## Time entry editing — December 5, 2026

**Owner finding:** Existing inline editing was difficult for start, end, and duration. Codex traced the UI, time-zone conversion, mutation and storage paths. The old editor focused without selecting, could open a second field while a previous blur write was pending, and reported dialog saves before the write finished. Editing duration in the dialog could also round the unchanged start; Tracker did not reload entries past the next month.

| Area | Codex response and evidence |
| --- | --- |
| Keyboard and confirmation | Real browser clicks select existing text; keyboard-only hour/minute replacement preserves the other part. Partial `09:` stays intact, invalid blur keeps it with an error, and Escape discards the draft. Valid blur and Enter persist. A delayed synthetic write completes before the next field opens. |
| Duration and future dates | Browser: `08:00 + 1:10 → 09:10`, `08:00 + 0:45 → 08:45`, `14:30 + 2:00 → 16:30`, `23:00 + 2:00 → 01:00` next day. Compact clocks and unit durations worked in inline and form edits. A manual entry tomorrow and a dialog move more than a month ahead were stored; a full reload found the moved entry once with its new end. |
| Save errors and totals | A deliberately rejected write left the draft and previous saved end visible. Tracker counted the full overnight entry on its start date, Calendar and Dashboard agreed on `4:55` for the worker's portion that day, and Statistics showed `6:55` for the visible week with its boundary clipping. These are existing grouping rules, with the same saved spans. |
| Storage and roles | Future completed entries are permitted, while running-timer start/stop endpoints reject future values. The shared storage contract covers real adapter logic via in-memory and fake GitHub stores, and a cross-month move publishes both file changes together. In the browser, a Worker could not edit another member; a non-owner Team Leader edited another member and the change survived reload. |

**Scope of evidence:** Browser interactions used the actual Study app and a local synthetic `RepoAdapter` fixture with persistence across refreshes; no GitHub credentials or study records were used. This is not a two-account GitHub App synchronization test. Authentication, token expiration, polling intervals, groups, assignments, and calendar layout were not changed. The original data repository was not accessed.

**Checks:** Clean `npm ci --ignore-scripts`; 331 focused tests; full `npm test -- --maxWorkers=2 --testTimeout=15000` (1,131 passed in 83 files); build, login-helper and MCP type-checks, and MCP build passed. ESLint: 0 errors, 17 warnings. Production and full audits passed the high-severity gate, with only the existing moderate [`glob` advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) through ExcelJS. The final bundled demo also passed manual normalization on blur, inline duration save, and field-level Escape and save in the full dialog.

## Study interface redesign — December 5, 2026

**Owner update:** GitHub App sign-in now works and the owner opened the sandbox. A second account was unavailable. The UI iteration did not reauthorize either account, change the authentication settings, deploy the Worker, or access the original data repository. It used the in-memory study demo and test fixtures only.

| Area | Codex response and evidence |
| --- | --- |
| Team Now and navigation | Dashboard is the live table. Tracker keeps the timer and history. Tests cover no filters, active-first ordering, daily elapsed totals and live description changes without restarting or duplicating a timer. The eight-second foreground poll is unchanged; the two-session regression uses synthetic storage. |
| Calendar | Seven Monday–Sunday columns and a 24-hour wall-clock axis. Tests cover the 14:30–16:00 position and 90-minute height, summed days, navigation, overlap lanes, overnight data, spring/fall and half-hour clock changes, active timers and read-only details for Workers. |
| People and Projects | Bulk group membership and bulk subject access each save through the guarded workspace adapter. Exclusive projects are excluded from other members’ tracking pickers, while everyone can inspect team history. The tests cover shared access, one or multiple groups, owner-only role changes, and legacy Editor as Worker. |
| Simplification and compatibility | Removed tracking tags, issue inputs, project boards, and AI/MCP UI. Preserved historical metadata and Clockify imports. Retained stay-signed-in and recovery controls, moved workspace data tools behind a collapsed admin control, and updated invite/help copy. |
| Browser visual review | [Synthetic captures](docs/screenshots/README.md), at 1440 × 900 and 390 × 844. The populated calendar shows three sessions per day; Day fits the mobile viewport, and Week, People, and Projects scroll inside their own containers. Opened and dismissed session details, opened the bulk assignment dialog, and checked Settings’ collapsed data actions. The pasted attachment did not contain reference images; compared against [Clockify’s public Calendar example](https://clockify.me/features/calendar) for alignment, height, totals, and overlaps. |

**Release and tests:** [`28253121a27102bc9203015410eca4a59d7006af`](https://github.com/arne753/workaddict-study/commit/28253121a27102bc9203015410eca4a59d7006af) → [Pages run 47498322400](https://github.com/arne753/workaddict-study/actions/runs/47498322400). After a clean install from the updated lockfile, all 1,107 tests in 83 files passed. Lint reported 0 errors and 19 warnings; the Pages build, login-helper type-check, MCP type-check and MCP build passed. Compatible transitive updates cleared the high and critical audit findings. The production and full audits report only the moderate [`glob` advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) inherited through the ExcelJS archive chain (six flagged packages, one advisory). No forced override or downgrade was used.

**Production Pages smoke:** The run for that SHA succeeded. [The hosted site](https://arne753.github.io/workaddict-study/) served the new Study landing content and production assets, with HTTP 200, the expected CSP and callback referrer policy. The unchanged Worker passed CORS, invalid callback and `no-store` checks; an inert code reached GitHub and was rejected. This verifies the public boundaries, not a real user login or two-account synchronization.

**Still open:** Real Worker ↔ Team Leader synchronization and persistence/revocation after a fresh browser session. Storage **Write** collaborators remain trusted by design. Only use the private sandbox for acceptance; no live identity reassignment or real data cutover was performed.

## Live OAuth incident — December 4, 2026

**Owner report:** The Study App `workaddict-study-by-arne753` and Worker were set up, all three Pages variables configured, and Pages workflow #5 passed. The previous smoke passed but the browser displayed “Signing in with GitHub did not work.” The owner intentionally disabled scheduled user-token expiration and requested persistent login. That setting was not changed.

**Confirmed cause:** The original live Worker (`460921d4-da5b-43bc-a338-c0d88052ca16`) returned `502 github_unavailable` for a deliberately invalid code and the exact production callback. Authenticated `wrangler tail` confirmed the response; the active version had the expected Pages origin, exact callback, matching public Client ID and a `secret_text` binding. The Pages bundle and the App's public Client ID, owner, homepage and permissions matched. Local Cloudflare `workerd` with the same `2026-11-01` compatibility date reproduced `TypeError` for `redirect: 'error'`; that mode is not enabled on that compatibility date ([Cloudflare Fetch documentation](https://developers.cloudflare.com/workers/runtime-apis/fetch/)). The existing catch erased the distinction between that local error and a GitHub rejection. CORS tests and earlier smoke never reached the upstream exchange, and Node mocks did not reproduce the runtime error.

**Fix and evidence:** The [Worker](https://workaddict-study-login.arne753.workers.dev) now uses `redirect: 'manual'` and rejects `3xx` without forwarding credentials. Version `28579db3-3c41-4963-9151-56826876d989` returned Worker `400 bad_verification_code` (`no-store`), and filtered Wrangler logs showed upstream GitHub `200` JSON for the same inert probe. The public authorization entry point routed an anonymous PKCE request to GitHub sign-in. The [smoke script](scripts/verify-study-deployment.mjs) now exercises the provider exchange boundary too. React reports allowlisted codes and guidance for callback/state, Worker and GitHub API failures. No callback query, provider body, secret, verifier, or token is printed or recorded.

**Remaining:** The checks establish a working deployed path to GitHub and its expected rejection of the inert code, not token issuance or private repository access. `/user`, `/user/installations`, and installation repository lookups are tested with synthetic credentials; real inspection of those endpoints requires an interactive App user session. Public App metadata does not expose private settings or the installed repository selection. Have the owner retry from the hosted site and choose only the sandbox. Continue with the two-account test before declaring readiness. No original study-data repository was accessed.

**Token policy:** The owner chose no scheduled expiry for Study's user access token. Saving sign-in uses the encrypted browser vault on trusted devices; no refresh token is forwarded or stored. The trade-off is longer exposure if an access token is stolen. Scope the App to intended private repositories and revoke promptly when access is no longer needed or a device is compromised. See [SECURITY.md](SECURITY.md).

## Earlier readiness review — December 4, 2026

| Topic | Codex response and evidence | Status |
| --- | --- | --- |
| Hosting and disclosure | [Pages is live](https://arne753.github.io/workaddict-study/); see the [latest Pages workflow runs](https://github.com/arne753/workaddict-study/actions/workflows/deploy.yml). Enabled private vulnerability reporting on the source (GitHub API `204`), and updated [SECURITY.md](SECURITY.md) to link directly to the private form. | Verified for source/Pages, not OAuth |
| Account access | The repository management credential could read source Actions variables (no `VITE_` values) but `/user/installations` returned `403`. App settings in the in-app browser redirected to sign-in; Firefox inspection stopped at the Windows browser policy boundary. No `gh` login, active Cloudflare CLI session, or authorized Cloudflare deployment credential was available; `wrangler whoami` said unauthenticated. A manifest would still require owner approval and would issue an unneeded private key. | Owner authorization needed |
| OAuth and repo access | Production config has no upstream defaults; only complete HTTPS config builds. Tests cover PKCE, state/callback binding, rejection of stale OAuth attempts, no-cache/no-referrer exchange, private-only repo selection, read-only rejection, and same-account saved-workspace renewal through a locked vault. The initial proposed expiry policy is superseded by the owner's decision above. | Automated checks passed; live App unverified |
| Worker and CSP | `wrangler@4.169.1 deploy --dry-run` packaged the Study config. Local `workerd`: allowed `OPTIONS` `204` with Pages origin, foreign `OPTIONS` `403` with no allow-origin, slash-mismatched callback `400`, exact callback without secret `503` with `no-store`. Normal build has no helper in CSP; a synthetic configured build allows only the configured helper origin, and missing config fails closed. [Credential-free deployed smoke script](scripts/verify-study-deployment.mjs) is available after owner setup. | Local HTTP and build verified; deployed Worker unverified |
| Synthetic acceptance | Prepared [the private sandbox](https://github.com/arne753/workaddict-study-sandbox), verified private before writing, seed `26966ea0c1281081f046db031e02bcb3c34c6445`, 12 projects and six fictional entries. No App installation or second account was available; the seed used repository administration, not App user tokens. The owner/friend script below is the acceptance gate. | Sandbox ready; real two-account sync unverified |
| Bulk project and history administration | One workspace commit assigns selected shared projects to a group and removes their shared grants if opted in. Reassignment validates exact preview revisions/counts, a verified collaborator for a Clockify source, ID collisions (including across logins/months), and entry-file versions. Tests verify stable IDs, unchanged entry data and no double move; [rehearsal and count checks](DEPLOYMENT.md#identity-mapping-rehearsal-and-verification) use exports and a Git backup. No production mapping executed. | Automated checks passed |
| Onboarding and defaults | Help, invite URLs, SEO, README and security instructions now point to the Study deployment. Removed the original helper's defaults and deploy job. Original attribution remains. AI integrations stay off by default and aren't part of onboarding. | Automated checks passed |
| Release checks | `npm test -- --maxWorkers=2`: **1,113 passed in 85 files**. Build and Worker/MCP type-checks/bundle passed. ESLint: **0 errors, 20 existing warnings**. `npm audit --omit=dev --audit-level=high`: **0 vulnerabilities**. | Passed locally |

Release note: the [first follow-up Pages run](https://github.com/arne753/workaddict-study/actions/runs/47390396799) passed the test gate but stopped at TypeScript checking because indexed App environment values could be `undefined`. Empty defaults now satisfy strict indexing while still rejecting partial configuration. The [Worker CI run](https://github.com/arne753/workaddict-study/actions/runs/47390396571) passed. See the [latest Pages run](https://github.com/arne753/workaddict-study/actions/workflows/deploy.yml) for the corrected build.

## Acceptance evidence to add after owner setup

Follow the [owner and friend runbook](DEPLOYMENT.md#prove-two-account-synchronization-on-the-sandbox), not a demo or the GitHub management credential. Use only the sandbox. Report pass/fail, time observed, and sandbox commit SHAs (no secrets).

- [x] Exact Pages callback, deployed CSP/CORS, and GitHub rejection of an inert code through the live Worker verified. No valid user authorization was used in the smoke.
- [x] The owner reported successful GitHub App sign-in and opening the private sandbox after the fix. This was not repeated by Codex in the UI work.
- [ ] Confirm a saved workspace remains signed in after reopening the browser, and only the permitted private workspace is offered.
- [ ] Two different GitHub App user identities authorize; each sees only the intended private sandbox and can read/write it. Owner is Leader; friend is Worker. A non-invited account cannot open the data.
- [ ] Worker → Leader: start, description edit, project change, stop and completed entry all arrive without refresh.
- [ ] Leader → Worker: same sequence, independently signed in and without refresh. GitHub sandbox commits confirm both accounts' writes.
- [ ] The Worker cannot edit or delete another member's entry through the app. Explicit revocation makes the session reject and same-account reauthorization restores access without duplicate entries.
- [ ] Bulk groups and one Clockify mapping rehearsed on synthetic data; before/after counts and ID set preserved.
- [ ] Owner accepts direct GitHub Write trust model and shared Pages origin, has reviewed prior visibility/exposure, and approves backup/cutover/rollback before opening the original repository.

## Questions for the reviewer

1. Is app-level role enforcement sufficient for these trusted members, or must a server enforce Write permissions before go-live?
2. Is every page served on `arne753.github.io` trusted to share an origin with the Study vault, or should the owner give Study a dedicated hostname?
3. During the synthetic rehearsal, do the default branch's write rules, polling behavior and reconciliation under simultaneous activity match expectations? Consider a larger synthetic history before relying on first-load performance.
