# Study edition changelog

## Unreleased · Exam schedule (D1)

- Add, edit and remove personal exam dates from **My exams** on the Dashboard. Older exams stay in a collapsed list.
- See each member’s next exam, including your own. Select **+N** for other subjects that day. The date changes at midnight in the workspace time zone, independently of the study period.

## Unreleased Cloudflare migration

- Fixed the private GitHub App identity check on Cloudflare Workers. The sign-in check now reports HTTP statuses without exposing credentials.
- Added an opt-in D1 backend, isolated synthetic workspace, server-checked commands, incremental sync and live notifications. Timer stops commit the session and remove its timer together.
- Reduced repeat history loads and polling. A concurrent change during trophy confirmation now prompts a refresh, leaving the ledger intact.
- Added a controlled two-account sign-in check and read-only trial, a legacy stop drain mode, and a pre-import quota check.
- Preserved the existing historical and award formats and added offline migration, encrypted backup, integrity checks and rollback export. The current release continues using GitHub storage.

## Weekly award pool from 2026-W53

- W53 features De 9 to 5'er in every workspace on Monday 4 January 2027 at 07:00 local time. From W01 on 11 January, De Babbelaar and De 9 to 5'er each have a 50% chance every week. Everyone sees the same category, including on replay. The winner receives the trophy when opening a verified Wrapped.
- De 9 to 5'er recognizes a consistent study schedule at any hour. At least four days must each include an hour of completed study. Weekly results and tooltips show a score out of 100.

## Durable timer stops

- In configured GitHub App workspaces, Stop now shows when Cloudflare has accepted the request and when GitHub has saved it. You can close the page after acceptance.
- Retry preserves the original stop time. A pending stop keeps Continue from extending the session. Team stops have a separate recovery record.

## Timer stop reliability

- Stop shows when study time is being saved and offers a retry if the write cannot be confirmed. Reopening the same workspace in the browser resumes an interrupted stop using its original end time.
- Retrying keeps the original timer ID. A saved stop stays stopped when an older timer response arrives, and Manual mode saves its time and project corrections together with the stop.

## Themes for all users

- Graphite, Nocturne, Porcelain and Amethyst are available to everyone under Settings → Appearance. Existing browser preferences and the Graphite default carry forward.

## Bookmark startup recovery

- Recover once if a cached Pages document cannot load the initial script, its imports, or the app stylesheet. The original bookmark, tracking parameters and invitation or sign-in address are kept.

## Interface redesign, second iteration

- Added a desktop sidebar, a cleaner live table with compact overflow trophies, and a Tracker with a dedicated timer display. Removed redundant descriptions from workspace pages.
- Added the experimental Graphite, Nocturne, Porcelain and Amethyst theme families in Appearance. Each supports Light, Dark and System. Theme-family preferences are local to the browser.

## Interface redesign

- Updated both themes with clearer navigation, shared controls and denser tables. Live timers, trophy counts, study totals and feature suggestions are easier to scan on the Dashboard.
- Refined Tracker history, Calendar sessions, Statistics charts and legend, project and people management, Settings, messaging and the Weekly Wrapped presentation.

## Dashboard feature suggestions

- Members can have one active proposal and cast a transparent support, neutral or against vote on each. Workspace owners can complete or delete proposals directly from the Dashboard.
- The Dashboard lightbulb links to the board and shows how many proposals still need your vote. Those proposals appear first.

## Weekly Wrapped W52 publication — December 28, 2026

- Starting with W52, De Nachtuil counts study time from 20:00 to 05:00 in the workspace timezone. Earlier weeks keep their original result and description.
- From W52 onward, Wrapped publishes at 07:00 local time from verified saved history. Sessions spanning two workspace weeks contribute no time, rankings, milestones or awards to Wrapped, even after the timer stops.
- De Comeback requires verified membership throughout the preceding local calendar week. An eligible member can still win with zero study hours in that comparison week.

## Weekly Wrapped verification and recovery — December 21, 2026

- Wrapped waits for a verified reporting week before recording an opening. Timers started after the week ended leave the recap available during normal Dashboard activity.
- Members who already opened W51 keep their opening and can replay it. Once the week is verified, existing openings qualify for any earned awards that are still missing from the ledger.

## Weekly Wrapped award corrections — December 21, 2026

