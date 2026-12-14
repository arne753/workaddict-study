# Workaddict Study

[Open Workaddict Study](https://arne753.github.io/workaddict-study/) · [Owner setup and cutover](DEPLOYMENT.md) · [Verification handoff](HANDOFF.md) · [Reviewer log](REVIEW.md)

A collaborative study tracker and Clockify alternative. This is a separately maintained edition of [Workaddict](https://github.com/Workaddict/workaddict), originally created by [Benedikt Lehner](https://github.com/BenediktLehner). This repository contains **source code only**, never team data or credentials.

## Try it or join a workspace

- **Demo:** open the site and choose **Try the demo**. It uses synthetic data in memory and needs no GitHub account.
- **Invited to a team:** first accept the GitHub invitation to the **private data repository**. Open the team's Workaddict Study invite. The URL should be under `https://arne753.github.io/workaddict-study/`, unless your owner deliberately hosts a different copy.
- **GitHub App sign-in:** when enabled by the deployment owner, choose **Sign in with GitHub**, authorize that deployment's app, and choose the invited repository. Nobody needs to create or share a token. If the button is missing, ask the deployment owner to configure it; do not install the original Workaddict app or create a broadly scoped classic token as a workaround.
- **Stay signed in:** the hosted Study App has no scheduled token expiration. Check **Stay signed in on this device** on a trusted device to save your workspace in the local encrypted vault. If GitHub revokes access, sign in again with the same account. See [SECURITY.md](SECURITY.md) for revocation and shared-device advice.
- **Local history cache:** a saved, verified workspace can reopen unchanged historical data from encrypted browser storage. Clear the disk cache in **Settings → Private history cache** without removing your saved sign-in or altering workspace data.
- **Personal access token alternative:** where GitHub supports it, use a fine-grained token limited to **one** private repository, with **Contents: Read and write**, **Metadata: Read**, and a short expiration. Outside collaborators on a personal repository should use the GitHub App. Don't share tokens or save a workspace on a shared device.

The owner reported signing in with the GitHub App and opening the private test workspace. [Production acceptance](REVIEW.md) still requires live synchronization between two independent accounts; a Pages deployment and the demo do not prove this.

## Manage a study group

- **Dashboard** shows everyone’s latest activity, live timers and time today. **Tracker** is for tracking and editing; **Calendar** shows time blocks across a day, week or month; **Statistics** keeps historical comparisons and exports.
- In **People**, create groups, then select members and choose **Add to group**. Workers edit their own time; Team Leaders also manage projects, groups and other members’ time. Authorized GitHub repository admins alone assign roles. A stored Editor has Worker permissions. GitHub Write access can bypass app checks; only invite trusted collaborators.
- In **Projects**, search by name or direction code, select the matching subjects, then choose **Assign groups → Make exclusive to selected groups**. The preview shows what changes before one workspace update. Use **Add projects in bulk** to paste new subjects, or **Archive** to remove subjects from the picker without removing history or favorites. Permanent deletion in GitHub workspaces is preview-only.
- Use **Settings → Advanced / Data Management → Reassign entries** to map a `clockify.` identity to a verified collaborator after checking the preview counts. Back up first. Never re-import a history just to rename people. Follow the [identity mapping procedure](DEPLOYMENT.md#identity-mapping-rehearsal-and-verification).
- Legacy tags, issue links and other metadata stay in existing records and backups, but are no longer tracking features. AI and MCP setup are not exposed in the Study interface.

[Synthetic desktop and mobile screenshots](docs/screenshots/README.md).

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
