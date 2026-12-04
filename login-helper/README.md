# Workaddict Study login helper

This Cloudflare Worker exchanges a GitHub App authorization code and PKCE verifier for a user access token. It is not a storage backend. GitHub requires the App's client secret for the web-flow exchange, so this small service holds it on the server rather than in the Pages bundle.

| Setting | Study deployment |
| --- | --- |
| Wrangler config | `login-helper/wrangler.study.toml` |
| Worker name | `workaddict-study-login` |
| OAuth callback | `https://arne753.github.io/workaddict-study/` (including final slash) |
| Allowed browser origin | `https://arne753.github.io` (no path) |
| Client ID | Public `CLIENT_ID` binding; pass on every deploy |
| Client secret | Encrypted Worker secret `CLIENT_SECRET`, entered at the Wrangler prompt |
| Enabled route | `POST /token` and its `OPTIONS` preflight |

The helper fixes its upstream to GitHub's `/login/oauth/access_token`, does not follow redirects, uses no cookies, and only returns the access token, token type and scope. No refresh token leaves the Worker. `Cache-Control: no-store` prevents caching. Origin and callback allowlists must match; an allowed Pages origin does not allow other paths on that origin. The Worker logs status and an allowlisted origin only; Worker's persisted observability and preview URLs are disabled. The Worker never sees study records or calls the repository API.

Follow the [owner setup](../DEPLOYMENT.md#configure-github-app-sign-in) for the GitHub App registration and deployment commands. CI tests the helper but does not deploy it or require Cloudflare secrets. Keep token expiration enabled and use reauthorization instead of a stored refresh token. The shipped config intentionally does not allow a localhost OAuth callback; run the tests or use a separate development App and allowlist if necessary.

```sh
npx tsc -p login-helper/tsconfig.json
npx vitest run login-helper
node scripts/verify-study-deployment.mjs https://YOUR-WORKER.workers.dev
```

The type-check and tests run from the source repository root. The live smoke script checks configuration and rejection paths without any credentials. It does not prove a successful real GitHub App authorization.
