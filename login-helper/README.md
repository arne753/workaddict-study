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

The helper fixes its upstream to GitHub's `/login/oauth/access_token`, uses no cookies, and only returns the access token, token type and scope. It uses `redirect: 'manual'` and rejects `3xx` responses without following them. `redirect: 'error'` throws on the pinned Cloudflare compatibility date without an additional flag; ordinary Node fetch mocks did not catch that failure. No refresh token leaves the Worker. Origin and exact callback allowlists and `Cache-Control: no-store` remain in force.

Worker diagnostics contain only the response status, an allowlisted origin and result code, and GitHub's HTTP status and broad response format when available. They omit the response body and headers, callback URL, secrets, authorization code, verifier, and token. Persisted observability and preview URLs are disabled. The Worker never sees study records or calls the repository API.

Follow the [owner setup](../DEPLOYMENT.md#configure-github-app-sign-in) for GitHub App registration and deployment. The hosted App owner chose to disable scheduled user authorization expiration. Use same-account reauthorization only if GitHub rejects the authorization, without storing a refresh token. CI tests the helper but does not deploy it or require Cloudflare secrets. The shipped config intentionally does not allow a localhost OAuth callback; use a different App and allowlist for a local OAuth setup.

```sh
npx tsc -p login-helper/tsconfig.json
npx vitest run login-helper
node scripts/verify-study-deployment.mjs https://YOUR-WORKER.workers.dev
```

Run the type-check, tests and smoke script from the source repository root. The live smoke checks CORS, the exact callback, and whether the Worker reaches GitHub for a deliberately invalid code. It does not prove a successful real GitHub App authorization.
