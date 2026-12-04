# Study edition changelog

## Source and compatibility

- Based on upstream Workaddict `4f88b46b1e7191973ddc3311197b513e845cf1ff`; original history and AGPL attribution retained.
- Uses a separate public source repository and refuses to open non-private GitHub data repositories. No production study data was accessed or changed.
- Updated the transitive PDF export sanitizer to DOMPurify `3.5.0` to clear the production dependency audit.

## Permissions and live tracking

- Workers and legacy Editors can see Team Now, entries and member filters; Team Leaders alone can manage projects and groups or mutate another member's entries or timers. Only repository owners can assign roles in the app.
- Team Now shows the whole team, with latest descriptions, current elapsed timers, today and selected-period totals, progress bars, filters, sorting, optional self hiding and synchronization status.
- Live timer reads use a conditional branch-head check and a timer directory snapshot. On-screen synchronization polls every eight seconds on a healthy connection. Active descriptions have an explicit Save action; stopping a timer records the entry and clears the timer in a single non-forced Git commit.

## Study groups, calendar and statistics

- Optional `workspace.json` assignments support multiple study-group memberships, shared subjects and direct assignments, without removing historical records or requiring a migration.
- Day, week and month calendar with project-colored blocks, filters and permission-aware entry details.
- Statistics add Yesterday and a group filter, include live time without counting saved timers twice, and split time at calendar boundaries in the effective zone.

## Distribution

- GitHub Actions builds and tests the source before deploying to Pages. An optional narrowly configured GitHub App and Cloudflare Worker handle sign-in without personal tokens once the owner configures them.
- Published and smoke-tested the Pages demo; full local and hosted test gates passed. Private workspace acceptance and owner-approved data cutover are still pending.
- Removed upstream's automatic dependency merging in the study repository and restored the validated lockfile after an automated update. Dependency PRs remain available for review.
