# Workaddict Study Handoff

## Objective and source

Replace the study group's Clockify workflow with an independently maintained Workaddict edition without copying or changing the owner's current records. Public source: [arne753/workaddict-study](https://github.com/arne753/workaddict-study). Upstream: [Workaddict/workaddict](https://github.com/Workaddict/workaddict) at `4f88b46b1e7191973ddc3311197b513e845cf1ff` (upstream package `1.0.0`); AGPL-3.0 and upstream attribution retained.

## Architecture and implementation

- React/Vite SPA with hash routing and TanStack Query, deployed as static assets. GitHub REST stores workspace and study data on the selected data repo's default branch. The demo and automated tests use synthetic stores. Workaddict profiles are local; upstream OAuth uses PKCE and a server-side code exchange. The custom Worker is optional; the application and privileged mutations never depend on an upstream server.
- `src/domain/permissions.ts`, `src/storage/repoAdapter.ts`, and `src/features/data/hooks.ts` define the policy, guarded mutations and session cache. Workers and Editors have shared visibility; Leaders alone can modify other members' work or manage the workspace. Admins of the GitHub data repository are always Leaders; only they can assign roles. Manually keep a single admin and no additional Leaders.
- `src/features/tracker/TeamNow.tsx`, `src/domain/teamNow.ts` and `src/features/tracker/TimerBar.tsx` provide live team visibility, filters, sorting, progress, and explicit description saving. `src/storage/github/githubStore.ts` checks the current branch head with ETags where available, reads the timer directory independently, and caches immutable blobs. History normally polls at a slower cadence, and a disappearing/replaced timer triggers an earlier history refresh. Stopping writes the entry and clears the timer in one Git commit; a concurrent commit causes a read/retry, not a forced push.
- `src/domain/study.ts`, `src/storage/validate.ts`, and `src/features/workgroups/StudyGroups.tsx` implement shared, group, and individual project assignments; picking/filtering new subjects does not alter historical data. `src/features/calendar/` and `src/features/stats/` use the effective team/device zone and account for entries spanning midnight. Reports deduplicate active timers by member and timer ID and update live totals at minute resolution.
- `.github/workflows/deploy.yml` publishes only built frontend assets to Pages; `login-helper/wrangler.study.toml` configures a free-tier code exchange helper. [DEPLOYMENT.md](DEPLOYMENT.md) is the owner runbook.

## Data schema and security

- Same schema version (1), entry files `entries/<login>/<UTC-month>.json`, timers `timers/<login>.json`, and unchanged `roles.json`. Optional `workspace.json.study`: `{groups: [{id, name, members, projectIds}], sharedProjectIds: [], direct: [{login, projectIds}]}`. Legacy workspaces remain unrestricted. Unknown and invalid stored fields are retained by the codecs. No inferred group assignment or data migration.
- The original data repository's GitHub metadata reported it as public, contrary to the project brief. No study records were fetched, copied, tested or modified, and no visibility settings were changed. The new login flow rejects public data repositories. Secure the old repo and review possible previous exposure before cutover.
- App roles and assignment checks are not server security. Direct GitHub Write access bypasses them. OAuth `CLIENT_SECRET` belongs in Cloudflare only; public Actions variables must never hold credentials. Review backup handling and leave optional AI features disabled unless the group wants them.

## Validation and deployment status

- Local and hosted verification status will be updated after full validation. Target Pages URL: [https://arne753.github.io/workaddict-study/](https://arne753.github.io/workaddict-study/).
- Source milestones: `3e7ad38` (permissions, data guard and live tracking) and `a7c7273` (group management, calendar and reporting). No pull request was used for initial publication to the new standalone repository. Validation commands: `npm test`, `npm run lint`, `npm run build`, `npm run typecheck -w mcp`, and `npm audit --omit=dev --audit-level=high`.

## Limitations, owner actions and review

- The polling interval is a healthy foreground target, not a latency guarantee. Inactive tabs stop polling. A very large history may take longer on first load per browser; subsequent reads use blob hashes. Workspaces with extremely large trees that GitHub truncates need a different indexing approach. Calendar blocks stack when they overlap; editing is through details, not drag-and-drop.
- Owner: secure the old repository, prepare the backup, and explicitly approve cutover. Configure the GitHub App and its helper as described in [DEPLOYMENT.md](DEPLOYMENT.md), then run a two-browser test on private synthetic data before use with real records. The test flow and demo require no original data.
- Reviewer: verify the GitHub App callback and membership model on the chosen account type; evaluate first-load cost on a sanitized copy with realistic history; review whether the direct-write trust model is acceptable. Add a server-side write authority if it is not. Review the backup and rollback before any real-data deployment.
