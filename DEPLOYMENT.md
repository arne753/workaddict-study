# Workaddict Study: owner setup and acceptance

**Do not connect, install on, clone, import into, or change the real study-data repository until the owner explicitly approves.** Use the [private synthetic sandbox](https://github.com/arne753/workaddict-study-sandbox) first. Pages being live is not production acceptance; see [REVIEW.md](REVIEW.md) for what has actually been verified.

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

3. Return to [your GitHub Apps](https://github.com/settings/apps) → **Edit** the Study App → **Install App** → **Install** beside `arne753`. Choose **Only select repositories** → `workaddict-study-sandbox` → **Install**. If already installed, use [Installed GitHub Apps](https://github.com/settings/installations) → **Configure** → **Repository access** and verify **only the sandbox** is selected before saving. Do not select **All repositories** or the original data repository. Complete the authorization if GitHub prompts. If your callback runs before the installation is finished, open the Study site again and choose **Sign in with GitHub**.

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

1. As Team Leader, open **People → New study group**, enter a name, and click **Save study group**. Check the people to include and use **Add to group**. Open **Projects**, check several imported subjects, choose **Assign access**, choose **Selected study groups only**, check the intended groups, and click **Save assignments**. Verify that only those groups are shown for the selected projects, and check a nonmember’s new-timer project picker. This single workspace commit replaces all previous access for those projects, including shared and old individual exceptions. Other projects and historical activity stay unchanged.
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

## Real data backup, cutover, and rollback (approval required)

1. **Approval and freeze.** Do not open the real workspace until the owner approves. Only after approval, verify **Private** in the real repo's **Settings → General → Danger Zone** and review collaborators and branch rules. The original repo was reported public earlier and private at the last review; changing visibility can't recall past copies or caches. Review prior exposure. Agree on a maintenance window, stop timers, sign out of other tracker sessions, and pause imports and all writers (including automation). Don't send the real repository link or exports to the reviewer.
2. **Back up and record a baseline.** Using existing GitHub authentication (no new broad token), make an offline mirror on an encrypted, non-synced drive. Run these commands only for the owner-approved repository, replacing the placeholders. Verify the default branch and record the private baseline SHA, count by login/project, typical date boundaries, and all IDs via existing exports. An app export is useful for comparisons but not a substitute for the mirror.

   ```powershell
   $backup = 'X:\EncryptedBackup\study-pre-cutover.git'
   git clone --mirror 'https://github.com/OWNER/APPROVED-PRIVATE-REPO.git' "$backup"
   git -C "$backup" fsck --full
   git -C "$backup" rev-parse 'refs/heads/DEFAULT-BRANCH'
   ```

3. **Cutover in place, no re-import.** Require the full sandbox acceptance first. Add only the approved private repository to the Study App installation. First sign in as the owner and compare data/roles/projects against the baseline. This opens the existing schema (it can create missing metadata or workspace files); stop if the expected schema, counts or history differ. Do not replace data or “test” on the real repository. Only then make separately approved assignments or mappings, one validated commit at a time. Compare counts/IDs again, record the private SHAs, and resume the team after owner sign-off. Avoid running two trackers against the same data while rolling out.
4. **Rollback without force.** Freeze all writes again. Back up the current state separately so new work is not lost. Disable the affected client path or remove only that repository from the Study App installation if needed. If entries need to be reverted, compare Git history with the baseline and have the owner identify the exact migration commits; in a fresh private clone on the default branch use `git revert --no-edit COMMIT_SHA` (newest approved migration commit first, or a reviewed repair commit if newer valid entries overlap). Review the before/after counts, IDs, any conflicts and the diff; push normally or via a private PR if branch protection requires it. Never force-push, push the mirror, bulk replace directories, or discard later valid work. Reverting the Pages source alone does not roll back data.

**Trust boundary:** GitHub Write collaborators can bypass all in-app roles via direct repository edits. Keep collaborators trusted. GitHub Pages paths share browser storage at the origin; if other sites on `arne753.github.io` are not trusted, move Study to a dedicated hostname and update the OAuth/callback/CSP configuration together before real-data cutover.
