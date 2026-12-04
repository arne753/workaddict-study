# Workaddict Study handoff

## Status

**Pages is live. Production readiness is not verified.** GitHub App registration and installation, the live Cloudflare token exchange, and two independent GitHub account sessions on the same private repository still need owner action. No original data repository was accessed or changed in this follow-up. Do not connect it without explicit approval.

- Site: [Workaddict Study](https://arne753.github.io/workaddict-study/). Source: [arne753/workaddict-study](https://github.com/arne753/workaddict-study), `main`.
- Owner setup, two-account script, identity rehearsal, and backup/cutover/rollback: [DEPLOYMENT.md](DEPLOYMENT.md).
- External reviewer conversation and evidence: [REVIEW.md](REVIEW.md). [CHANGELOG.md](CHANGELOG.md) covers the release changes.
- Upstream: [Workaddict/workaddict](https://github.com/Workaddict/workaddict) at `4f88b46b1e7191973ddc3311197b513e845cf1ff` (upstream package `1.0.0`); AGPL-3.0, attribution and commit history retained.

## Implementation and trust boundary

React/Vite on static Pages, hash routing, TanStack Query for workspace-local read caches, and the GitHub REST API for repository data. The optional Cloudflare Worker holds the App client secret and only exchanges OAuth codes. It does not store data or act with an installation credential. OAuth requires state and PKCE S256 tied to the exact callback; expired or revoked App credentials require reauthorization, with no refresh token stored. Replacing a saved App credential requires the same GitHub account and an unlocked vault.

GitHub access is the outer security boundary. [App permissions](src/domain/permissions.ts) and [repository mutations](src/storage/repoAdapter.ts) prevent Workers and Editors from modifying other users' entries or timers **in the app**. GitHub repository admins are Leaders. A direct GitHub Write collaborator can bypass app policy. [Study assignments](src/domain/study.ts) limit project choices for new work, not historical visibility. Use a server-side write authority if members cannot be trusted with direct writes. Only run trusted apps on the Pages origin or use a dedicated hostname.

Data stays in the upstream-compatible `tracker.json`, `workspace.json`, `roles.json`, `timers/<login>.json`, and `entries/<login>/<YYYY-MM>.json` layout. Existing projects default shared. The group editor can remove a set of selected projects from the shared list and assign them to one group in the same commit, preserving other grants and entries. Reassignment previews source, target and total counts; the adapter rejects stale previews and ID collisions, keeps IDs and invalid records intact, and commits non-forced changes atomically. No Clockify history was re-imported or mapped on the original data repository. Optional AI features remain opt-in and off by default.

## Verification

- The external reviewer independently confirmed the [previous final Pages run](https://github.com/arne753/workaddict-study/actions/runs/47381562308) and the original repo's private status. Earlier browser smoke covered the synthetic demo, timer editing, calendar and reporting. That was not a real GitHub login test. [Pages workflow and latest runs](https://github.com/arne753/workaddict-study/actions/workflows/deploy.yml).
- Current source: **1,113 tests / 85 files**, lint with 0 errors and 20 existing Fast Refresh warnings, Pages build, helper and MCP type-checks, MCP build, and production audit with zero vulnerabilities. The default Pages CSP excludes any OAuth helper; a build with three configured fixture values adds only the named HTTPS origin; partial configuration fails the build.
- Wrangler `4.169.1` bundled the exact Study Worker with `--dry-run`. Local `workerd` returned `204` for the Pages preflight, `403` for a foreign preflight (no allow-origin), `400` for a wrong callback, and `503`/`no-store` for the exact callback with no configured secret. This is local HTTP verification, not a deployed Worker or OAuth exchange.
- The [synthetic test workspace](https://github.com/arne753/workaddict-study-sandbox) was verified private before seeding. Seed commit `26966ea0c1281081f046db031e02bcb3c34c6445`: 12 projects and six entries under two fictional Clockify identities. There is no live App installation or second-account acceptance recorded. Private vulnerability reporting was enabled on the source repository and [the correct report link](https://github.com/arne753/workaddict-study/security/advisories/new) is published.

## Next handoff

The owner needs to configure the GitHub App and Cloudflare Worker, install only on the synthetic sandbox, and invite the friend. Complete the live acceptance checklist in [REVIEW.md](REVIEW.md) with separate GitHub sessions. Only then may the owner approve a private backup and in-place real-data cutover. Large first-load histories, write-branch protections, and live timing under rate limits are deployment-specific; the healthy foreground poll interval is a target, not a guarantee.
