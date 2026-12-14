# Workaddict Study: owner setup and acceptance

**Routine development and deploys never touch production data.** The owner approved the December 5, 2026 cutover specifically; other production access or data changes require separate authorization. Use the [private synthetic sandbox](https://github.com/arne753/workaddict-study-sandbox) for live tests. See [REVIEW.md](REVIEW.md) for owner-reported versus independently verified results.

- Site and exact OAuth callback: `https://arne753.github.io/workaddict-study/` (include the final `/`; no `#/github` or other suffix).
- CORS origin: `https://arne753.github.io` (no trailing slash or path). The exact callback allowlist is separate and both are already set in `login-helper/wrangler.study.toml`.
- Source: [arne753/workaddict-study](https://github.com/arne753/workaddict-study), `main`. [Pages settings](https://github.com/arne753/workaddict-study/settings/pages) should show **Source: GitHub Actions**. The workflow publishes only the Vite artifact, not data.

## Configure GitHub App sign-in

### 1. Register the App in your GitHub account

Sign in to GitHub as `arne753`. Open [your GitHub Apps](https://github.com/settings/apps). If a dedicated Study App already exists, click **Edit** and compare these values. Otherwise open [New GitHub App](https://github.com/settings/apps/new) and fill in:

| Field | Value |
| --- | --- |
| GitHub App name | `Workaddict Study by arne753` (if taken, use a unique variant and copy its actual slug) |
| Homepage URL | `https://arne753.github.io/workaddict-study/` |
| Callback URL | `https://arne753.github.io/workaddict-study/` |
| Expire user authorization tokens | **Off** (intentional for this deployment) |
| Request user authorization (OAuth) during installation | On |
| Device Flow, Webhook Active | Off |
| Setup URL / redirect on update | Blank / off |
| Repository permissions | **Contents: Read and write**; **Metadata: Read-only** (automatic); all others **No access** |
| Account and organization permissions, events | None |
| Where can this GitHub App be installed? | **Any account**, to use it with a friend outside the owner's account; do not install it for anyone else |

Click **Create GitHub App** (or **Save changes**). On the App's **General** page, note **Client ID** (not App ID) and the slug in its URL, e.g. `workaddict-study-by-arne753`. Under **Client secrets**, click **Generate a new client secret** when ready to put it into Wrangler. A secret may only be shown once. Do not copy it to a file, terminal command, GitHub variable, or chat. Do not generate a private key. The App being publicly installable does **not** make the sandbox or any installed repository public.

GitHub has no ordinary CLI/REST operation to register an App with a repository management credential. The [manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest) still requires signed-in owner approval on GitHub and generates a private key that this service does not need. The regular form avoids that credential. The owner must also approve the installation and client secret creation.

### 2. Deploy the small Cloudflare Worker

Sign in at the [Cloudflare dashboard](https://dash.cloudflare.com/). Under **Workers & Pages**, enable or register a free `workers.dev` subdomain for your account if you have not used Workers before. If you have multiple Cloudflare accounts, choose the intended one in the prompt; do not use a paid plan or create an API token for this procedure. In PowerShell, from the **Workaddict Study source** checkout (or clone the source first from GitHub), run the lines below with Node.js 22.12+:

```powershell
git pull --ff-only origin main
Set-Location login-helper
npx --yes wrangler@4.169.1 login --scopes account:read user:read workers:write
npx --yes wrangler@4.169.1 whoami
$clientId = Read-Host 'Paste the public GitHub App Client ID (not the secret)'
npx --yes wrangler@4.169.1 deploy --config wrangler.study.toml --keep-vars --var "CLIENT_ID:$clientId"
npx --yes wrangler@4.169.1 secret put CLIENT_SECRET --config wrangler.study.toml
Set-Location ..
```

In the browser opened by **login**, choose the account and approve Wrangler. At the final command's interactive prompt, paste the **client secret**, press Enter, and clear your clipboard. Note the HTTPS URL displayed by Wrangler, e.g. `https://workaddict-study-login.YOUR-SUBDOMAIN.workers.dev`. Use only the origin (no `/token`). If Wrangler asks to create the `workers.dev` subdomain, follow the dashboard link, then re-run `deploy`. When you later update the Worker, include the same `--var` argument. For rotation generate a new GitHub client secret, run `secret put`, verify with the sandbox, then retire the old secret in GitHub App settings. Do not put Cloudflare or GitHub credentials into CI for this manual deployment.

### 3. Publish the three public Pages values and install on the sandbox only

1. Open [Actions variables for the source repository](https://github.com/arne753/workaddict-study/settings/variables/actions). For each row, click **New repository variable**, enter **Name** and **Value**, then **Add variable**. Do **not** use the Secrets tab; none of these are secrets.

   | Name | Value |
   | --- | --- |
   | `VITE_GITHUB_APP_CLIENT_ID` | GitHub **Client ID** (not the client secret) |
   | `VITE_GITHUB_APP_SLUG` | Actual GitHub App slug, e.g. `workaddict-study-by-arne753` |
   | `VITE_LOGIN_HELPER_URL` | Exact Worker HTTPS origin from Wrangler, without a path |

2. Open [Deploy to GitHub Pages](https://github.com/arne753/workaddict-study/actions/workflows/deploy.yml), click **Run workflow**, select **main**, click **Run workflow** again, and wait for both jobs to go green. From the source root, verify deployed CSP, Worker CORS, and GitHub's rejection of a deliberately invalid authorization code. This uses no token or valid code and does not prove user sign-in:

   ```powershell
   $workerUrl = Read-Host 'Paste the Worker HTTPS origin shown by Wrangler'
   node scripts/verify-study-deployment.mjs "$workerUrl"
   ```

3. For a first installation, return to [your GitHub Apps](https://github.com/settings/apps) → **Edit** the Study App → **Install App** → **Install** beside `arne753`. Choose **Only select repositories** → `workaddict-study-sandbox` → **Install**. If already installed, use [Installed GitHub Apps](https://github.com/settings/installations) → **Configure** → **Repository access** and verify the sandbox is selected. Never select **All repositories**. Keep the approved production selection if cutover already happened; don't change it during rehearsal. If your callback runs before installation finishes, open the Study site again and choose **Sign in with GitHub**.

**Persistent sign-in:** the Study App intentionally has **Expire user authorization tokens** off. Check **Stay signed in on this device** on a trusted device to keep the workspace after closing the tab; the access token is stored in the encrypted vault, and no refresh token is forwarded or stored. If GitHub rejects the authorization, choose **Sign in with GitHub again** for a saved workspace (or restart sign-in if unsaved) with the same GitHub account. A GitHub `401` closes the active local session; it does not stop or delete a timer already written to GitHub. Reauthorize before the next write and check for a running timer. Use [Authorized GitHub Apps](https://github.com/settings/apps/authorizations) → **Revoke** promptly if a device or credential is compromised. Leave AI tools off during acceptance and normal setup.

**Sign-in failures:** start a new sign-in from the Study site in the same tab, not from an old callback link. Share only the displayed diagnostic code with the deployment owner. Check the [reviewer log](REVIEW.md) for the confirmed compatibility fix. Do not copy callback URLs, credentials, or raw network traces into reports.

## Prove two-account synchronization on the sandbox

1. **Friend, before the invitation:** open [Workaddict Study sign-in](https://arne753.github.io/workaddict-study/#/login) in your own profile, click **Sign in with GitHub**, and authorize the Study App. Verify `arne753/workaddict-study-sandbox` is not offered before you have GitHub access. **Owner:** now open [sandbox collaborator settings](https://github.com/arne753/workaddict-study-sandbox/settings/access) → **Add people** → search the friend's GitHub username → select it → **Add … to this repository**. On a personal repository the accepted collaborator has Write access; do not make the friend an owner or app Leader.
2. **Friend:** on your own browser/device/profile, sign into your own GitHub account and open [Accept sandbox invitation](https://github.com/arne753/workaddict-study-sandbox/invitations). Click **Accept invitation**. Then open the [Workaddict Study invite](https://arne753.github.io/workaddict-study/#/join?repo=arne753/workaddict-study-sandbox&kind=user), confirm access, and click **Sign in with GitHub** → **Authorize** the Study App. Choose **`arne753/workaddict-study-sandbox`** and click **Open arne753/workaddict-study-sandbox**. Do not install another copy of the App, share credentials, switch users within the owner's browser profile, or save on a shared device.
3. **Owner:** in your separate profile, sign in through the same App and choose the same sandbox. In **People**, verify the owner is a **Team Leader** and **Repository admin**, and the friend is a **Worker**. The repo picker must never show the original repository if the App was installed only on the sandbox. A missing sandbox usually means the friend has not accepted Write access, authorized the App, or the owner did not select the sandbox at installation. Fix that rather than creating a classic token.
4. **Friend:** open **Tracker**, choose a shared synthetic project, enter `Worker sync check`, and click **Start**. **Owner:** watch **Dashboard → Team now** in the other profile, without refreshing. The friend's login should appear as running. Have the friend change the description to `Worker sync updated`, click **Save description**, choose a different shared synthetic project, and finally click **Stop**. Check each update and that the latest activity remains after stopping. Now swap roles: the owner starts `Leader sync check` in **Tracker** while the friend watches **Dashboard**. Keep the observing tabs foreground, preferably on separate devices, and allow two or three eight-second polls for each update. No manual refresh means the test measures actual live sync.
5. In the Worker profile confirm another member's entry can be viewed but cannot be edited or deleted via the app (the controls are not offered). Do not test by writing raw GitHub files. In the sandbox's **Code → Commits**, verify timer and entry commits from both GitHub logins. Review `timers/` and `entries/` on the sandbox only; synthetic content is sufficient. Record role, direction, time to observe, result, and synthetic commit SHAs in [REVIEW.md](REVIEW.md), never OAuth codes or tokens. Revoke one sandbox user's authorization when no test timer is running, verify the next read/write rejects the session, then sign in again as the same user and verify counts are unchanged. GitHub revoke and timeout/retry behavior are separate from mere demo success.

## Identity mapping rehearsal and verification

The seeded sandbox includes 12 imported projects and six entries, three under `clockify.synthetic-river` and three under `clockify.synthetic-sage`. Verify the current counts first; live sync tests may already have added synthetic entries.

1. As Team Leader, open **People → New study group**, enter a name, and click **Save study group**. Check the people to include and use **Add to group**. Open **Projects**, select several subjects, and choose **Assign groups → Make exclusive to selected groups**. Pick the intended groups, review the result and click **Apply to … projects**. Verify that only those groups are shown for the selected projects, and check a nonmember’s new-timer project picker. This single workspace commit replaces all previous access for those projects, including shared and old individual exceptions. Other projects and historical activity stay unchanged.
2. Pause work in the sandbox. Under **Settings → Advanced / Data Management**, use **Download backup** before any mapping. Keep these exports private. Agree on a source-to-verified-GitHub-login mapping with the people involved; invite and verify accounts first. Open **Reassign entries**, select one `clockify.` source and the destination, and optionally set **Only entries that started before a date** (exclusive midnight in the app's display time zone). Check the expected number, duration, and resulting counts for both members and the workspace. If they differ from your notes, cancel. Repeat one mapping at a time; the mapping does not change `roles.json`, study group membership or running timers.
3. Click **Move N entries** only after reviewing the preview. Require the success count to equal the preview, then download another backup and compare before/after. The old login must lose exactly N, the destination must gain exactly N, the valid-entry total and ID set must stay unchanged, and sample project/time/duration values must agree. The storage layer stops on a stale preview, duplicate ID, unverifiable collaborator or concurrent entry change. If it errors or the response times out, check history/counts before retrying. An already-applied move has no remaining matching entries; do not re-import or try to “move back” by reassigning the destination's entire history.

   With the two backups named `before.json` and `after.json` in a private folder, use this count/ID check in that folder (prints no IDs or records):

   ```powershell
   $oldEntries = @( (Get-Content -LiteralPath before.json -Raw | ConvertFrom-Json).entries )
   $newEntries = @( (Get-Content -LiteralPath after.json -Raw | ConvertFrom-Json).entries )
   $oldIds = @($oldEntries.id | Sort-Object -Unique)
   $newIds = @($newEntries.id | Sort-Object -Unique)
   if ($oldEntries.Count -ne $newEntries.Count -or $oldIds.Count -ne $oldEntries.Count -or $newIds.Count -ne $newEntries.Count -or ($oldIds -join "`n") -cne ($newIds -join "`n")) { throw 'Count or entry IDs changed; stop and inspect the private backup.' }
   "OK: $($newEntries.Count) unique valid entries; same IDs"
   ```

   Also compare per-login counts using `$oldEntries | Group-Object login | Select-Object Name,Count` and the same command with `$newEntries`. Keep that output private. These checks cover app-visible entries; the private Git backup preserves unreadable data, unknown fields, roles, and history too.

## Finish production cutover — owner actions

1. **Add only the approved private data repository.** Open [Installed GitHub Apps](https://github.com/settings/installations) while signed into GitHub as `arne753`. Find `workaddict-study-by-arne753` → **Configure** → **Repository access** → **Only select repositories**. Keep `workaddict-study-sandbox` selected, add the approved private production data repository for this cutover, and click **Save** (or **Install** on a new installation). Reopen **Configure** to confirm the two named repositories, not **All repositories**. Do not change the App's token-expiry toggle, callbacks, private keys or client secret. The App needs no permission upgrade.
2. **Verify production sign-in without writing test records.** Open [Workaddict Study](https://arne753.github.io/workaddict-study/#/login) in your own browser → **Sign in with GitHub** (authorize the existing App if prompted) → choose the approved production repository → **Open**. Keep **Stay signed in on this device** enabled only on a trusted device. Check **People** for the sole **Repository admin** and other members as **Worker**; check **Tracker**, **Projects** and **Statistics → All time** against the private baseline. Don't test by adding/deleting real entries. If the repository is not offered, verify the App selection and your GitHub account; do not generate a personal token. If active writers have resumed, compare with the baseline plus legitimate new commits, not by rolling back their work.
3. **Invite members only when ready.** In the private production repository's **Settings → Collaborators → Add people**, invite the friend's exact GitHub username if they are not already a collaborator. The friend accepts GitHub's invitation in their own account, opens the reusable Study invite below, clicks **I can see it** → **Sign in with GitHub** → **Authorize** → **Open** the preselected repository. No token, separate App installation, or access to the owner's account is required. Check that they can see **Dashboard → Team now** and that their role in **People** is **Worker** (default for non-admins). A Study link alone grants no GitHub access. To remove access, revoke the repository collaborator grant in GitHub; changing an in-app role alone is not revocation.

To recreate the invite privately, copy it from the workspace's **People** page or use `https://arne753.github.io/workaddict-study/#/join?repo=OWNER/PRIVATE-DATA-REPO&kind=user` with the exact repository name. Send it directly to members, not to the public source repo. Use **People → Study groups** to manage memberships. **Projects → Assign groups → Make exclusive to selected groups** removes shared and individual access for the reviewed projects without touching history. Assignment restricts new tracking, not historical visibility.

**History:** the owner-only worksheet has proposed source rows `clockifyMappingPlan`, with counts/durations and no selected destinations. Don't guess accounts or re-import Clockify. Use the [preview and count procedure](#identity-mapping-rehearsal-and-verification) in production only after the owner has confirmed each source-to-GitHub mapping. Rehearse in the sandbox, then use a new verified backup and a coordinated write pause. No identity mapping is required to launch.

## Bulk project administration

1. On **Projects**, filter by name, direction (for example **II**), group, status or access. Direction filters match complete codes at either end of the name. **Reset filters** shows all projects, including archived ones, without clearing the selection. The header checkbox selects this page; **Select all … matching** also selects matches on later pages. Changing a filter keeps selections but excludes the hidden projects from the next operation unless you check **Include … hidden by filters** in its preview.
2. **Edit selected** previews renames and colors. **Assign groups** can add, remove or replace group assignments while keeping shared and individual grants intact. **Make exclusive to selected groups** and automatic recognized-code assignment clear shared and individual grants for the affected projects. **Make shared with everyone** clears group and individual grants. Inspect skipped rows before applying automatic assignment; it never creates groups or guesses an ambiguous mapping.
3. Use **Archive** to hide projects from the picker without removing their histories, favorite references or memberships. **Unarchive** restores availability under the same access rules. Existing sessions can finish normally. **Add projects in bulk** accepts one project per line (up to 500 rows); correct duplicate names, blank lines, or unset access in the preview before creating them.
4. **Permanently delete** opens the impact preview automatically. **Cancel** closes it; **Permanently delete** confirms when permitted, without typing anything. Deletion is **preview-only in all GitHub workspaces**, even for repository admins. Use **Archive** to hide a project without removing its history. Do not bypass the guard by manually editing repository files. Only the disposable in-memory demo can rehearse deletion and exact-snapshot recovery. If data changed during a demo deletion, review the refreshed preview and decide again.

### Enabling GitHub-backed permanent deletion

The current browser holds a credential that can write directly to GitHub. It can check a project before a deletion and then write a timer to a different file afterward. That file's SHA can still match, even though the workspace changed. A guarded deletion commit, schema flag, tombstone read by new clients only, or prompt to refresh does not block that write.

1. Route **all** data writes through one authenticated service with a dedicated, repository-scoped GitHub App installation credential kept server-side. Use a protected data branch and GitHub permissions that make the service its only writer, including for the owner when using the app. Older browser credentials may still identify the user or read as allowed, but must be unable to write through Contents, Git Data, or Git pushes. Verify that already-started direct writes cannot land after the cutover. If the repository cannot enforce this, use private storage writable only through the service. The login Worker currently only exchanges OAuth codes; it is not this service.
2. Have the service validate permissions and current project references on every write and serialize or compare-and-swap updates against the same authoritative revision. For deletion, check actual repository admin status, the preview and active timers at commit time, and a fresh, restore-tested encrypted full-history backup tied to that revision. Atomically update all affected records and persist deleted-ID guards on the write path. Reject conflicts and ask the admin to review a fresh preview; never auto-apply a changed deletion.
3. Rehearse the one-time writer migration and rollback on the private sandbox, including old signed-in tabs and in-flight requests. Require specific owner approval before changing production permissions or enabling deletion. Once the write boundary is enforced, routine deletion can use the transaction rather than a maintenance window per operation. Never force-push or rewrite history.

## Private backups and rollback

The cutover bundle and baseline are under `%LOCALAPPDATA%\WorkaddictStudy\Backups\2026-12-05-production-cutover`, outside the source checkout. Both files are encrypted with Windows DPAPI for the local owner profile. To check the aggregate baseline locally in PowerShell 7 (do not paste private values into a public report):

```powershell
$root = Join-Path $env:LOCALAPPDATA 'WorkaddictStudy\Backups\2026-12-05-production-cutover'
$reportFile = Join-Path $root 'production-baseline.json.dpapi'
$bundleFile = Join-Path $root 'workaddict-pre-cutover.bundle.dpapi'
$reportBytes = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($reportFile), $null, 'CurrentUser')
$report = [Text.Encoding]::UTF8.GetString($reportBytes) | ConvertFrom-Json
if ((Get-FileHash -LiteralPath $bundleFile -Algorithm SHA256).Hash -cne $report.encryptedBundleSha256) { throw 'Backup checksum mismatch.' }
$report.baseline | Select-Object appVisibleEntries,uniqueEntryIds,projects,historicalTotalMilliseconds,runningTimers
```

- **Retain a recoverable second copy.** DPAPI requires this Windows user profile and its keys. Make a separate copy on an encrypted, non-synced device or encrypted vault with independent recovery credentials. Decrypt the `.bundle.dpapi` bytes with the same `Unprotect` call, verify the resulting byte SHA-256 against `decryptedBundleSha256`, and write the resulting `.bundle` **only** onto that encrypted medium. Locally run `git clone --mirror <bundle> <new-offline-restore.git>` followed by `git -C <new-offline-restore.git> fsck --full --strict`; verify `HEAD` and all advertised refs against the private report. Never push a mirror. The verified bundle includes Git objects and history, not GitHub account settings, App credentials or service metadata.
- **Make fresh backups** before approved production configuration or data changes, after large imports or mappings, and on a retention cadence the owner manages. Verify private visibility and use the exact approved Git URL with existing authentication. Make `git clone --mirror <approved-url> <new-encrypted-local-mirror.git>`, check `git ls-remote --refs <approved-url>` against `git -C <mirror> for-each-ref --format='%(objectname)%09%(refname)'`, run `git -C <mirror> fsck --full --strict`, and create a self-contained `git -C <mirror> bundle create <bundle> --all`. Verify by restoring into another empty local clone. If Git LFS or submodules are introduced, back those up separately; don't claim the bundle contains them.
- **Record and compare privately.** In the source checkout run `node scripts/inspect-study-snapshot.mjs <offline-mirror.git> <full-private-commit> arne753` with stdout directed to your encrypted private backup storage, never to the public source tree. It runs the current adapter with writes disabled and measures counts, ID-set hashes, project IDs, durations, diagnostics, timers and Clockify mapping candidates. Recheck the live default branch before proceeding. Pause trackers and automation for data-changing work; if writers are active, coordinate the window rather than interrupt timers from the release job.
- **Rollback app access or software first.** For a bad cutover, pause use and remove **only** the production repository from the existing Study App selection; preserve the sandbox, token-expiry choice, Worker and Git data. No pre-cutover data restore is needed if no cutover write happened. For a software regression, revert the release commit in the **source repository** through a PR, deploy `main` and check the Pages/Worker smoke and the sandbox. A Pages rollback never rolls back data.
- **Rollback a data change only with separate written approval.** Pause writers and back up the current private state first. Rehearse on an offline clone of the current backup; compare against the pre-change baseline and retain legitimate later writes. Revert only the identified change commits (newest first) or create a reviewed repair commit if valid edits overlap. Validate counts, IDs, durations and the exact diff, then push normally or through a private PR. Never force-push, push a mirror, reset to the old backup, overwrite entry directories, or discard later valid work.

## Routine development and releases

For the staged analytics update, check [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) for the candidate and last independently verified Pages commit. Release 1 makes no data migrations or authentication changes. If a reviewed release regresses, revert its source PR on `main`, let Pages rebuild, then verify the public version and synthetic preview. Do not roll back workspace data or change the Worker, GitHub App, or saved sign-ins.

Release 4 adds a browser-only cache for eligible historical blobs and hardens the local vault lifecycle. Verification needs a saved synthetic workspace, a complete browser process restart, and current repo/branch authorization before showing correct records. For local cache recovery use **Settings → Clear cached history** and reopen the workspace. Clear the disk cache, not the vault or the repository. If rolling back Release 4, cached ciphertext is not needed by the previous source release, and the saved credential and Git history remain compatible.

For a Release 4 rollback, use the previous verified app source as the reference but keep the browser-managed reset safeguard and the current owner-authorized Wrapped visibility in the rollback PR. Revert the affected cache source, or backport the reset safeguard before deploying a full source revert. An unpatched older build still exposes an unsafe in-app reset while other tabs can write; an already-loaded tab does not get new code until it reloads. Full user-initiated local erasure requires closing every tab on the origin before clearing site data in browser settings; see [browser security](SECURITY.md#browser-and-credentials). Do not clear anyone's vault or revoke a credential for a routine source rollback.

Release 4 is verified live at `628bd51c75e0e0d8351fe9c6dd8c0f990e6dc376` (`1.0.0-study.628bd51c`, [Pages](https://github.com/arne753/workaddict-study/actions/runs/49249537679)). The previous working source is `69fa1d0c3236a283f967d11fecb8397fc5beae0d`, not a data revision. For a rollback, start a separate source branch and use the exact-head CI, independent review and matched synthetic preview on the rollback PR, then recheck the new public Pages SHA, version, Wrapped gate and helper smoke. No owner action is pending for this rollout.

1. Clone only the **source** repository. `git switch main`, `git pull --ff-only origin main`, then `git switch -c codex/<short-change-name>`. Develop and test with synthetic fixtures or the sandbox; never attach a production data remote to the source checkout.
2. Run `npm ci --ignore-scripts`, `npm test -- --maxWorkers=2`, `npm run lint`, `npm run build`, and `npm audit --omit=dev --audit-level=high`. For shared auth/storage, also type-check the Worker and MCP. For browser checks, build without App configuration, then run `npx playwright install webkit` and `npm run test:browser`. The browser tests intercept all workspace requests with synthetic data; CI runs them before packaging the isolated preview. Review the PR's **CI** checks and download **study-synthetic-preview** from its run. Run only trusted source artifacts. The separate [hosted synthetic preview](https://workaddict-study-preview.pages.dev/) is demo-only: no real login, GitHub/Clockify API calls, or production secrets. It is not evidence of live GitHub synchronization.
3. To refresh the hosted preview, extract the trusted artifact into a new `dist-preview` folder. Confirm `dist-preview/_headers` includes `connect-src 'none'` and select the `workaddict-study-preview` project, not the login Worker. Using the existing Cloudflare session, run `npx --yes wrangler@4.169.1 pages deploy dist-preview --project-name workaddict-study-preview --branch preview --force`. This uses the free static Pages project, not a background server; `--force` selects direct Pages upload instead of framework detection. For a local-only preview, run `npm exec -- vite preview --outDir dist-preview --host 127.0.0.1 --port 4174 --strictPort` and open `http://127.0.0.1:4174/`. Use **Try the demo** only. Rehearse GitHub-dependent changes with the private sandbox, not the hosted demo.
4. Merge the reviewed source PR to `main`. [Deploy to GitHub Pages](https://github.com/arne753/workaddict-study/actions/workflows/deploy.yml) repeats tests, lint, build and the audit gate. The `github-pages` environment accepts only `main`. Verify the served version and run `node scripts/verify-study-deployment.mjs https://workaddict-study-login.arne753.workers.dev`. Keep the production URL and existing OAuth configuration. When a change needs a real App check, select only the sandbox from the production site first and check live behavior before asking the team to use the release.
5. Keep old and new clients compatible: preserve persisted file names, schema/IDs, unknown fields, and running timers; read missing optional fields and use backward-compatible writes. Don't reset local profiles or revoke sign-ins for a normal deploy. Use a separate approved migration/release plan if both browser versions cannot safely coexist. The CI and Pages workflows do not have a production data credential.

### Staged release review

On December 13, 2026, the owner replaced the separate human GitHub approving review for PRs #15–#18 with a thorough independent code-review pass, preferably by a fresh-context review agent. Record the reviewed base, head, scope, findings and their resolution. Resolve all critical and high-severity findings and verify the resulting diff before merge. Never represent a code-review agent's result as a human GitHub approval. This change is limited to these four releases and does not change any GitHub-enforced branch or deployment rules.

Verify all automated gates, exact-head CI and the matching isolated synthetic preview against the reviewed head and base. Merge through the normal PR flow without bypassing any rule. Verify the successful Pages run, merged commit and served app version using public assets and smoke checks only. Reconcile and retarget #16, #17 and #18 only after their respective predecessors are live and verified, then repeat the same checks. No extra owner approval is required unless a critical technical, security or data-integrity blocker remains. Keep source-only rollback and leave production records, timers, saved sign-ins, the GitHub App and login Worker untouched.

The Dutch Weekly Wrapped follow-up lifts the pause in the standard production build. CI builds production mode without App configuration and uses intercepted synthetic requests to verify Monday 07:00 workspace-local publication, unseen/replay entries, reload and archive. Run `npm run test:browser` against a separate `npm run build -- --mode study-preview` build with all App configuration unset. Never promote the preview build to production.

If the Dutch recap regresses, restore the previous production-disabled gate and its hidden-state test in a reviewed source-only PR, or revert this follow-up through the same review and Pages workflow. Keep the existing browser-local viewed keys, saved sign-ins, encrypted cache, browser-managed reset safeguard, Worker and workspace records unchanged. Verify the resulting Dashboard state through the in-memory demo before handing off.

For a view-tracking rollback, revert only that source PR. The previous app preserves the optional `wrappedViews` preference field when changing favorites. Do not remove recorded views from Git history, rewrite preferences, reset local storage, redeploy the Worker, or revoke credentials. The rollback stops new synchronization and removes the administrator overview; the existing browser-local replay and archive remain available.

**Trust boundary:** GitHub Write collaborators can bypass in-app roles by editing repository files directly. Keep collaborators trusted. The production Pages path shares browser storage with other paths on the same origin; do not host untrusted code on `arne753.github.io`. Use the separate preview origin for candidates. Earlier public visibility cannot recall historical copies or caches.
