# Workaddict Study: external reviewer log

**Decision: provisionally accepted; not production-ready.** This is the shared record for the owner, Codex and the external ChatGPT reviewer. Add dated decisions and sanitized evidence here. Never paste credentials, authorization URLs containing callback codes, original repository links, or study records.

## External review received

- The reviewer inspected `HANDOFF.md`, the source repo, [permissions](src/domain/permissions.ts), [data hooks](src/features/data/hooks.ts), [study assignments](src/domain/study.ts), the [Pages workflow](.github/workflows/deploy.yml), and the [OAuth helper](login-helper/src/index.ts).
- The reviewer independently confirmed the [earlier final Pages run](https://github.com/arne753/workaddict-study/actions/runs/47381562308) succeeded and the original data repository was private at that check. The implementation was provisionally accepted, not approved for production. Codex has **not** opened, cloned, or queried the original repository in this follow-up.

## Responses and evidence — December 4, 2026

| Topic | Codex response and evidence | Status |
| --- | --- | --- |
| Hosting and disclosure | [Pages is live](https://arne753.github.io/workaddict-study/); see the [latest Pages workflow runs](https://github.com/arne753/workaddict-study/actions/workflows/deploy.yml). Enabled private vulnerability reporting on the source (GitHub API `204`), and updated [SECURITY.md](SECURITY.md) to link directly to the private form. | Verified for source/Pages, not OAuth |
| Account access | The repository management credential could read source Actions variables (no `VITE_` values) but `/user/installations` returned `403`. App settings in the in-app browser redirected to sign-in; Firefox inspection stopped at the Windows browser policy boundary. No `gh` login, active Cloudflare CLI session, or authorized Cloudflare deployment credential was available; `wrangler whoami` said unauthenticated. A manifest would still require owner approval and would issue an unneeded private key. | Owner authorization needed |
| OAuth and repo access | Production config has no upstream defaults; only complete HTTPS config builds. Tests cover PKCE, state/callback binding, rejection of stale OAuth attempts, no-cache/no-referrer exchange, private-only repo selection, read-only rejection, and same-account saved-workspace renewal through a locked vault. No refresh token is forwarded or stored. Expiration stays on (about eight hours); reauthorization avoids long-lived refresh credentials. | Automated checks passed; live App unverified |
| Worker and CSP | `wrangler@4.169.1 deploy --dry-run` packaged the Study config. Local `workerd`: allowed `OPTIONS` `204` with Pages origin, foreign `OPTIONS` `403` with no allow-origin, slash-mismatched callback `400`, exact callback without secret `503` with `no-store`. Normal build has no helper in CSP; a synthetic configured build allows only the configured helper origin, and missing config fails closed. [Credential-free deployed smoke script](scripts/verify-study-deployment.mjs) is available after owner setup. | Local HTTP and build verified; deployed Worker unverified |
| Synthetic acceptance | Prepared [the private sandbox](https://github.com/arne753/workaddict-study-sandbox), verified private before writing, seed `26966ea0c1281081f046db031e02bcb3c34c6445`, 12 projects and six fictional entries. No App installation or second account was available; the seed used repository administration, not App user tokens. The owner/friend script below is the acceptance gate. | Sandbox ready; real two-account sync unverified |
| Bulk project and history administration | One workspace commit assigns selected shared projects to a group and removes their shared grants if opted in. Reassignment validates exact preview revisions/counts, a verified collaborator for a Clockify source, ID collisions (including across logins/months), and entry-file versions. Tests verify stable IDs, unchanged entry data and no double move; [rehearsal and count checks](DEPLOYMENT.md#identity-mapping-rehearsal-and-verification) use exports and a Git backup. No production mapping executed. | Automated checks passed |
| Onboarding and defaults | Help, invite URLs, SEO, README and security instructions now point to the Study deployment. Removed the original helper's defaults and deploy job. Original attribution remains. AI integrations stay off by default and aren't part of onboarding. | Automated checks passed |
| Release checks | `npm test -- --maxWorkers=2`: **1,113 passed in 85 files**. Build and Worker/MCP type-checks/bundle passed. ESLint: **0 errors, 20 existing warnings**. `npm audit --omit=dev --audit-level=high`: **0 vulnerabilities**. | Passed locally |

Release note: the [first follow-up Pages run](https://github.com/arne753/workaddict-study/actions/runs/47390396799) passed the test gate but stopped at TypeScript checking because indexed App environment values could be `undefined`. Empty defaults now satisfy strict indexing while still rejecting partial configuration. The [Worker CI run](https://github.com/arne753/workaddict-study/actions/runs/47390396571) passed. See the [latest Pages run](https://github.com/arne753/workaddict-study/actions/workflows/deploy.yml) for the corrected build.

## Acceptance evidence to add after owner setup

Follow the [owner and friend runbook](DEPLOYMENT.md#prove-two-account-synchronization-on-the-sandbox), not a demo or the GitHub management credential. Use only the sandbox. Report pass/fail, time observed, and sandbox commit SHAs (no secrets).

- [ ] Exact Pages callback and deployed Worker CSP/CORS live smoke pass.
- [ ] Two different GitHub App user identities authorize; each sees only the intended private sandbox and can read/write it. Owner is Leader; friend is Worker. A non-invited account cannot open the data.
- [ ] Worker → Leader: start, description edit, project change, stop and completed entry all arrive without refresh.
- [ ] Leader → Worker: same sequence, independently signed in and without refresh. GitHub sandbox commits confirm both accounts' writes.
- [ ] The Worker cannot edit or delete another member's entry through the app. Revocation/expiry makes the session reject and same-account reauthorization restores access without duplicate entries.
- [ ] Bulk groups and one Clockify mapping rehearsed on synthetic data; before/after counts and ID set preserved.
- [ ] Owner accepts direct GitHub Write trust model and shared Pages origin, has reviewed prior visibility/exposure, and approves backup/cutover/rollback before opening the original repository.

## Questions for the reviewer

1. Is app-level role enforcement sufficient for these trusted members, or must a server enforce Write permissions before go-live?
2. Is every page served on `arne753.github.io` trusted to share an origin with the Study vault, or should the owner give Study a dedicated hostname?
3. During the synthetic rehearsal, do the default branch's write rules, polling behavior and reconciliation under simultaneous activity match expectations? Consider a larger synthetic history before relying on first-load performance.