- De Vroege Vogel and De Nachtuil use Dutch names in the recap, Dashboard and Lifetime Trophies. Their existing scores and saved trophies still apply.
- Starting with the December 14–20 study week, Comeback requires a verified workspace admission date before the local start of the week. Established members with zero study hours in the previous week can still win.

## Weekly Wrapped awards — December 21, 2026

- For the December 14–20 study week, De Babbelaar counts Unicode words in saved descriptions of completed sessions. Standalone punctuation and emoji contribute no points.
- De Doorzetter awards elapsed study minutes weighted by how many eligible members study at the same time. It appears in Weekly Wrapped, Dashboard trophies and the Lifetime Trophy breakdown.
- Both rules begin with the December 21 publication at 07:00 in the workspace time zone. Published earlier weeks and their confirmed trophies remain intact.

## Calendar descriptions, Tracker groups and weekly awards

- The Calendar switch now hides descriptions only. Subject, time, colors and tooltips stay visible, and the saved browser preference is retained.
- The Tracker collapses matching completed sessions by workspace day, project and description. Expand a group to view or act on individual entries; no records are combined.
- Eligible weekly award chips no longer wait for the separate lifetime trophy ledger write. Publication, winner-opened visibility and authorization checks still apply.

## Calendar text visibility

- Add a **Show text** switch in day and week views. It starts on and remembers the browser's choice. Turning it off leaves event colors, time spans, tooltips and details intact.

## Lifetime Trophies — unreleased

- Show a compact lifetime trophy count beside each Dashboard member's name, with an accessible per-category breakdown. Keep weekly chips and winner-opening rules unchanged.
- Preserve confirmed awards beyond the weekly reset. An older archive opening without a saved award result does not count as a confirmed win.

## Development workflow — 2026-12-16

- Run static and browser CI in parallel behind the same required check. Add focused synthetic regression commands and keep width-dependent messaging checks separate from the complete lifecycle.

## Weekly Wrapped, Statistics exports and mobile — unreleased

- Export the selected Statistics snapshot as Excel, OpenDocument, PDF or entries-only CSV. Reports include elapsed insights, project and member breakdowns, comparisons and session detail without legacy tag or issue columns.
- Keep Dashboard prominent on small screens, with readable leaderboard rows, touch controls, mobile project breakdowns and a message composer that follows the visual viewport.

## Dashboard navigation — 2026-12-15

- Use bottom navigation before the desktop header becomes crowded at narrow or zoomed-in widths, so Dashboard and the other workspace links stay reachable while a timer is running.

## Faster messaging sync — 2026-12-15

- Refresh messaging every 20 seconds on the Dashboard, 10 seconds in the inbox and 4 seconds in an open conversation. Pause hidden tabs, reuse the current lease, slow down on throttling, and reconcile unread badges immediately after a read is acknowledged.

## Messaging conversation recovery — 2026-12-15

- Accept GitHub's displayed login casing when opening, sending to, or marking a verified member's conversation as read. Workspace and participant checks still use stable GitHub IDs.

## Messaging recovery — 2026-12-15

- Fix a Cloudflare Worker runtime error that prevented GitHub App sessions from opening the messaging inbox. GitHub redirects still fail closed. Keep the inbox retry action compact.

## GitHub App messaging release candidate — 2026-12-15

- Connect the approved messaging drawer to the signed-in GitHub App identity through a separate Worker and D1. The release uses owner-authorized automated integration plus hosted sandbox cleanup and production configuration; synthetic keys never authenticate to this service. Real two-account acceptance remains unverified.

## Messaging and Dashboard refinement — 2026-12-14

- Add sender-specific unread badges, scoped conversation drafts, multiline keyboard composition, and compact messaging in the isolated previews. Long messages are bounded by a 16 KiB request limit; retention stays at seven days.
- Add editable workspace display names under Settings and owner controls in People without changing GitHub IDs, records, or permissions.
- Keep confirmed Weekly Wrapped trophies visible during ordinary Dashboard refreshes and avoid recomputing awards for timer description-only changes.

## Isolated messaging prototype — 2026-12-14

- Add one-to-one messages, unread badges, timestamped replies, and seven-day expiry to the synthetic Dashboard only. The existing timer, ranking, projects, and production login stay unchanged.

## Weekly Wrapped awards and trophies — 2026-12-14

- Refresh the 12 Weekly Wrapped awards, pick one eligible winner per category, and show earned trophies under Dashboard usernames after the winner opens the latest recap. Includes already-synced openings; no separate claim or data migration.

