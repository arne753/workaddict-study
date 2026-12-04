# Workaddict Study handoff

## Status

**Pages and the Study Worker are live. Production readiness is not verified.** The reported authentication failure was diagnosed and fixed in the deployed Worker. A live inert probe now reaches GitHub and gets the expected response; a fresh sign-in with an actual account and two independent sessions on the private sandbox are still unverified. No original data repository was accessed or changed. Do not connect it without explicit approval.

- Site: [Workaddict Study](https://arne753.github.io/workaddict-study/). Source: [arne753/workaddict-study](https://github.com/arne753/workaddict-study), `main`.
- Authentication: [`workaddict-study-by-arne753`](https://github.com/apps/workaddict-study-by-arne753), [Study Worker](https://workaddict-study-login.arne753.workers.dev), callback `https://arne753.github.io/workaddict-study/`.
- Owner setup, two-account script, identity rehearsal, and backup/cutover/rollback: [DEPLOYMENT.md](DEPLOYMENT.md).
- External reviewer conversation and evidence: [REVIEW.md](REVIEW.md). [CHANGELOG.md](CHANGELOG.md) covers the release changes.
- Upstream: [Workaddict/workaddict](https://github.com/Workaddict/workaddict) at `4f88b46b1e7191973ddc3311197b513e845cf1ff` (upstream package `1.0.0`); AGPL-3.0, attribution and commit history retained.

## Implementation and trust boundary

React/Vite on static Pages, hash routing, TanStack Query for workspace-local read caches, and the GitHub REST API for repository data. The Cloudflare Worker holds the App client secret and only exchanges OAuth codes. It does not store data or act with an installation credential. OAuth requires state and PKCE S256 tied to the exact callback. The owner intentionally turned off scheduled GitHub App user-token expiration. Saving a workspace on a trusted device stores the access token in the encrypted vault, never a refresh token. Replacing a rejected App credential requires the same GitHub account and an unlocked vault. Revoke the App authorization promptly after device loss or credential compromise.

GitHub access is the outer security boundary. [App permissions](src/domain/permissions.ts) and [repository mutations](src/storage/repoAdapter.ts) prevent Workers and Editors from modifying other users' entries or timers **in the app**. GitHub repository admins are Leaders. A direct GitHub Write collaborator can bypass app policy. [Study assignments](src/domain/study.ts) limit project choices for new work, not historical visibility. Use a server-side write authority if members cannot be trusted with direct writes. Only run trusted apps on the Pages origin or use a dedicated hostname.

Data stays in the upstream-compatible `tracker.json`, `workspace.json`, `roles.json`, `timers/<login>.json`, and `entries/<login>/<YYYY-MM>.json` layout. Existing projects default shared. The group editor can remove a set of selected projects from the shared list and assign them to one group in the same commit, preserving other grants and entries. Reassignment previews source, target and total counts; the adapter rejects stale previews and ID collisions, keeps IDs and invalid records intact, and commits non-forced changes atomically. No Clockify history was re-imported or mapped on the original data repository. Optional AI features remain opt-in and off by default.

## Authentication diagnosis and verification

- Wrangler confirmed the current Worker and the presence (not the value) of its encrypted client-secret binding. The deployed Pages bundle, Worker public bindings and public App metadata match the owner's client ID, the Worker origin, and the exact callback configuration. The public GitHub API also confirmed `Contents: write`, `Metadata: read`, and no subscribed events. Private App settings and an actual user bearer session were not exposed to these checks.
- The pre-fix Worker returned `502 github_unavailable` even with an exact-callback inert code. Under Cloudflare's pinned `2026-11-01` compatibility date, `redirect: 'error'` throws before issuing a subrequest. Local `workerd` reproduced the `TypeError`. The fix uses `redirect: 'manual'` and explicitly rejects `3xx`; the secret cannot be forwarded to a redirect destination.
- Deployed Worker version `28579db3-3c41-4963-9151-56826876d989`. Filtered `wrangler tail` recorded GitHub `200` with JSON `bad_verification_code` for an inert code, translated to Worker `400` with `no-store`. The extended public smoke now checks this exchange boundary as well as CORS, CSP, and the exact callback. The browser also reports allowlisted diagnostic codes and next steps for callback, exchange, identity, and repository failures; it never renders raw GitHub responses or credentials.

## Earlier verification

- The external reviewer independently confirmed the [previous final Pages run](https://github.com/arne753/workaddict-study/actions/runs/47381562308) and the original repo's private status. Earlier browser smoke covered the synthetic demo, timer editing, calendar and reporting. That was not a real GitHub login test. [Pages workflow and latest runs](https://github.com/arne753/workaddict-study/actions/workflows/deploy.yml).
- Current source: **1,113 tests / 85 files**, lint with 0 errors and 20 existing Fast Refresh warnings, Pages build, helper and MCP type-checks, MCP build, and production audit with zero vulnerabilities. The default Pages CSP excludes any OAuth helper; a build with three configured fixture values adds only the named HTTPS origin; partial configuration fails the build.
- The [synthetic test workspace](https://github.com/arne753/workaddict-study-sandbox) was verified private before seeding. Seed commit `26966ea0c1281081f046db031e02bcb3c34c6445`: 12 projects and six entries under two fictional Clockify identities. A live authenticated sandbox selection and second-account acceptance are not recorded. Private vulnerability reporting is enabled on the source repository; see the [private report form](https://github.com/arne753/workaddict-study/security/advisories/new).

## Next handoff

Start a fresh **Sign in with GitHub** attempt on the hosted site in the owner's GitHub browser tab and open only `arne753/workaddict-study-sandbox`. If blocked, record only the displayed diagnostic code or whether the sandbox was absent from the picker. Then complete the separate friend session and live acceptance checklist in [REVIEW.md](REVIEW.md). Only after that may the owner approve a private backup and in-place real-data cutover. Large first-load histories, write-branch protections, and live timing under rate limits are deployment-specific; the healthy foreground poll interval is a target, not a guarantee.
