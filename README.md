# Workaddict Study

[Open Workaddict Study](https://arne753.github.io/workaddict-study/) · [Owner setup and cutover](DEPLOYMENT.md) · [Verification handoff](HANDOFF.md) · [Reviewer log](REVIEW.md)

A collaborative study tracker and Clockify alternative. This is a separately maintained edition of [Workaddict](https://github.com/Workaddict/workaddict), originally created by [Benedikt Lehner](https://github.com/BenediktLehner). This repository contains **source code only**, never team data or credentials.

## Try it or join a workspace

- **Demo:** open the site and choose **Try the demo**. It uses synthetic data in memory and needs no GitHub account.
- **Invited to a team:** first accept the GitHub invitation to the **private data repository**. Open the team's Workaddict Study invite. The URL should be under `https://arne753.github.io/workaddict-study/`, unless your owner deliberately hosts a different copy.
- **GitHub App sign-in:** when enabled by the deployment owner, choose **Sign in with GitHub**, authorize that deployment's app, and choose the invited repository. Nobody needs to create or share a token. If the button is missing, ask the deployment owner to configure it; do not install the original Workaddict app or create a broadly scoped classic token as a workaround.
- **Stay signed in:** the hosted Study App has no scheduled token expiration. Check **Stay signed in on this device** on a trusted device to save your workspace in the local encrypted vault. If GitHub revokes access, sign in again with the same account. See [SECURITY.md](SECURITY.md) for revocation and shared-device advice.
- **Personal access token alternative:** where GitHub supports it, use a fine-grained token limited to **one** private repository, with **Contents: Read and write**, **Metadata: Read**, and a short expiration. Outside collaborators on a personal repository should use the GitHub App. Don't share tokens or save a workspace on a shared device.

The production acceptance gate is in [REVIEW.md](REVIEW.md): a Pages deployment and the demo do not verify real GitHub App authentication or cross-account synchronization.

## Manage a study group

- The selected private data repository stores projects, tags, entries, running timers and roles as JSON. GitHub commits provide history. In the app, Leaders manage the workspace and other members' entries; Workers and Editors cannot edit other members' entries. GitHub Write access can bypass these app checks. Only invite trusted collaborators.
- In **Projects & Groups → Study groups**, choose or create a group, select its members and projects, then opt into **Remove … selected projects from Projects for everyone** before saving if those projects should no longer be shared. This is one workspace update. Other grants and historical records stay unchanged.
- To map imported Clockify identities, use **Settings → Data → Reassign entries**. Pick a `clockify.` source and a verified collaborator, preview the expected counts, and start with synthetic data. Never re-import an already imported history to rename people. Follow the [backup and identity mapping procedure](DEPLOYMENT.md#identity-mapping-rehearsal-and-verification).
- Browser AI tools are opt-in and off by default. AI assistants, MCP setup and extensions are not required to sign in, track time or synchronize.

## Develop and verify

Use Node.js 22.12+ (or a supported newer LTS) and npm:

```sh
npm ci --ignore-scripts
npm run dev
npm test -- --maxWorkers=2
npm run lint
npm run build
npx tsc -p login-helper/tsconfig.json
npm run typecheck -w mcp
npm run build -w mcp
```

`src/domain/` holds permissions and time rules; `src/storage/` implements repository transactions; `src/features/` contains the UI. The optional [Cloudflare login helper](login-helper/README.md) only exchanges GitHub OAuth codes. The Pages build uses **no GitHub App** unless all three public deployment variables are explicitly configured. The [deployment runbook](DEPLOYMENT.md) covers configuration and synthetic two-account acceptance. Keep the original data repository disconnected until the owner explicitly approves.

Report bugs using [this repository's issues](https://github.com/arne753/workaddict-study/issues) with synthetic data only. Report vulnerabilities [privately](https://github.com/arne753/workaddict-study/security/advisories/new); see [SECURITY.md](SECURITY.md).

## License

The Study edition preserves the upstream history, attribution and [NOTICE](NOTICE). It is distributed under [AGPL-3.0](LICENSE); this public repository provides the corresponding source for the Study deployment. The original Workaddict project and the Study deployment are operated separately.