## Weekly Wrapped Dashboard banner — 2026-12-14

- Give unopened Dutch recaps a clearer Dashboard announcement with a new badge, a single full-banner action, and a theme-aware layout that respects reduced motion. Keep the compact replay and archive after opening.

## Weekly Wrapped view tracking — 2026-12-14

- Synchronize opened recaps across devices using each user's preferences in the private workspace. Record a week only when its recap loads; keep the first recorded time and preserve older local views without inventing timestamps.
- Add on-demand **Weekly Wrapped Analytics** in English under technical diagnostics for repository administrators only. The recap and viewer notice remain Dutch, and the Monday 07:00 release and archive are unchanged.

## Weekly Wrapped in Dutch — 2026-12-14

- Re-enable Weekly Wrapped in production on the existing Monday 07:00 workspace-local schedule. The large Dashboard entry remains until that account opens the recap; the compact entry then offers replay and the archive.
- Use Dutch throughout the recap and downloadable image, show only the overall workspace ranking, and remove the study-personality slide.
- Give each weekly award its own slide with one featured winner and a clear tie notice. Replace the award for most study days with **Piekdag**, the most recorded study time on one workspace-local day.

## Secure startup and history reuse — 2026-12-14

- After verifying a saved workspace and its Git tree, reuse eligible encrypted immutable study history from the same account, repository and branch. Keep current timers and writable data on their existing authenticated paths.
- When saving an already verified tab, encrypt eligible history it already loaded so the next restart can reuse it without refetching unchanged files.
- Bound local storage and fall back when cache data is missing, old, inaccessible or corrupt. Settings can invalidate the disk cache without stopping timers or removing saved sign-ins.
- Keep an in-progress saved sign-in from reopening after a lock or forget action; fall back to memory when the storage API is blocked.
- For a full local device reset, Workaddict now guides users to close all tabs for the site and clear its data in browser settings. This avoids an older open tab restoring saved credentials; normal sign-out, saved profiles, and cache-only clearing remain available.
- Verified on [GitHub Pages](https://github.com/arne753/workaddict-study/actions/runs/49249537679) as `1.0.0-study.628bd51c`. Weekly Wrapped remains off in production, including direct links; the [synthetic preview](https://5ca102f7.workaddict-study-preview.pages.dev/) retains the recap, archive and Monday 07:00 schedule.

## Browser-tab timer and owner diagnostics — 2026-12-13

- The browser tab shows the confirmed timer's elapsed time and project. It catches up on focus and restores the normal title after the timer stops or the workspace changes.
- Repository administrators can inspect storage size, sampled size history, loaded workspace counts, sync status, and request/cache diagnostics without downloading the archive. Existing API quota and rate-limit warnings remain separate.
- Recent read failures stay visible after recovery, with only a timestamp, source category and safe error label retained for the session.
- Verified on [GitHub Pages](https://github.com/arne753/workaddict-study/actions/runs/49169512848) as `1.0.0-study.69fa1d0c`. Weekly Wrapped remains hidden in production.

## Weekly Wrapped visibility follow-up — 2026-12-13

- Temporarily hide Weekly Wrapped, its announcement and archive in production. Keep the complete implementation available for synthetic preview review.
- The next preview recap publishes at Monday 07:00 in the workspace time zone, with the previous published week still available before then. Opening the recap replaces the prominent announcement with Replay. This schedule does not enable production access.
- Verified on [GitHub Pages](https://github.com/arne753/workaddict-study/actions/runs/49167610062) as `1.0.0-study.b5b61ea5`. The new build takes effect on load; already-open older tabs need a reload.

## Weekly Wrapped — 2026-12-13

- Keep ranks, awards and share images provisional until confirmed timers and history agree, including after a timer stops across a week boundary.

- Open a personalized recap of the previous complete workspace week from Dashboard. See your study time, projects, rhythm, personal bests, rankings, and team awards in a keyboard- and swipe-navigable story.
- Compare the previous week's rank and recent ranking history in each of your study groups. Archived comparisons use the current membership and leave nonparticipants unranked.
- Revisit prior weeks in the archive and download or share a locally generated personal 9:16 poster. Recaps reuse existing history, reflect confirmed corrections, and withhold verified standings and awards when data is provisional.
- Initial production rollout verified at `1.0.0-study.0c0429a5`; production visibility is managed by the follow-up above.

## Advanced Statistics — 2026-12-13

- Replace the individual entries table with elapsed-time statistics: session metrics, local-day streaks, previous-period comparisons, cumulative member lines, hourly and annual heatmaps, weekday averages, and session-duration buckets.
- Extend the sortable project breakdown with session counts and durations, study days, and recent activity. Keep archived and removed project history visible.
- Retain the original date and team filters, summary, charts, member breakdown, and reports. Individual sessions remain in Tracker, Calendar, and exports. Advanced views use the same read-only history and timer queries.
- Use the workspace reporting time zone consistently for Statistics date ranges, KPIs, chart labels, and CSV, ODS, XLSX, and PDF exports. The device override still applies elsewhere and remains the report fallback for workspaces without a configured zone.
- Speed up cached Statistics filter changes by reusing axis labels and settings while refreshing chart values.
- Keep comparisons monotonic through clock changes, flag partial history as provisional, and prevent older browsers from widening historical-project selections on rollback.

## Dashboard loading and recovery — 2026-12-09

- A stalled GitHub read now times out instead of leaving Dashboard totals loading indefinitely. The Dashboard explains the failure and lets you retry failed reads without signing out, reloading or changing your date range.
- Invalid timestamps cannot invalidate All time or mask valid activity. Standings still wait for a complete snapshot; the normal view and request optimizations are unchanged.
- CI runs synthetic WebKit checks for the Dashboard, saved periods and sign-ins, navigation, timers and mobile touch. Pinned a patched ExcelJS archive dependency to clear the high-severity production audit gate.

## Project deletion dialog — 2026-12-07

- Load the full preview automatically and confirm with one click, without typing anything. If the preview goes stale, refresh it without retrying the delete.
- In the disposable demo, prevent duplicate commits and reject writes that try to restore deleted project references. Refresh project, activity and favorite caches after success. GitHub workspaces remain preview-only.

## Bulk project administration — 2026-12-07

- Filter Projects by name, prefix/suffix, multiple direction codes, group, archive status and access. Select the current page or every match; a batch excludes hidden selections unless explicitly included.
- Preview bulk color and name edits, archiving/unarchiving, shared and group-only assignment, and automatic exclusive assignment from recognized codes. Paste up to 500 projects and correct individual rows before saving.
- Project batches use one guarded workspace write. Existing IDs, entries, running timers, favorites and unrelated metadata remain unchanged.
- GitHub administrators can preview the impact of permanent deletion. GitHub execution stays blocked because older browser releases still have direct write access. Backed-up execution is exercised only in isolated, disposable demo memory.

## Dashboard project breakdown and API usage — 2026-12-06

- Dashboard bars show project-colored time, scaled to the top member. Hover, focus or tap to see exact project durations and personal percentages, including active, archived, removed and unassigned project time.
- Restore the saved Dashboard period on the first render. Use a loading state instead of partial standings on cold visits; show cached standings immediately when available.
- Workers see Dashboard, Tracker, Calendar, Statistics and Settings. People and Projects, including old direct links, remain available to authorized Team Leaders and repository admins only.
- Statistics reuses cached history on navigation, updates filters locally and offers Refresh statistics instead of polling history in the background. Shared timer sync remains unchanged.
- Repository admins can see their signed-in GitHub user's real API usage and rate-limit status in Settings. No monitoring requests, schema migration, OAuth changes, or production-data writes.

## Performance and description autosave — 2026-12-06

- Confirm descriptions in Dashboard and Tracker with Enter, Tab or a click away. Escape cancels an unsubmitted edit. Failed saves keep the draft, and Stop saves the latest description without replacing or duplicating the timer's entry.
- Deduplicate concurrent GitHub reads and reuse immutable tree/blob versions and validated history. Continue checking foreground timers every eight seconds. Cache data and drafts in memory for the active account and workspace, separately from the encrypted sign-in vault.
- Keep timer ticking separate from tracker controls and historical report calculations. Reuse tracker row lookups, preload secondary page code on navigation intent, and load export code only when needed.
- No data migration or change to the GitHub App, login helper, or persistent sign-in policy.

## Dashboard ranking, date ranges and project favorites — 2026-12-06

- Dashboard ranks all current members by study duration, including running timers and zero totals, while keeping current activity visible in historical periods. Progress bars scale against the leaderboard maximum.
- Dashboard and Statistics share a compact calendar and presets, including Last year and a custom range. Dashboard remembers each account's last choice per workspace on this device.
- Star projects in the timer, manual entry, running-session and entry-edit project pickers. Favorites are saved by project ID in optional per-user files on the workspace branch. Group restrictions and archived-project rules still apply.
- No production data was accessed for this release, and no schema, authentication, deployment-variable or Worker change was needed.

## Production launch preparation — 2026-12-05

- Recorded the owner's successful two-account sandbox acceptance separately from the independently verified production backup, data compatibility, access model and public deployment checks. No study records, projects or historical identities were changed.
- Added a demo-only preview on a separate origin, an isolated PR build artifact, a main-only production release guard and a read-only tool for verifying restored Git snapshots. Documented backups, invitations, cutover and rollback. The owner still needs to select the production repository in the existing App and confirm live production sign-in.

## Time entry editing — 2026-12-05

- Start, end, and duration select on click and accept free typing. Use `0900` or `09:00` for clocks and `1:10`, `1h 10m`, or `70m` for durations. Enter or valid focus loss confirms; Escape cancels the draft. The dialog and manual form use the same parsing and keep drafts until saved.
- Future and overnight completed entries are supported. An earlier end clock means the next day; changing the duration keeps the exact start and calculates the end. Running timers still reject future start and end times.
- Unsaved changes and failed writes no longer appear in totals. Confirmed edits update Tracker, Calendar, Statistics, and Dashboard. Date changes across storage months move the existing entry in one write without duplicating it.

## Study interface redesign — 2026-12-05

- Replaced Team Now filters with a compact live Dashboard of all members, daily totals and progress, and in-place editing of your live timer description. Tracker no longer duplicates the dashboard.
- Replaced weekly day cards with a seven-column hourly grid and added a full-width day view. Sessions use real start times and elapsed heights, with daily totals, overlap lanes, local midnight and clock-change handling, zoom, and member selection. Month remains available.
- Added People for roles and individual or bulk group membership. Projects now requires an explicit access choice for creation and can move selected shared projects into one or more groups in one workspace write. Legacy Editor is treated as Worker; only GitHub repository admins can assign roles.
- Removed visible tags, issue and board inputs, and AI/MCP setup without migrating legacy metadata. Moved backup, import and historical reassignment into a collapsed admin section. Existing GitHub App configuration, persistent sign-in, and live polling are unchanged.
- Updated study help, invitations, and the [synthetic screenshot gallery](docs/screenshots/README.md). Two-account GitHub acceptance remains pending.
- Updated compatible transitive dependencies flagged by the audit. Retained ExcelJS export; the remaining moderate `glob` advisory has no compatible fix in its archive dependency tree.

## Live OAuth fix — 2026-12-04

- Fixed a Cloudflare compatibility error that stopped the hosted Worker before it contacted GitHub. Outbound exchange now uses manual redirect handling and rejects redirects without forwarding the credentials.
- Added allowlisted sign-in diagnostic codes and actionable advice for OAuth state, callback, exchange and GitHub API errors. The deployed smoke now checks that GitHub rejects an inert authorization code through the live Worker.
- Documented the owner's persistent sign-in policy: no scheduled expiry and no stored refresh tokens. Real App-user sign-in and cross-account sandbox acceptance remain to be verified.

## Production readiness follow-up — 2026-12-04

- Prepared a verified-private synthetic GitHub workspace and a two-account acceptance runbook; the original repository was not accessed or changed. Real GitHub App sign-in and cross-account live writes are still pending.
- Removed upstream App/Worker defaults, bound sign-in attempts to the exact callback with PKCE and state, and made saved-workspace renewal explicit and same-account. The Worker requires both origin and callback allowlists and drops refresh tokens. Unconfigured builds contain no OAuth helper destination.
- Added a bulk group-save option to remove selected projects from shared access in the same workspace commit. Historical identity mapping now checks preview revisions/counts, rejects duplicate IDs, and verifies destinations of Clockify entries.
- Updated Study links, onboarding, optional AI guidance and the private vulnerability reporting link. Added [REVIEW.md](REVIEW.md), a public boundary smoke check, and a private backup, cutover and rollback procedure in [DEPLOYMENT.md](DEPLOYMENT.md).
- Verified 1,113 tests, lint (0 errors), builds/type-checks, zero production audit vulnerabilities, and local Worker CORS/callback rejection. See [HANDOFF.md](HANDOFF.md) for what remains unverified.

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
