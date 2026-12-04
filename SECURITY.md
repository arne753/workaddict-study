# Workaddict Study security

## Report a vulnerability

Use the [private vulnerability report form for `arne753/workaddict-study`](https://github.com/arne753/workaddict-study/security/advisories/new). For a non-security bug, use [Study issues](https://github.com/arne753/workaddict-study/issues) with synthetic examples. Do not put credentials, OAuth callback query strings, private data links, exports or study records in public issues or logs. For a vulnerability specific to the original project, report it there separately.

## Access and data

- Study data belongs in a **private** GitHub repository separate from the public Pages source. The browser talks directly to `api.github.com` with the signed-in member's credential. GitHub determines which repositories the member can access and write to. Keep collaborators trusted and review Git history.
- Workaddict Study roles and project assignments are enforced in the app, not by GitHub. Members with GitHub Write access can edit repository files directly. Group assignments limit projects for new work; they do not hide historical entries or reports. Teams that need stronger separation need a server-side write authority instead of direct GitHub Write access.
- Only install the **deployment's own GitHub App** on explicitly selected, private data repositories. Request **Contents: Read and write** and **Metadata: Read** only. The App user token can reach only the intersection of its installation and the user's access. Public installability of the App does not make installed repositories public; a user must still authorize it and have access.
- Prefer GitHub App user authorization over a classic `repo` token, which can read and write many repositories. If using a fine-grained personal access token, select one data repository and use the shortest practical expiration.

## OAuth and the Worker

The Pages build starts with GitHub App sign-in off unless explicitly configured. The hosted build uses an exact Pages callback, one-use tab state with PKCE S256, and the [Study login helper](login-helper/README.md). The helper requires an allowed browser origin and exact callback URI, returns `no-store` JSON, uses no cookies, and never forwards GitHub's refresh token. CORS is a browser control, not a way to authenticate callers. The Worker can only exchange a GitHub code and verifier; it does not hold a private installation key and never calls the GitHub repository API. Share only the displayed diagnostic code, never a callback URL, authentication network trace, or raw provider response.

The hosted owner's GitHub App intentionally leaves **Expire user authorization tokens** off. There is no scheduled eight-hour reauthorization and the Worker never forwards or stores refresh tokens. A stolen access token could remain usable longer, so keep the App limited to selected private repositories, save sign-in only on a trusted device, and revoke quickly if compromised. A GitHub `401` ends the active local session; use **Sign in with GitHub again** on a saved workspace with the same account. Reauthorization does not change repository entries. To revoke authorization on all devices, open [Authorized GitHub Apps](https://github.com/settings/apps/authorizations) and revoke the Study App. To remove an installation, use [Installed GitHub Apps](https://github.com/settings/installations) and remove only the intended repository or App.

## Browser and credentials

- Without a saved workspace, the access token lasts for that tab (tab session storage). Saved workspaces use the local encrypted vault. The default device key keeps tokens encrypted at rest but is not protection from malicious script running on the same origin. On a shared computer, don't save the sign-in; sign out and close the tab. Use vault locking when saving on a personal device if the threat model warrants it. Never export credentials together with study records.
- The build's meta CSP allows scripts only from its own origin and restricts network connections to GitHub's API, the configured exchange Worker, and Clockify for imports. Trusted Types and a no-referrer policy are set; the app refuses framing rather than relying on a `frame-ancestors` meta directive. A GitHub Pages path is **not** an origin boundary. Use a dedicated hostname if other sites on the same origin are not trusted, and update the OAuth callback, Worker allowlist, and Pages configuration together.
- The GitHub App client secret belongs only in Cloudflare's encrypted `CLIENT_SECRET` Worker binding. Never set it as a `VITE_` variable, use it in the command line, include it in GitHub Actions, or paste it into a chat. Cloudflare observability and preview URLs are disabled in the Study Worker configuration. If a secret leaks, replace it in Cloudflare, verify with synthetic sign-in, and remove the old one in GitHub App settings.
- AI integrations are optional and off by default. Enabling browser AI tools exposes actions for the open session to compatible agents; don't enable them for a sensitive workspace without agreement.

See [DEPLOYMENT.md](DEPLOYMENT.md) for the account setup and isolated verification gate. A successful Pages deployment does not by itself prove OAuth or live cross-account privacy and synchronization.
