# Development and release verification

## Focused browser checks

Run from a clean source checkout that has no production `.env` files or workspace data. Use Node 22 and `npm ci --ignore-scripts`. For Linux parity, use an existing WSL Ubuntu 24.04 distribution (or an existing Ubuntu 24.04 Linux environment) with the checkout and dependencies on the Linux filesystem, not shared Windows `node_modules`. If the browsers or their system libraries are missing, install them in that environment only after approval:

```sh
node --version
npm ci --ignore-scripts
npx playwright install --with-deps chromium firefox webkit
```

CI uses Ubuntu 24.04, Node 22 and the same lockfile-pinned Playwright and bundled engines. On native Windows, use Node 22, `npm ci --ignore-scripts` and `npx playwright install chromium webkit`. Native Windows runs give quick feedback, not Linux parity; GitHub's runner image, fonts and system packages can still differ. Neither environment tests a physical phone.

| Command | Synthetic coverage |
|---|---|
| `npm run test:regression -- mobile` | Both engines; Tracker (including group touch and desktop keyboard disclosure) and Dashboard overflow, 44px navigation, leaderboard, trophy visibility, Statistics controls and Calendar. Four mobile widths × two themes × two roles per engine. |
| `npm run test:regression -- statistics` | Statistics interactions and filtered export downloads. Supplement with `npm test -- src/features/export/export.test.ts` for writer values. |
| `npm run test:regression -- messaging` | Isolated preview. Both engines exercise unread indicators, drawer and keyboard geometry across four widths × two themes, plus one complete lifecycle at 390px per engine, including the scroll/resize regression. |
| `npm run test:regression -- wrapped` | Wrapped release boundary, publication, replay and archive against the synthetic workspace. The mobile matrix also observes Babbelaar visibility from another account. |

Run `npm run test:regression -- suggestions` to check the proposal lifecycle and the board at desktop and 320px widths in both themes in the isolated preview. For a hosted candidate, set `STUDY_SUGGESTIONS_PAGES` to its isolated preview origin and run `node scripts/verify-study-suggestions.mjs`.

Pass multiple names to run them together, or omit names to run all suites. `--browser=webkit` and `--browser=chromium` narrow an iteration. The runner builds at most one app and one isolated preview, continues independent scenarios after a failure, and exits nonzero if any fail. Use `--built` only with fresh assets from the exact candidate (an app build in `dist`, and a credential-free, already isolated preview in `dist-preview` for messaging and suggestions).

For the focused desktop timer check, run `node scripts/benchmark-study.mjs --verify-timer-stop` with a fresh credential-free build in `dist`. Set `STUDY_BROWSER` to select an engine. The fake GitHub service holds a ref write while the initiating tab closes, then verifies recovery, another tab, the persisted end time and an explicit retry after a failed write.

For weekly chip latency, set `STUDY_BENCH_AWARD_LATENCY=1` and run `node scripts/benchmark-study.mjs` with a fresh credential-free app build. The synthetic fixture delays the ledger commit by eight seconds and measures cold load, warm reload and background refresh separately. Use `STUDY_BENCH_AWARD_LATENCY=baseline` only with the pre-fix app build for comparison. The Wrapped release CI also checks that weekly chips render with the write still held, and that lifetime counts do not advance early.

For messaging changes that may depend on width or theme, retain the expanded lifecycle check: set `STUDY_MOBILE_MATRIX=1` and `STUDY_BROWSER=webkit` (then `chromium`), and run `node scripts/verify-study-messaging.mjs --local` against the fresh isolated preview. For hosted verification, use the matching preview origin via `STUDY_MESSAGING_PAGES` instead of `--local`; `--split-coverage` selects the geometry/lifecycle split. Never point these commands at a production workspace or service.

PowerShell equivalent for the expanded local lifecycle check:

```powershell
$env:STUDY_MOBILE_MATRIX = '1'
foreach ($engine in 'webkit', 'chromium') {
    $env:STUDY_BROWSER = $engine
    node scripts/verify-study-messaging.mjs --local
    if ($LASTEXITCODE -ne 0) { throw "$engine messaging failed" }
}
```

## CI and release

`static` runs the full tests, lint, type checks, MCP build and audit while `browser` installs browsers once, verifies the app and builds, isolates, tests and uploads `study-synthetic-preview`. The required `check` status fails unless both jobs succeed on the same candidate. The browser job can finish uploading before `static`; **never publish a preview from a run that did not finish green**, or reuse an artifact from a different head or base. The PR still needs final independent review and verification of the matching isolated preview. Do not bypass repository protection or alter the main-only Pages, production version check or rollback procedure in [DEPLOYMENT.md](../DEPLOYMENT.md).

## Verification ledger

Record one short entry in the source PR or `REVIEW.md` at handoff. Use available GitHub/session counters; write `unknown` instead of estimating unobserved values. Never include raw logs, secrets or workspace data.

- Candidate/base, elapsed wall time, CI run IDs, counts (total/failed/cancelled), observed blocking wait and summed job time (not additive with wall time).
- Review rounds and disposition; important regressions and avoidable retries.
- Available input/cached/output/reasoning token counters and tool calls; note the scope of the counts.
- Exact-head check, synthetic preview digest/result and, for authorized releases, Pages run and served version. Note runner, browser modes and step timings when comparing CI changes.
