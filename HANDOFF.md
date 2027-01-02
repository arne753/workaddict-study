# Workaddict Study handoff

Development and release verification: [focused synthetic checks, Linux parity and the release ledger](docs/development-workflow.md).

## Exam schedule · isolated draft

[Try the exam sandbox](https://workaddict-study-exams.arne753.workers.dev/#/dashboard) and [open a second window as Alex](https://workaddict-study-exams.arne753.workers.dev/?as=alex#/dashboard). No credentials are needed. Everyone can switch fixture identities, so use fictional data only. Open **My exams**, choose a subject and date, and save. Look for Sam’s **Today**, Kim’s **+1**, your own upcoming exam and Alex’s empty row. The January 2 seed includes a week of Today examples. Changes are shared.

The exam branch builds on the same source tree as merged PR #51. Its separate Worker and database contain synthetic data only. The D1 cutover and the original lab are outside this work. Keep the exam PR in draft until the owner approves this sandbox and confirms a successful D1 cutover. See [release gates](DEPLOYMENT.md#exam-schedule) and [checks](REVIEW.md#exam-schedule). Earlier cutover notes below describe their original candidate.

## Cloudflare migration draft

The [public D1 sandbox](https://workaddict-study-d1-lab.arne753.workers.dev/#/dashboard) is shared and synthetic. The current production deployment remains GitHub-backed. See [measurements and architecture](docs/cloudflare-study.md) and [approval, release and rollback](DEPLOYMENT.md#cloudflare-d1-cutover). Keep [source PR #51](https://github.com/arne753/workaddict-study/pull/51) in draft until the release checks pass. Use its release ledger for the candidate checks and matched preview. The owner approved the sandbox UI and controlled cutover. Keep the approved identity map and restore-tested backups private. Capture fresh backups after fencing. The private identity check now uses the same redirect policy as the public exchange. Require both real App proofs in order before freezing Git, then verify both on the read-only Pages trial before releasing writes. Do not mix the public fixture service, locked rehearsal, synthetic-only CI preview and production bindings.

## W53 award pool

- W53 always selects De 9 to 5'er. W01 (published 11 January 2027) starts the 50/50 draw. The versioned pool in `src/domain/wrappedAwardIds.ts` uses the GitHub repository ID, exact branch and ISO week. The in-memory demo has its own constant identity. Append future versions with a new start week and version. Keep prior versions and hashing unchanged. No draw requests or draw writes are needed.
- The routine score merges overlapping completed sessions, splits at local day and offset boundaries and smooths 48 elapsed-time bins with circular weights ¼, ½, ¼. Normalize each qualifying day, average all pairwise histogram intersections and round to hundredths out of 100. Ties favor more qualifying days and then the existing login order. No total-hours tie-break. Partial first and last nights can differ from full overnight profiles because Wrapped excludes sessions crossing a week boundary.
- Opening proof, badge and lifetime calculations share the same selection. The decoder hides unselected awards from older clients while preserving their raw ledger entries. An existing verified opening can recover a missing routine win on dashboard refresh or archived replay.

## Cloudflare timer stops

- The earlier browser transaction could be interrupted before its final ref update. A local journal alone required a return visit. No individual production incident was inspected.
- The timer Worker accepts only signed-in App stops for an allowlisted repository ID and branch. A SQLite Durable Object commits encrypted work and an alarm together. GitHub remains authoritative. See [deployment and rollback](DEPLOYMENT.md).
- Recovery still depends on browser storage before acceptance. A close before local encryption finishes, unavailable storage, or a switch to an older client can lose the intent. Concurrent devices race for the same GitHub timer ID. The first valid commit wins. Stopping cannot reconstruct a discarded or independently replaced timer.

## Timer stop reliability

- The Tracker, header, Manual form and close-page prompt use the same own-timer stop request. GitHub workspaces keep an encrypted unresolved request in browser storage by repository, branch and signed-in member. Reopening resumes pending work, and a failed request offers Retry stop.
- The guarded repository transaction still saves one entry and clears its timer in a single non-forced commit. An already committed retry confirms that entry when it can match the ID and end. Manual corrections join the same transaction.
- A closed browser can finish an interrupted request after the workspace reopens on the same origin. Recovery needs the saved vault or the same tab-only credential and the encrypted request in browser storage.

## Themes for all users

- Theme family selection and application are independent of workspace roles. The existing browser-local family and Light, Dark or System preferences keep their original keys and defaults.

## Bookmark startup recovery

- The Pages build emits an independently cached recovery document, generated from the same app HTML. Startup uses it after an initial script or stylesheet load failure and restores the original address before React starts. When recovery itself fails, the page offers a retry.
- Small redirects at the two previous public entry filenames repair cached shells from immediately before and after the redesign. The verification script checks the initial entry, its imports, the stylesheet, and a pre-recovery OAuth callback.

## Interface redesign, second iteration

- Review the twelve-member synthetic workspace through the isolated PR preview at `/?review=1#/dashboard`. Open **Settings → Appearance → Themes** to switch families. The standard demo remains available at the same origin without the review query parameter.
- The theme picker checks confirmed repository-owner access in a GitHub workspace and is available to the isolated demo. It uses a browser preference separate from the existing Light, Dark and System choice. Owner inspection is pending.

## Interface redesign

- The presentation uses shared theme tokens and page-specific layout rules. The isolated preview at `/?review=1#/dashboard` seeds extra proposals and longer labels in the existing in-memory demo. Use **Try the demo** to enter it.
- The source PR contains the before-and-after gallery and verification record. Owner inspection of the isolated preview is pending.

## Dashboard feature suggestions

- The optional branch-scoped `suggestions.json` holds one active proposal per member and one vote per account per proposal. Closing a proposal removes it from the board and frees the author's slot. Git commit messages distinguish completion and deletion.
- The Dashboard picks up proposal changes through the existing history refresh across all date ranges. It compares the loaded board's revision with the observed file revision and checks branch head after writes. The first suggestion creates the file.
- The header shortcut and board share the same query. Unanswered proposals exclude the signed-in member's own and appear first. A pending vote updates both views immediately. If a vote saves and its refresh fails, the board keeps that vote visible until the next successful read.

## Weekly Wrapped W52 publication — December 28, 2026

- De Nachtuil adds the hours from local midnight to 05:00 from W52 onward. Historical weeks retain their original hour window and trophy IDs. De Vroege Vogel still starts at 05:00.
- The optional `nightOwlOvernight` field confirms the updated award without replacing older ledger fields. The Dashboard can confirm the W52 winner from an existing verified opening, including after rollover. Replaying a verified archive can also reconcile later weeks.
- From W52 onward, story, comparisons, awards and opening transactions share the completed-session filter. Sessions whose recorded intervals cross local Monday midnight are excluded from Wrapped. Tracker, Calendar and Statistics use the original records and durations.
- The optional `completedWeekViews` preference field and `completedWeekAwards` ledger field record W52 and later openings and grants in the same guarded write. The transaction verifies the week and member’s awards against the story they opened. New Comeback confirmations include the workspace timezone so the comparison week can be validated against the same calendar after reload. W51 keeps its original rule, openings, ledger confirmations and recovery.

## Weekly Wrapped verification and recovery — December 21, 2026

- Wrapped verifies each selected week against timer starts and history from a matching snapshot. A timer that crosses the reporting boundary holds verification until its activity reconciles. A provisional story records no opening.
- W51 recovery uses the existing opening markers and guarded award ledger, including after rollover. Members who already opened continue to see the replay button. Missing earned awards can be recorded once, with existing grants and opening times retained.

## Weekly Wrapped award corrections — December 21, 2026

- The renamed De Vroege Vogel and De Nachtuil retain their award IDs. Comeback's December 14–20 eligibility uses verified membership timestamps from the existing branch-local award file. An unknown date excludes the candidate until the owner can verify it.
- Corrected Comeback confirmations use an optional `comebackWinners` field. Lifetime Trophies retains earlier confirmed results and uses the corrected confirmations from W51 onward. The file preserves a previous browser's raw entries.

## Weekly Wrapped awards — December 21, 2026

- The December 14–20 study week publishes December 21 at 07:00 workspace-local time. De Babbelaar uses Unicode default word boundaries so different browser versions score the same descriptions. De Doorzetter uses exact weighted elapsed time and merges overlapping sessions for each eligible member.
- Current chips and lifetime counts use the existing winner opening and trophy ledger. The optional `babbelaarWords` field stores word-rule confirmations under the existing De Babbelaar award ID in the app. Older clients preserve the field when writing their own results.
- Dashboard uses confirmed ledger entries as opening evidence and reuses the existing preference lookup to recover openings recorded while provisional or in an earlier browser release.

## Calendar descriptions, Tracker groups and weekly awards

- **Show descriptions** replaces **Show text** in day and week views, using the existing browser-local key. The switch leaves subject, time, member and tooltip information intact.
- The Tracker groups completed sessions within the existing workspace day buckets. Expansion is held in the UI across refreshes and rows still use their original permissions and mutation paths.
- The Dashboard can display verified weekly chips once the ledger transaction has checked the fresh branch inputs and opening markers. It does not wait for the commit response or advance the lifetime counter early. No polling or persistence format changed.

## Calendar text visibility

- **Show text** affects only day and week event labels. The choice lives in browser-local preferences, not workspace data. Month labels, accessible names, tooltips and entry details remain unchanged.
- The mobile regression checks layout, colors, tooltips and details with text hidden. The Calendar component regression covers the default, persistence on remount and all three views.

## Lifetime Trophies — December 16, 2026

- The Dashboard combines current unlocked awards with the optional branch-local `wrapped/awards.json` ledger. Each category counts once per week per normalized member login; display-name and Dashboard period changes do not affect it. No identity mappings are inferred.
- The recap archive is calculated on demand. A saved opening establishes visibility but does not identify which categories were won. Recover already-opened awards while their week is still published and verified; do not score older archived weeks to backfill the ledger.
- Existing history refreshes discover the ledger. A current opening confirms eligible awards from the same Git snapshot and in the same commit as the view marker. Already-opened current awards can be recorded in one guarded batch. No additional polling, per-member history requests, new service, Worker changes or migrations are required.

## Wrapped, export and mobile candidate — December 16, 2026

- Statistics exports reuse the displayed filter scope and snapshot. The main totals include the same live and future-dated records as the page; advanced sheets use the page's elapsed-period rules. CSV remains a flat file of sessions with exact duration values and local and UTC timestamps.
- The mobile suite covers 320/375/390/430 CSS pixels, light and dark themes, Administrator and Worker accounts, and simulated keyboard occlusion in the isolated messaging preview. It is not physical-device acceptance.
- Release is Pages-only. Require exact-head CI, independent review and a matching isolated preview before merging. See `DEPLOYMENT.md` for owner actions and recovery.

## Dashboard navigation — December 15, 2026

- Pages-only CSS fix: the header switches to bottom navigation earlier, reduces desktop spacing near the breakpoint and lets the timer description shrink. Dashboard remains the first link for every workspace role. No route, Dashboard data, timer behavior, credentials or stored data changed.

## Faster messaging sync — December 15, 2026

- Pages-only change: 20-second Dashboard/companion inbox, 10-second open inbox, and 4-second thread polling. Opening, switching, and returning refresh without overlapping polls. The production Worker, schema, retention, login and independent disable switch are unchanged.

## Messaging conversation recovery — December 15, 2026

- The Dashboard can pass a mixed-case GitHub login to the messaging Worker. The original validator returned HTTP 400 before querying D1. Validate GitHub login spelling and normalize its case before checking self and looking up the peer in the signed workspace roster. The Send guard is unchanged; no schema or session changes are needed.
- After rollout, open an affected conversation from the existing Dashboard. Empty threads should show “No recent messages” and enable Send when text is entered. Real two-account production delivery still requires a user check.

## Messaging recovery — December 15, 2026

- The deployed Worker failed during session exchange because Cloudflare does not accept `redirect: 'error'` for outgoing fetches. The hotfix uses `manual` and rejects every non-success response without following redirects. Existing saved sessions need no change.
- After rollout, use the existing signed-in Dashboard and retry the inbox once. Confirm the eligible-member icons return. A sandbox rejection probe and synthetic browser checks cannot confirm live authenticated delivery.

## GitHub App messaging release candidate — December 15, 2026

- The separate service exchanges the existing GitHub App user token for a one-minute messaging lease after checking the App installation, private repository, and writable collaborator roster. The delivery database contains numeric GitHub account IDs, not GitHub or messaging credentials. The normal Pages build stays disabled without its production Worker setting.
- The dedicated sandbox Worker and D1 are deployed. The owner authorized automated production-path integration for this release only; real two-account acceptance remains unverified.
- See `DEPLOYMENT.md` for the release gates, independent messaging kill switch, and manual follow-up. Neither a synthetic preview nor a management credential proves a GitHub App sign-in.

## Messaging refinement — December 14, 2026

- Continue owner evaluation using the two isolated links in `DEPLOYMENT.md`. Messaging stays disabled in the production build. One optional branch-scoped preference file holds display names, separate from favorites and Wrapped views; no study data migration is needed.
- Trophy verification still reconciles timer/history revisions, but the Dashboard retains the confirmed same-week result while it waits. The award query only changes when scoring, roster, or viewed-state inputs change.

## Direct messaging prototype — December 14, 2026

- The Dashboard header badge and member-row buttons open a lazy messaging drawer only in synthetic demo builds. The hosted Worker preview uses a dedicated test database and synthetic keys; the separate, network-blocked Pages preview simulates messages locally. No production rollout or GitHub credential exchange is included.
- Owner walkthrough, credentials location, cost estimate, and teardown are in `DEPLOYMENT.md`. Verified results and remaining live checks are in `REVIEW.md`.

## Wrapped trophies — December 14, 2026

- The latest published week drives Dashboard trophies regardless of the period filter. Trophies use existing view markers and reset at Monday 07:00 workspace time; archive openings do not unlock the current week. Older recaps remain playable with the current award rules.
- Roll back the source PR only. Do not remove preference fields or reset sign-ins.

## Weekly Wrapped Dashboard banner — December 14, 2026

- Only the unopened Dashboard entry changes. The whole banner opens the recap; the compact replay, archive, workspace-local Monday 07:00 release, and per-account view tracking stay unchanged.
- Roll back the source PR only if needed. No preference cleanup, credential reset, or workspace migration is required. See [visual review and release checks](REVIEW.md#weekly-wrapped-dashboard-banner).

## Weekly Wrapped view tracking — December 14, 2026

- Opening a loaded Dutch recap immediately switches the Dashboard entry to replay. Once the opening is saved in the private workspace, other devices show the compact entry for that account. A failed write keeps the local marker and original pending time for retry.
- Repository administrators can expand **Weekly Wrapped Analytics** under **Settings → Workspace diagnostics**. The English report shows view rates and member status against the current roster, with manual refresh and prior tracked weeks. “Not recorded” is not proof that someone did not open a recap. Older browser-only markers have no original opening time.
- Existing favorites, the archive, Monday 07:00 publishing, Statistics, timers and encrypted history stay intact. Rollback is source-only; do not delete stored preference fields or reset sign-ins. See [review and release evidence](REVIEW.md#weekly-wrapped-view-tracking).

## Dutch Weekly Wrapped follow-up — December 14, 2026

- This follow-up lifts the previous production pause. The standard Pages build and isolated synthetic preview enable Dutch Wrapped, with the latest completed week released at Monday 07:00 in the workspace time zone. Before then, the button and archive show only previously published weeks.
- The initial Dutch release kept viewed state in the browser, scoped to account, repository, branch and week. The view-tracking follow-up synchronizes it across devices using workspace preferences.
- Wrapped now shows overall rankings and individual award slides, including **Piekdag** for the most recorded study time on a local day. The personality slide is removed. Statistics, owner diagnostics, vault and workspace storage are unchanged. See [review and release evidence](REVIEW.md#dutch-weekly-wrapped-follow-up).

## Secure history cache release — December 14, 2026

- [PR #18](https://github.com/arne753/workaddict-study/pull/18) is live at `1.0.0-study.628bd51c`. Independent review found no remaining critical/high issues at `6d233de`, matching [CI](https://github.com/arne753/workaddict-study/actions/runs/49248453076) and the [isolated preview](https://5ca102f7.workaddict-study-preview.pages.dev/). [Pages](https://github.com/arne753/workaddict-study/actions/runs/49249537679) and public smoke verified the deployed SHA, with no production workspace access or real OAuth.
- Advanced Statistics and the own-tab timer are live; diagnostics require current repository administrator access. Weekly Wrapped was still off in this release. Reload an already-open older tab to load the latest safeguards and features.

- Cache activation follows the existing authenticated adapter initialization and requires an unlocked saved profile with the verified GitHub login, private repository permissions, branch and matching credential. Persist only encrypted archive blobs referenced by the latest authorized Git tree; no cache writes back to study data. Architecture, performance and release evidence are in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).
- Saving a tab can promote its bounded eligible in-memory history to encrypted storage after profile authorization. The restart harness verifies actual ciphertext persistence before closing the preparatory browser and counts oversized-file fallback separately. The routine Chromium case reused all 288 eligible archive files; the 50,000-entry case reused all 255 eligible files and fetched the 45 larger files normally.
- `STUDY_BENCH_CACHE_SCOPE=1` exercises same-browser account replacement, workspace switching, revoked access, sign-out and older-tab cache fencing against two synthetic repositories. It also runs in the full WebKit browser gate. A scoped browser pass does not replace the required main-targeted CI, security review, or deployment evidence.
- The previous browser release continues using its memory cache and existing vault schema. Source rollback does not require a repository repair or a fresh sign-in. The new encrypted disk generation can be invalidated in Settings or by sign-out. See [SECURITY.md](SECURITY.md) for the same-origin limitations.
- For a full local reset, follow the browser guide: close every tab on the origin, then clear site data. Ordinary sign-out and cache-only cleanup are separate. A source-only cache rollback uses `69fa1d0c` as the pre-cache reference and keeps both the browser-managed reset and production Wrapped flag; see [recovery](DEPLOYMENT.md#routine-development-and-releases). Do not roll back data, revoke saved sign-ins, or change the App or Worker.

## Timer and owner diagnostics release — December 13, 2026

- [PR #17](https://github.com/arne753/workaddict-study/pull/17) is live at `1.0.0-study.69fa1d0c`. Independent review and [exact-head CI](https://github.com/arne753/workaddict-study/actions/runs/49168464766) matched `b96fb88` and its [isolated preview](https://73cb61ee.workaddict-study-preview.pages.dev/). [Pages](https://github.com/arne753/workaddict-study/actions/runs/49169512848) and the public demo independently verified the served build and confirmed Wrapped remains hidden.
- The title reads confirmed own timer and project data from the session query cache without setting a query function or making requests. Settings validates actual repository administrator permission and stores only bounded numeric size samples and allowlisted terminal sync error categories. Optional source metadata is requested only after a successful manual authorization check.

## Weekly Wrapped visibility follow-up — December 13, 2026

- [PR #19](https://github.com/arne753/workaddict-study/pull/19) is live at `1.0.0-study.b5b61ea5`; [Pages](https://github.com/arne753/workaddict-study/actions/runs/49167610062), the served version and public demo confirmed no Wrapped button, announcement, archive or direct URL access. The previous working source was initial Wrapped release `0c0429a5`.
- Independent review and [exact-head CI](https://github.com/arne753/workaddict-study/actions/runs/49167069253) covered `d24287d`. Its [matching isolated preview](https://e8c8d57a.workaddict-study-preview.pages.dev/) keeps the complete recap, with Monday 07:00 workspace-local release. This clock never enables production. Further Wrapped design work is out of this rollout.

## Weekly Wrapped rollout — December 13, 2026

- The Dashboard trigger is scoped to account, workspace branch and completed workspace week. The story is lazy and uses Dashboard's existing historical and timer snapshots; it adds no timer mutations, weekly repository writes or background polls. [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) records synthetic measurements and staged deployment gates.
- Group rankings compare each selected group independently, with the current-roster limitation visible. Switching scopes reuses already derived history. Unranked weeks are not substituted with a position, and provisional data cannot produce verified rankings or awards.
- [Exact-head CI](https://github.com/arne753/workaddict-study/actions/runs/49162364374) and the [R2 preview](https://d523ca0c.workaddict-study-preview.pages.dev/) matched `4f5e090` before the independently verified initial release. That preview predates the 07:00 timing change.

## Advanced Statistics candidate — December 13, 2026

- Release 1 tracks its scope, test evidence, benchmark results, and remaining gates in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md). It starts from independently verified Pages source `08edbe17`. Statistics and exports still use the existing workspace queries; the new analytics modules have no storage write path.
- The date picker, KPIs, charts, advanced views, and exports use the configured workspace time zone even when the device override differs. Standard reports retain future-dated entries; achievements and advanced charts use elapsed time. The chart and export regressions use intercepted synthetic requests; review screenshots use the in-memory demo only.
- Statistics reuses date-axis labels when filters change only the data. A same-fixture WebKit run improved the cached group median from 261 ms to 138 ms, still above the 100 ms target. All three browser engines verified zero filter and tooltip requests.
- [Advanced Statistics #15](https://github.com/arne753/workaddict-study/pull/15) is live at `1.0.0-study.dea1ef88`. Fresh-context review, [exact-head CI](https://github.com/arne753/workaddict-study/actions/runs/49154026463) and [isolated preview](https://12a0edfe.workaddict-study-preview.pages.dev/) matched `fc18b8e`; [Pages](https://github.com/arne753/workaddict-study/actions/runs/49154589607) and public smoke verified the merged revision. See [the staged release process](DEPLOYMENT.md#staged-release-review).
- [Timer and diagnostics #17](https://github.com/arne753/workaddict-study/pull/17) and [secure startup cache #18](https://github.com/arne753/workaddict-study/pull/18) follow the visibility fix in order. The two measured performance exceptions are accepted. GitHub safeguards, exact-head verification, tests, synthetic preview and production data isolation are unchanged.

## Status

**The owner reports that production is active and working.** The owner also reports completing the real two-account acceptance in the private sandbox with a friend. The earlier, separately authorized cutover independently verified production privacy, collaborator roles, data compatibility and recovery. The Dashboard and favorites release did not access the production data repository. The OAuth App, non-expiring authorization policy, Worker and deployment variables were left unchanged.

- Site: [Workaddict Study](https://arne753.github.io/workaddict-study/). Source: [arne753/workaddict-study](https://github.com/arne753/workaddict-study), `main`.
- [Synthetic-only preview](https://workaddict-study-preview.pages.dev/) runs on a separate origin with no production App configuration and no API connections. Candidate PRs produce the `study-synthetic-preview` artifact. Do not use any real credentials there.
- Authentication: [`workaddict-study-by-arne753`](https://github.com/apps/workaddict-study-by-arne753), [Study Worker](https://workaddict-study-login.arne753.workers.dev), callback `https://arne753.github.io/workaddict-study/`.
- Owner setup, two-account script, identity rehearsal, and backup/cutover/rollback: [DEPLOYMENT.md](DEPLOYMENT.md).
- External reviewer conversation and evidence: [REVIEW.md](REVIEW.md). [CHANGELOG.md](CHANGELOG.md) covers the release changes.
- Upstream: [Workaddict/workaddict](https://github.com/Workaddict/workaddict) at `4f88b46b1e7191973ddc3311197b513e845cf1ff` (upstream package `1.0.0`); AGPL-3.0, attribution and commit history retained.

### Dashboard Safari report — December 9, 2026

A stalled archive read reproduced in both WebKit and Chromium, not just Safari. The Dashboard now times out and offers an in-page retry. Playwright used synthetic roles and sign-ins; the reporting user's cause remains unverified. Once Pages publishes the fix, ask the reporter to reload once, leaving cookies and the saved sign-in alone. If the problem persists, request the Safari/macOS version and the exact message or a sanitized console error, not workspace data.

## Implementation and trust boundary

React/Vite on static Pages, hash routing, TanStack Query for workspace-local read caches, and the GitHub REST API for repository data. The Cloudflare Worker holds the App client secret and only exchanges OAuth codes. It does not store data or act with an installation credential. OAuth requires state and PKCE S256 tied to the exact callback. The owner intentionally turned off scheduled GitHub App user-token expiration. Saving a workspace on a trusted device stores the access token in the encrypted vault, never a refresh token. Replacing a rejected App credential requires the same GitHub account and an unlocked vault. Revoke the App authorization promptly after device loss or credential compromise.

## Project deletion dialog — December 7, 2026

- The deletion dialog loads its preview on open and offers **Cancel** or **Permanently delete**. It preserves the project, entry, member, duration, date and timer details. A failed stale operation shows the refreshed preview and never retries deletion on its own.
- The disposable demo rejects duplicate confirmations and commits the backed-up deletion and the stale-reference guard together. The Projects, history/report, and favorite caches refresh afterward. GitHub deletion remains blocked: only an enforced write boundary can prevent old signed-in clients from writing directly. See [the required architecture](DEPLOYMENT.md#enabling-github-backed-permanent-deletion).

## Bulk project administration — December 7, 2026

- **Projects** supports combined filters, visible-page or all-match selection, and previews for edits, archive/unarchive, creation and access changes. Filter-hidden selections are excluded by default. **Detect study groups from names** recognizes six configured codes and leaves unknown, ambiguous and unmapped rows unchanged. Discovered extra abbreviations are filter-only.
- Manager writes use the existing `workspace.json` SHA guard and recheck the preview against the latest selected projects. An unrelated workspace update can survive retry; changed targets, duplicates and invalid stored metadata are rejected. No schema, auth, hosting configuration, polling, or data migration was needed.
- **Permanent deletion is preview-only in every GitHub workspace.** The adapter, not just the button, refuses it. Older authenticated clients can validate a project before a write to a different file, so a deletion commit alone cannot stop a later stale write. No manual flag, mass sign-out or production permissions change was introduced. See [DEPLOYMENT.md](DEPLOYMENT.md) for what would be required to enable it safely.
- Chrome tested 56 projects and 11,520 generated entries, with separate synthetic admin/Leader/Worker sessions. A disposable in-memory demo also exercised deletion and recalculation. The private sandbox check was metadata-only; no production records were accessed. Evidence and release links are recorded in [REVIEW.md](REVIEW.md) and the associated source PR.

## Dashboard project breakdown and API usage — December 6, 2026

- Dashboard waits for the workspace, roster, timer snapshot and full-history data before showing cold standings. The saved relative period was already restored synchronously; the old live-only/zero totals were the loading jump. Warm navigation and filter changes reuse the session cache, and each clock tick adds only live deltas to the historical project breakdown.
- People, Projects and `/groups` require the existing workspace-management permission; Workers still have project selection, favorites, Team Now and reports. The tour omits administrative stops for Workers. Repository-level privileges and the adapter's independent mutation guards are unchanged.
- Statistics refreshes stale history on entry or focus, or with **Refresh statistics**. Filter changes and local updates reuse cached data. The shared eight-second foreground timer refresh and refresh-on-stop behavior remain active.
- Settings shows the signed-in GitHub user's **core** REST quota only to a repository admin. It passively reads allowed response headers, including on conditional responses when present. Values stay in the current adapter's memory; a missing reading, five-minute-old reading, primary exhaustion and secondary throttling are shown separately. No telemetry or monitoring network requests.
- Chrome verification and before/after measurements are in [REVIEW.md](REVIEW.md). This release tested synthetic sessions and read only sandbox repository metadata. It did not touch production records, the GitHub App, login Worker, saved sign-ins or running timers. The earlier real two-account test remains owner-reported.

## Performance and description autosave — December 6, 2026

- Tracker and Dashboard confirm running descriptions on Enter or focus loss (including Tab); Escape drops the unsubmitted change. Press Enter to retry a failed write. A Stop uses the latest draft in the same guarded commit that records the entry and clears the running timer. Finished entry descriptions follow the same confirmation keys.
- The HTTPS API and Git layouts are unchanged. Timers still poll every eight seconds in a visible tab. Dashboard, Calendar, and Statistics reuse validated monthly history and do not rescan all records on each clock tick. The first exact report can still require older blobs: the existing schema has no trusted end-date index, and historical intervals can span months.
- Private records and unsent drafts are memory-only and scoped to the open session. Browser reload requires fetching data again; saved sign-ins still use the separate encrypted vault and remain non-expiring as configured. No production data was used for development or verification.
- See [benchmark and verification evidence](REVIEW.md#performance-and-description-autosave--december-6-2026). Source release and rollback follow [DEPLOYMENT.md](DEPLOYMENT.md#routine-development-and-releases).

## Dashboard and favorites — December 6, 2026

- Dashboard ranks the current team by elapsed study time in the selected range, breaking ties by login. It includes zero-time members and preserves current activity independently of the range. Statistics still has its analysis filters and includes historical accounts when not filtered; compare totals for the same members and filters.
- Dashboard and Statistics share a Monday-first calendar and zone-aware bounds. Dashboard remembers the preset or custom dates on this device per login, repository and branch. Relative presets move with the reporting date. Past two weeks includes today and the 13 preceding calendar days. All time includes future saved entries.
- Favorite IDs live in an optional `preferences/<login>.json` on the workspace branch. The adapter resolves the owner from the signed-in identity and checks current project access in the same guarded write. Changing a favorite touches only that preference file. Other devices pick up the change when they open or refocus the picker; the demo intentionally does not persist favorites when reloaded.
- No schema change or deployment-time data write is needed. Older clients ignore preference files, and a rollback should leave them in place. GitHub collaborators with repository access can read preference records; the in-app owner restriction is not a GitHub access boundary.
- [Synthetic screenshots](docs/screenshots/README.md) and [verification scope](REVIEW.md#dashboard-ranking-and-favorites--december-6-2026) distinguish browser, sandbox API, and real GitHub App session evidence.

GitHub access is the outer security boundary. [App permissions](src/domain/permissions.ts) and [repository mutations](src/storage/repoAdapter.ts) prevent Workers from modifying other users’ entries or timers **in the app**. A stored Editor has Worker permissions without a migration. GitHub repository admins are Team Leaders and only they assign roles. Direct GitHub Write collaborators can bypass app policy. [Study assignments](src/domain/study.ts) limit project choices for new work, not historical visibility. Only run trusted apps on the Pages origin or use a dedicated hostname.

Data stays in the upstream-compatible `tracker.json`, `workspace.json`, `roles.json`, `timers/<login>.json`, and `entries/<login>/<YYYY-MM>.json` layout. Existing projects without a study assignment configuration default to shared. **Projects → Assign groups → Make exclusive to selected groups** replaces access for the chosen projects only, including old individual exceptions. Tags, issue and board references, AI attribution, IDs, and unknown metadata stay in existing records. Reassignment uses count previews and rejects stale previews and ID collisions; no production records were mapped. The Study interface does not register browser AI tools or expose AI/MCP setup.

## Production launch preparation — December 5, 2026

- Owner-only custody: `%LOCALAPPDATA%\WorkaddictStudy\Backups\2026-12-05-production-cutover` contains the DPAPI-encrypted full-history Git bundle and baseline. All advertised refs and the default branch were restored into a fresh local mirror and checked by full Git fsck. Exact entry/project counts, ID-set hashes, historical duration and the unapproved Clockify identity worksheet are retained privately. The source checkout and staging do not contain this data.
- The restored snapshot opened with no app write needed, no data diagnostics, no duplicate entry/project IDs and no active timers at the check. The owner is the only repository admin and the ordinary collaborator resolves to Worker; no role write was needed. Production refs were stable during backup. No user login to production was tested by Codex.
- Release checks: 1,133 tests in 84 files; app and isolated preview builds; Worker and MCP type-checks; lint with no errors; production audit with no high or critical findings. See [the source release PR](https://github.com/arne753/workaddict-study/pull/6) for CI evidence.
- Finish at [DEPLOYMENT.md → owner actions](DEPLOYMENT.md#finish-production-cutover--owner-actions). Keep production writes out of routine releases. See the [release and preview procedure](DEPLOYMENT.md#routine-development-and-releases) and the [private backup and rollback procedure](DEPLOYMENT.md#private-backups-and-rollback).

## Time entry editing — December 5, 2026

- Deployed release [`79ee2608`](https://github.com/arne753/workaddict-study/commit/79ee260802586e46e6bdad8156f6f3462c0821e7) via [Pages run 47502710218](https://github.com/arne753/workaddict-study/actions/runs/47502710218). The live site served `1.0.0-study.79ee2608`; the public Pages/Worker smoke passed without authenticating a user.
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

Finish the [production installation and first sign-in](DEPLOYMENT.md#finish-production-cutover--owner-actions) before inviting users. For future live regressions, repeat the [owner and friend sandbox runbook](DEPLOYMENT.md#prove-two-account-synchronization-on-the-sandbox) with separate App sessions. Large first-load histories, branch write rules and timing under rate limits are deployment-specific; the foreground poll interval is a target, not a guarantee.
