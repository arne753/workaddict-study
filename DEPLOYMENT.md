# Deploying Workaddict Study

- Source: [arne753/workaddict-study](https://github.com/arne753/workaddict-study)
- Pages: [https://arne753.github.io/workaddict-study/](https://arne753.github.io/workaddict-study/)
- Deployment source: **Settings → Pages → Build and deployment → GitHub Actions**. The Deploy to GitHub Pages workflow runs on pushes to `main` and can be dispatched manually. It publishes only the Vite `dist` artifact. Do not copy data files into the app repository or `public/`.

## Validate without study data

1. Open the public site and select **Try the demo**. Demo data is in memory only. Use this to verify the app and UI before signing in.
2. For a live acceptance test, create a **separate private GitHub repository** (a free GitHub organization is convenient for its fine-grained token policies). Invite test members with Write access and accept their invitations. Keep exactly one trusted repository admin and avoid assigning the Leader role to additional accounts. Add only fabricated projects and entries.
3. Use **Sign in with a token** until GitHub App login is configured; each user's token must be limited to the data repo where supported and grant Contents read and write. GitHub does not offer a fine-grained token for every outside-collaborator arrangement; prefer the GitHub App rather than broadly scoped classic tokens. Do not paste credentials in chats or log them. Test with two separate browser profiles, and verify start, description/project update, automatic refresh, stop and latest activity as a Worker and Leader. Workaddict imposes no five-user cap; the host's limits still apply.

## Enable GitHub sign-in without personal tokens

Do this once in your GitHub and Cloudflare accounts. No local computer needs to stay running afterwards.

1. In GitHub **Settings → Developer settings → GitHub Apps → New GitHub App**, set the homepage and exact OAuth callback to `https://arne753.github.io/workaddict-study/` (trailing slash matters). Enable **Request user authorization (OAuth) during installation**; disable webhook and device flow. Give only **Contents: read and write** and **Metadata: read**, with no account or organization permissions. If using the app on repositories outside the app owner's account, allow installation on the necessary accounts. This version uses user tokens and does not implement a refresh-token exchange; clear **Expire user authorization tokens** if your policy permits, and revoke user authorizations when no longer needed. Otherwise users must sign in again when their token expires.
2. In `login-helper/` authorize Wrangler (`npx wrangler@4 login`) and run `npx wrangler@4 deploy --config wrangler.study.toml --var "CLIENT_ID:<public GitHub App client ID>"`. Set the generated **client secret** with `npx wrangler@4 secret put CLIENT_SECRET --config wrangler.study.toml` via the interactive prompt. Never use a build variable, shell history, chat or the source repository for that secret. The helper is an OAuth exchange only and does not read or store study data. Its checked-in configuration allows only this Pages origin and exact callback.
3. In the **source repository**, go to **Settings → Secrets and variables → Actions → Variables** and set all three public values: `VITE_GITHUB_APP_CLIENT_ID` (public client ID), `VITE_GITHUB_APP_SLUG` (the slug from the GitHub App URL), and `VITE_LOGIN_HELPER_URL` (the HTTPS Worker base URL, without `/token`). The Pages build disables GitHub App sign-in when none are set; it does not use the upstream helper in that deployment. Manually run **Deploy to GitHub Pages** after setting them.
4. Install the App on **only the separate private synthetic test data repository** first. Verify login in two browser profiles before installing it on any real-data repository. Use GitHub's collaborator and App installation management to revoke access when someone leaves.

## Protect and retain Clockify history

1. The repository intended to hold original data was reported **public** during inspection. Without opening the app against it, have the owner verify its visibility in GitHub **Settings → General → Danger Zone → Change repository visibility** and make it **Private**. A visibility change does not recall copies, forks or cached data that may already exist. Review previous exposure and scope your response accordingly.
2. After securing access, make an encrypted, access-restricted backup of the full Git repository including refs and history. Record file, member, entry and project counts locally without sharing rows. If testing a restore, use a separate restricted sandbox or, preferably, sanitized fixtures, never the public app repository.
3. No migration is required: schema v1 entries, stable IDs, project/tag metadata, historical logins, and existing settings are read as before. `workspace.json` optionally gains `study` only when a leader saves assignments. An absent `study` field leaves all non-archived projects selectable. New restrictive workspaces allow unprojected entries; assigning a subject does not hide another member's records. Saving assignments never rewrites entries.
4. Only after owner approval, open the real private repository via the new deployment. Check legacy record counts, date boundaries and identity mappings without re-importing Clockify. If switching back, use the intact upstream-compatible history; stop writing and review the backup if a rollback is needed. Avoid `git push --force` or wholesale directory replacement.

## Security boundary

Private GitHub repository permissions protect access from outsiders. Workaddict role and study-project checks apply in this app; they do **not** prevent a member with GitHub Write access from directly changing `entries/`, `timers/`, `workspace.json` or `roles.json`. Keep the collaborators trusted and review Git history. Do not use shared browsers for saved credentials or workspace data, and leave optional AI integrations disabled unless the team has agreed to use them. If untrusted contributors must be unable to bypass roles, deploy a server-side write authority instead of granting direct GitHub Write access.

Treat the whole Pages origin as trusted: browser storage is shared with other pages served from the same origin. If you also host untrusted code under that origin, use a dedicated hostname for the tracker and update the exact OAuth callback, Worker origin allowlist, and Pages settings together.
