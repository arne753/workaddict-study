# Workaddict Study

- This is the AGPL-3.0 Workaddict study edition. Preserve `LICENSE`, `NOTICE`, attribution and the upstream history. Put changes in the separate source repository, not a data repository.
- Never connect to, clone, import into, change the visibility of, or migrate the owner's original data repository without explicit approval. Test with `MemoryFileStore`, `FakeGitHub`, the in-memory demo or a separate verified-private repository with synthetic data. Never print or commit credentials, production URLs containing secrets, or study records.
- React uses TanStack Query for session-specific caches. Keep remote timer reads separate from historical reads. Keep mutations in `RepoAdapter`: roles and project assignment checks must not depend on UI visibility. These checks are app-level; GitHub collaborators with write access can bypass them.
- All timestamps are stored as UTC ISO strings. For reporting and the calendar use `src/domain/zoned.ts` and half-open time intervals at local day boundaries. Keep the existing schema, IDs and unknown fields; prefer optional extensions and preserve unchanged historical projects.
- Use Context Mode for large output and analysis if available. On a clean checkout run `npm ci --ignore-scripts`, `npm test`, `npm run lint`, and `npm run build`. Use targeted Vitest tests before the full suite. Separate UI, fake-API and real service verification in reports.
- Keep `HANDOFF.md` and `CHANGELOG.md` current. See `DEPLOYMENT.md` for the Pages build, optional authentication helper, privacy and cutover checks.
- Review dependency updates before merging them. Do not restore the upstream auto-merge job in this standalone source repository.
