# Workaddict Study on Cloudflare

This is a draft migration for one workspace. [Open the public synthetic sandbox](https://workaddict-study-d1-lab.arne753.workers.dev/#/dashboard) as the fixture owner. The avatar menu also opens [Sam](https://workaddict-study-d1-lab.arne753.workers.dev/?as=sam#/dashboard), [Kim](https://workaddict-study-d1-lab.arne753.workers.dev/?as=kim#/dashboard) and [Alex](https://workaddict-study-d1-lab.arne753.workers.dev/?as=alex#/dashboard). Try two windows to see live changes. **Use fictional content only.** Everyone with the link can act as any fixture, including the owner, and see or change shared test data. The seed contains 12 members, 4,380 sessions over a year, two active timers, archived projects, two groups, personal settings, awards, opening records, votes, a message and a binary archive. The live state evolves with use.

The [operator procedure](../DEPLOYMENT.md#cloudflare-d1-cutover) governs activation, identity mapping, backups and recovery. No production repository was queried to build these estimates. The existing Pages deployment continues to use its original backend until an approved release.

## What grew in Git

The supplied size rose from 1.34 MB to 6.23 MB between December 14 and 29. It also fell from 4.36 to 1.81 MB and from 4.72 to 3.07 MB. Appending a session changes a monthly JSON blob. Starting, editing and clearing timers also changes Git trees and produces commits. Git retains prior reachable versions, even after a timer disappears from the current tree. Object compression, delta packing, garbage collection of unreachable objects and delayed repository accounting can change reported size independently of live rows. Those drops are consistent with repacking or accounting changes. The series alone cannot establish the cause or the size of the active tree.

At an authorized freeze, measure the sum of blob lengths at the exact head, the unique blobs in that tree, all reachable objects by type and size, and the mirror's `git count-objects -vH`. A fresh clone's pack layout can differ from GitHub's. Keep all measurements private. No history cleanup is needed. After switching, ordinary Study operations create zero Git objects.

## Authority, identities and visibility

- GitHub Pages retains the UI. The Worker accepts only its configured host and app origin, explicit bearer credentials, a bounded JSON protocol and an allowlist of commands. Cross-origin preflights are cached for ten minutes. No cookie authority or arbitrary file, SQL, ref, overwrite or permanent deletion endpoint exists.
- In the production configuration the GitHub App still asks for explicit authorization with the exact existing callback. The private `StudyIdentity` service binding calls GitHub's [check a token](https://docs.github.com/en/rest/apps/oauth-applications#check-a-token) endpoint with the helper's secret. It checks the App ID and returns a numeric account ID. The data service needs no collaborator list, repository token, OAuth secret, refresh token or GitHub data API. An App token still has its existing GitHub permissions until those are separately reduced.
- The approved rollout first checks two distinct App identities in order without issuing a lease or loading data. The old application remains available. A subsequent read-only trial on the verified import restricts access to those accounts, owner first. Only the authenticated manifest read is recorded as trial evidence. The operator must also check actual history and the Pages experience before release. Trial leases cannot authorize live requests. Real OAuth acceptance is outstanding.
- A server-managed roster binds that immutable ID to the approved Study login, enabled flag and admin flag. The mapping remains stable through GitHub name changes. Membership is checked on every data request. Owner rights and role assignment derive from the approved admin flag. Workers, legacy Editors, leaders and owners retain the adapter's role and assignment checks. Team history and live timers remain shared as required for reports, rankings and calendar. Assignment limits writes. Calendar visibility is a display preference. Personal preference contents stay private. Shared participation and week IDs remain observable. Messages are scoped to the participants' immutable IDs and retain seven-day expiry.
- The Worker issues a random 256-bit lease for 30 minutes and stores only its SHA-256 digest. The browser keeps it in memory and uses the WebSocket subprotocol instead of a query string. A rejected credential requires same-account sign-in. A rejected or different account cannot replace a saved workspace profile. The existing encrypted vault and private history cache remain subject to the user's device and lock policy. GitHub token revocation can take up to a lease lifetime to propagate. Disable the D1 member and invalidate leases for immediate server denial. Already downloaded data cannot be remotely recalled.
- One database and one object namespace per deployment isolate workspaces. The service, app, immutable repository ID, branch, environment and lifecycle must agree. The public build accepts four fixture tokens only, has no identity binding and restricts network connections to its own HTTPS and WebSocket origin. The production API rejects fixtures. The offline PR preview blocks all API traffic. Neither test route can write production. Fixture identities are public by design.
- Request limits per minute are 6,000 per network address in the production template and 1,800 in the public lab, 120 sign-ins per address, 240 general requests per lease or fallback address and 60 message reads per limiter key. Messaging also retains its send limits. Edge limits are local to Cloudflare locations and offer no hard billing ceiling. Observability is disabled. Never log headers, WebSocket protocols, bodies, SQL, dumps or credentials. Public fixture abuse can still consume account quotas. Disable lab routes if necessary.

## Persistence and sync

| Source | D1 representation and compatibility |
| --- | --- |
| `tracker.json`, `workspace.json` | Version metadata, time zone and settings, project and group tables, ordered shared, direct, group and membership links, archived flags, extension data and legacy metadata |
| `roles.json` and approved membership | Original role strings, historical logins, separate enabled identities and admin rights. Disabled or imported history creates no login privilege. |
| Monthly entries and running timers | Indexed session rows, original global IDs, UTC ISO strings, tag arrays, project IDs, descriptions, attribution and unknown properties. Local reporting still uses `zoned.ts`. |
| Personal files and names | Original per-login preferences, favorite links, display names, both generations of openings, null timestamps, unknown properties |
| Wrapped and Lifetime Trophies | Existing ledger by rule, week, person and ordinal, membership history and extensions. The deterministic pool continues to use repository ID and branch. No winner, opening or rule is regenerated during import. |
| Suggestions | Active proposals, authors, descriptions, timestamps, individual votes and extensions |
| Existing messaging D1 | Original message and reply IDs, sender, recipient, workspace key, text, read, send and expiry times. Old leases and rate counters expire separately. |
| Other files | Non-application binaries retained byte-for-byte as base64 archives. Unclassified JSON, unsupported paths or links, malformed records and oversize statements stop preparation for explicit review. Full Git history remains in the encrypted bundle. |
| Browser-only information | Theme, language, display settings, encrypted profile material and pending stop journals stay on their original device. They are never bulk uploaded. |

D1 is the durable authority. The hibernating workspace object serializes writes and broadcasts invalidations. Server-side `RepoAdapter` commands stage a private overlay, compare the current revision, phase and acting member, then commit changes, weekly aggregates and a fingerprinted receipt together. A stop removes the timer and inserts its single matching session in that same transaction. D1 uniqueness, the observed timer ID and original stop instant survive racing devices, response loss and retry. A stale request cannot stop the replacement timer. Receipt lifetime is 24 hours. An exact older retry can also find the recorded session. Replaying a different payload under the same retained ID fails.

**Durable acceptance means D1 committed.** No second GitHub operation, six-hour retry dependency or open tab is needed after that. A stop still in a device queue may require reconnecting and retrying on that device. The client keeps the original operation and timestamp, uses keepalive for small requests and shows an unconfirmed state on network failure. Closing before delivery, losing local storage or an unavailable network can prevent acceptance. Large requests over 60,000 bytes cannot rely on keepalive.

The manifest tracks a revision or a tombstone per changed part. The browser batches up to 40 missing member-month keys and follows pages of up to 1,200 entries. Saved profiles can reuse encrypted history by canonical content digest. An unchanged refresh exchanges just a revision and any due roster refresh. Authenticated WebSockets send revision-checked timer and session changes to current enabled leases. The server rechecks recipients at delivery. Private preferences and messages never travel in these payloads. Revision gaps, oversized events or stale month digests fall back to a fresh manifest. During a cold load a concurrent edit can yield an expected HTTP 409. The client retries the affected snapshot and reuses completed unchanged groups. A stale background trophy confirmation now requests fresh inputs without writing or acknowledging an award. Real write conflicts still return 409. Foreground clients reconcile at ten-minute intervals and every minute if the socket cannot connect. Timer ticks render locally and foreground reconciliation handles missed events. The live timer and history queries remain separate. A cold browser can still need the complete history for full reports and rankings. A new device with ten years of data will take longer to populate.

Relational data stays queryable. Original timestamps and string IDs avoid rounding, remapping and compatibility risks. Indexes support timeline, partition order, version feed, uniqueness, weekly totals, expiry and conversation access. Completed-week confirmation reads recent partitions and prior weekly totals. It preserves partial-week eligibility, clock transitions, publication boundaries and the versioned De Nachtuil, De Comeback, De Doorzetter, De Babbelaar and De 9 to 5'er rules. Older eligible months have a disposable gzip cache in object SQLite. D1 versions control reuse. No ongoing snapshot writes occur on idle polls.

## Measurements

Three trials per adapter used the same synthetic year with 12 members and 4,380 sessions, a local FakeGitHub or local Worker with SQLite, and 30 ms per request. These are medians for app startup and the Dashboard's data calls, excluding paint, real service latency and production OAuth.

| Operation | GitHub | D1 |
| --- | ---: | ---: |
| Cold | 983 ms, 169 calls | 330 ms, 6 calls |
| Unchanged refresh | 34 ms, 1 call | 35 ms, 1 call |

The cold improvement in this run was 66%. The unchanged difference is within normal variation. The test data's logical file JSON measured 1,218,247 bytes and Brotli measured 96,877 bytes. Actual lab responses negotiated Brotli. A remote full read of 4,384 unique sessions took four pages. D1 billed 4,863 rows on the first pass and 1,599 with older months cached. The live database with indexes and summaries measured 2,224,128 bytes in that sample. Lab counters come from D1 response metadata, including index effects. Different member counts and content change the result.

| Hosted sample | D1 rows read | D1 rows written |
| --- | ---: | ---: |
| Unchanged sync | 3 | 0 |
| Delta sync | 7 | 0 |
| Timer start | 17 | 11 |
| Timer update | 23 | 11 |
| Timer stop | 56 | 17 |
| Favorite | 18 | 8 |
| Vote | 31 | 9 |
| Inbox | 19 | 0 |

In an initial hosted browser pass, navigation to the first Dashboard row took 1,966 ms desktop and 1,984 ms mobile in Chromium, and 2,547 ms desktop and 2,057 ms mobile in WebKit. Each used a fresh synthetic browser context. These are single samples. An earlier cold visit took 5,671 ms. Both engines received live notifications and verified one final entry with the original timestamp after immediate desktop tab closure. On mobile a deliberately disconnected stop remained unconfirmed. Retry sent the same operation and timestamp and committed once. The run also checked Tracker, Calendar, Statistics with CSV download, Projects, People and Settings. Separate hosted interactions exercised sending a message and opening Wrapped. Browsers used simulated phone viewports and touch input.

After the exam-load changes, the final hosted run matched the built index and 77 JS and CSS assets. It timed the first Dashboard row at 5,940 and 2,366 ms for desktop and mobile Chromium, and 3,356 and 2,650 ms for WebKit. Each scenario made 27–28 measured calls. D1 reported 1,605–3,597 rows read and 19–36 written per scenario. All four passed the persistence checks without an HTTP error. The initial cold visit remains sensitive to network and cache conditions. These samples do not establish an end-to-end speedup against a live GitHub workspace.

An independent locked D1 rehearsal with 10 members and 1,800 sessions took 10,430 row writes and 1,060,864 bytes. Replaying the same import used 1,118 row writes and yielded 1,064,960 bytes. The exported result matched the original fixture without duplicate records. Replay is logically idempotent and still consumes quota. Offline tests exercise full Git bundle decrypt, mirror clone, strict fsck and ref equality, SQL recovery, rejection of altered inputs and recovery of new work through a reverse export and fresh import. No production backup or restore has been attempted.

## Capacity

Checked against [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [Worker pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Worker limits](https://developers.cloudflare.com/workers/platform/limits/), [Durable Object pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) and [object limits](https://developers.cloudflare.com/durable-objects/platform/limits/) on 29 December 2026.

- Workers Free allows 100,000 dynamic requests per day, 10 ms CPU per HTTP request, 128 MB isolate memory and five cron triggers per account. Static assets are free. The edge Worker handles ingress. Commands run in the object.
- D1 Free allows 10 databases, 500 MB per database, 5 GB total and 5 million row reads and 100,000 row writes per day. D1 allows 1,000 queries per invocation, 100 bound values per statement, 100 KB SQL text, 2 MB per row and 30 seconds per query. A batch counts as a single D1 call. The two sandbox databases raised the observed account count from three to five. A separate production database would make six if otherwise unchanged.
- SQLite-backed Durable Objects Free allows 100,000 requests and 13,000 GB-s per day, plus a separate 5 million row reads and 100,000 row writes per day and 5 GB account storage. The object storage ceiling is 10 GB per object before the smaller free account cap. The default CPU limit is 30 seconds per request. A single continuously awake 128 MiB object could consume 10,800 GB-s/day. Hibernation and the activity of other objects matter.
- No paid tier is required for these fixtures. Daily allowances are shared with other deployments including the login helper, old message and stop services, lab and any unrelated apps. See the account-wide observations below for current consumption. Production CPU under the new load remains unmeasured. Free plan exhaustion can interrupt service. Check the dashboard before import, including actual import writes and trigger availability. Do not enable paid overflow.

The first column of sizes below is measured local SQLite allocation including indexes, two sessions per person per day for a year and a small active messaging fixture. Further years are linear estimates of incremental pages above the measured fixed schema and roster. Units are decimal MB. Real descriptions, retention, fragmentation, new metadata and migrations can change the slope.

| Members | Year 1 measured | Year 3 estimated | Year 5 estimated | Year 10 estimated |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 3.53 | 10.14 | 16.74 | 33.25 |
| 15 | 5.20 | 15.14 | 25.08 | 49.92 |
| 30 | 10.35 | 30.58 | 50.81 | 101.37 |
| 50 | 17.23 | 51.16 | 85.09 | 169.92 |

The 50-member ten-year estimate leaves about 330 MB in a 500 MB database. It excludes disposable object storage and backups. Bulk edits spanning years, time zone changes and initial imports can exceed single-operation memory or daily write budgets well before storage fills. Rehearse the actual snapshot offline and require a separate reviewed maintenance plan if it exceeds the budget.

### Estimated daily demand

`node cloud/budget.mjs` models one cold browser per member on a one-year dataset. Regular and busy days assume 2 or 6 connected hours, 2 or 6 sessions with start, update and stop, 2 or 4 other edits, 2 or 8 messages, 10 or 40 thread requests and 20% or 30% simultaneous listeners. It includes renewal, preflights, idle checks, message reads, expirations, indexes, changed months, cold cache fills and a reserve for reconnections and awards. Duration uses 1.2 active seconds per object request up to one full day. The last column is the smallest unused share of the listed daily quotas before other services. These are estimates based on sampled operations, not metered billing days.

| Members | Day | Worker requests | D1 reads | D1 writes | Object requests | Object SQLite reads | Object SQLite writes | GB-s | Unused |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | Regular | 2,654 | 82,170 | 2,240 | 2,070 | 3,000 | 300 | 311 | 97% |
| 15 | Regular | 4,174 | 160,230 | 3,360 | 3,300 | 6,750 | 450 | 495 | 95% |
| 30 | Regular | 9,544 | 546,060 | 6,720 | 7,800 | 27,000 | 900 | 1,170 | 89% |
| 50 | Regular | 18,604 | 1,425,600 | 11,200 | 15,700 | 75,000 | 1,500 | 2,355 | 71% |
| 10 | Busy | 7,894 | 188,010 | 6,880 | 6,150 | 3,000 | 300 | 923 | 92% |
| 15 | Busy | 12,724 | 368,220 | 10,320 | 10,110 | 6,750 | 450 | 1,517 | 87% |
| 30 | Busy | 29,104 | 1,218,660 | 20,640 | 23,880 | 27,000 | 900 | 3,582 | 70% |
| 50 | Busy | 57,604 | 3,170,400 | 34,400 | 48,900 | 75,000 | 1,500 | 7,335 | 36% |

More tabs, longer usage, abusive traffic, many uncached devices or a busy class all online at once can exceed this model. Track account-wide usage and latency at rollout. Investigate at 70% of any allowance, shed lab traffic first and defer administrative bulk operations. Leave enough daily writes to complete stops. The free plan has no guaranteed reservation.

### Twelve-hour exam day

`node cloud/exam.mjs` drives the actual command handler against local SQLite with a virtual clock. Every member has two simultaneous simulated socket clients with separate digest leases. Each round starts together, edits on device two and submits the identical stop on both devices. Each of the 12 scenarios spans a full virtual 12 hours with 25 leases per device. A cycle lasts 72, 48 or 36 minutes with 30 minutes of study. The runs verify exact IDs, owners and times at 10, 15 and 20 rounds, no residual timers, contiguous socket revisions and the unchanged award ledger. The full 20-round measurements follow. SQLite logical changes include simulated lease inserts and exclude index writes and subsequent expiry.

| People | Devices | Sessions | Duplicate stops | Command requests | Frames | Logical changes |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 20 | 200 | 200 | 800 | 12,000 | 3,700 |
| 15 | 30 | 300 | 300 | 1,200 | 27,000 | 5,550 |
| 30 | 60 | 600 | 600 | 2,400 | 108,000 | 11,100 |
| 50 | 100 | 1,000 | 1,000 | 4,000 | 300,000 | 18,500 |

Across the 12 simulations, 4,725 unique sessions survived 4,725 duplicate submissions. For 50 people the three scenarios delivered 150,000, 225,000 and 300,000 update frames with 49.78, 74.78 and 99.79 MB of uncompressed application payload across all devices. They made 10,500, 14,500 and 18,500 logical SQLite changes. The runs simulate leases and sockets. They measure correctness and fan-out without testing Internet latency, real sign-ins or Cloudflare saturation.

In the following **estimates** every device stays connected for a full 12 hours even at 10 and 15 sessions. The model includes 25 leases and socket opens per device, 72 scheduled checks, refreshes after reconnects, preflights, helper calls, 20 thread reads per device, eight messages and one settings change per person, two cold clients per member, four shared history cache fills, expiry and index costs. It assumes successful WebSocket connections and budgets lease validation for every recipient. Outgoing frames do not count as incoming object requests. The duration allowance assumes an object awake for all 12 hours. The last column also reserves the highest measured daily use for each resource over the six prior UTC days, December 23–28, including 9,202 Worker requests, 177,998 D1 reads and 3,884 D1 writes. This deliberately retains older services in the baseline.

| People | Workers for 10 / 15 / 20 sessions | D1 reads at 20 | D1 writes at 20 | Object requests at 20 | Object SQLite reads / writes | GB-s | Minimum spare at 20 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 12,194 / 12,594 / 12,994 | 246,540 | 15,380 | 7,570 | 6,000 / 300 | 5,400 | 58% |
| 15 | 18,529 / 19,129 / 19,729 | 446,625 | 23,070 | 11,595 | 13,500 / 450 | 5,400 | 58% |
| 30 | 38,854 / 40,054 / 41,254 | 1,374,300 | 46,140 | 24,990 | 54,000 / 900 | 5,400 | 49% |
| 50 | 68,854 / 70,854 / 72,854 | 3,430,100 | 76,900 | 45,750 | 150,000 / 1,500 | 5,400 | 17% |

The 50-person extreme has limited margin. Do not combine a large import with that workload. Extra tabs, a blocked WebSocket fleet falling back to HTTP, unusually high message or settings volume, repeated cold starts and large administrative updates can exhaust free limits. These projections do not guarantee sustained service under those conditions. No 12-hour load was sent to Cloudflare.

### Account-wide observations

At 19:23 UTC on 29 December 2026 Cloudflare Analytics reported the following UTC-day totals across the account. These include the lab and import rehearsals. Adaptive analytics can lag or sample traffic. A snapshot of remaining allowance is not a reservation or an invoice.

| Resource | Reported used | Remaining on Free |
| --- | ---: | ---: |
| Dynamic Worker requests | 9,477 | 90,523 |
| D1 rows read | 293,551 | 4,706,449 |
| D1 rows written | 40,757 | 59,243 |
| Object invocations | 1,089 | 98,911 |
| Object duration | 30.31 GB-s | 12,969.69 GB-s |
| Object SQLite rows read | 11,046 | 4,988,954 |
| Object SQLite rows written | 267 | 99,733 |

Five D1 databases used 3,620,864 bytes in total. Object SQLite per-namespace daily maxima summed to 606,208 bytes. Six Workers used four of five cron slots, so the production template would consume the final slot. The two-account gate uses the same production binding. The lab edge CPU median was 0.928 ms and p99 was 2.477 ms against a 10 ms limit. No Worker errors or object CPU or memory overruns were reported. The object counters included 61 client and six response-stream disconnects. The browser test verifies committed records after intentional disconnects. It cannot attribute every account-wide disconnect.

## Reproduction

Use Node 22.13 or newer and `npm ci --ignore-scripts` on a clean source checkout. Run `npm run test:cloud`, `node cloud/accept-auth.mjs --mock` with Chromium installed, `node cloud/exam.mjs`, `node cloud/benchmark.mjs`, `node cloud/budget.mjs` and `npm run build:lab`. The sandbox build refuses nonempty Vite configuration. The remote browser check `node cloud/browser.mjs` targets only the hardcoded shared lab and writes synthetic timer sessions. The bundled acceptance tests use synthetic or mocked credentials. A real GitHub App exchange with two independent accounts remains a separate release check.

For a **new disposable lab only**, use the matching isolated D1 ID in the ignored `cloud-sandbox-id.local`. Running `node cloud/lab.mjs` creates a new fixture, SQL and ignored Wrangler config. Verify the matched database is empty, import that SQL remotely, export it into `cloud/.local/remote.sql` and run `node cloud/lab.mjs verify`. Activate only the verified synthetic binding and deploy using `cloud/wrangler.lab.local.toml`. Never point the generator at an existing workspace. Keep the synthetic rehearsal locked. The production template has no active route or ID.
