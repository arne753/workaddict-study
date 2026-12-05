import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const [gitDir, revision, owner] = process.argv.slice(2)
if (!gitDir || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(revision ?? '') || !owner) {
  console.error('Usage: node scripts/inspect-study-snapshot.mjs <local-git-dir> <full-commit-id> <owner-login>')
  process.exit(2)
}

const git = (...args) => execFileSync('git', ['--no-replace-objects', `--git-dir=${gitDir}`, ...args], {
  encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
})
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

async function inspect() {
  const server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false, logLevel: 'silent',
    server: { middlewareMode: true, ws: false, watch: null }, appType: 'custom',
  })
  try {
    const [{ RepoAdapter }, { StaticIdentity }, { entriesCodec, isLogin }, { StorageError }, { MAX_FILE_BYTES }] =
      await Promise.all(['repoAdapter', 'memoryStore', 'validate', 'errors', 'github/githubStore'].map(
        (module) => server.ssrLoadModule(`/src/storage/${module}.ts`),
      ))
    if (!isLogin(owner)) throw new Error('Invalid owner')
    const knownPaths = /^(?:tracker\.json|workspace\.json|roles\.json|entries\/[^/]+\/\d{4}-\d{2}\.json|timers\/[^/]+\.json)$/
    const rows = git('ls-tree', '-r', '-l', '-z', revision).split('\0').filter(Boolean).map((row) => {
      const match = /^(\d+) (\w+) ([a-f0-9]+)\s+(\d+|-)\t([\s\S]+)$/.exec(row)
      if (!match) throw new Error('Unexpected tree record')
      return { mode: match[1], kind: match[2], oid: match[3], bytes: Number(match[4]), path: match[5] }
    })
    const files = new Map(rows.filter(({ path }) => knownPaths.test(path)).map((row) => [row.path, row]))
    const store = {
      listFiles: async () => new Map([...files].map(([path, row]) => [path, row.oid])),
      read: async (path) => {
        const row = files.get(path)
        if (!row) return null
        if (row.mode !== '100644' || row.bytes > MAX_FILE_BYTES) throw new StorageError('corruptData')
        try {
          return JSON.parse(git('cat-file', 'blob', row.oid))
        } catch {
          throw new StorageError('corruptData')
        }
      },
      write: async () => { throw new Error('Snapshot is read-only') },
      writeMany: async () => { throw new Error('Snapshot is read-only') },
      invalidate: () => {},
    }
    const adapter = new RepoAdapter(store, new StaticIdentity({ login: owner, avatarUrl: null }, null, new Set([owner])))
    let initializesWithoutWriting = false
    try {
      await adapter.init()
      initializesWithoutWriting = !adapter.readOnly
    } catch (error) {
      if (error?.message !== 'Snapshot is read-only') throw error
    }
    const [entries, workspace, timers, roles] = await Promise.all([
      adapter.listAllEntries(), adapter.getWorkspace(), adapter.listTimers(), adapter.listRoles(),
    ])
    const entriesPaths = [...files.keys()].filter((path) => path.startsWith('entries/')).sort()
    let validStoredRows = 0
    let rejectedRows = 0
    let unreadableEntryFiles = 0
    for (const path of entriesPaths) {
      try {
        const decoded = entriesCodec.decode(await store.read(path), path)
        if (decoded.unreadable) unreadableEntryFiles++
        validStoredRows += decoded.value.length
        rejectedRows += decoded.issues
      } catch (error) {
        if (error?.kind !== 'corruptData') throw error
        unreadableEntryFiles++
      }
    }
    let totalMilliseconds = 0n
    const historicalOwners = new Map()
    for (const entry of entries) {
      const duration = BigInt(Date.parse(entry.end)) - BigInt(Date.parse(entry.start))
      totalMilliseconds += duration
      if (!entry.login.startsWith('clockify.')) continue
      const tally = historicalOwners.get(entry.login) ?? { entries: 0, milliseconds: 0n }
      tally.entries++
      tally.milliseconds += duration
      historicalOwners.set(entry.login, tally)
    }
    const rolesByLogin = Object.fromEntries(roles.members.map(({ login, role, owner: admin }) => [login, { role, admin }]))
    const ids = [...new Set(entries.map(({ id }) => id))].sort()
    const projectIds = [...new Set(workspace.projects.map(({ id }) => id))].sort()
    return {
      revision, initializesWithoutWriting, schemaReadOnly: adapter.readOnly,
      appDataProblems: adapter.dataProblems().map(({ path, kind }) => ({ path, kind })),
      entryFiles: entriesPaths.length, unreadableEntryFiles, rejectedRows, validStoredRows,
      appVisibleEntries: entries.length, uniqueEntryIds: ids.length,
      duplicateStoredIds: validStoredRows - ids.length, entryIdSetSha256: digest(ids),
      entryFilesSha256: digest(entriesPaths.map((path) => [path, files.get(path).oid])),
      historicalTotalMilliseconds: totalMilliseconds.toString(),
      projects: workspace.projects.length, uniqueProjectIds: projectIds.length, projectIdSetSha256: digest(projectIds),
      workspaceBlob: files.get('workspace.json')?.oid ?? null,
      studyGroups: workspace.study?.groups.length ?? 0, hasStudyAssignments: !!workspace.study,
      runningTimers: timers.length, gitlinks: rows.filter(({ kind }) => kind === 'commit').length,
      rolesByLogin,
      clockifyMappingPlan: [...historicalOwners].sort(([first], [second]) => first.localeCompare(second))
        .map(([source, { entries, milliseconds }]) => ({
          source, entries, milliseconds: milliseconds.toString(), targetGitHubLogin: null, approved: false,
        })),
    }
  } finally {
    await server.close()
  }
}

try {
  process.stdout.write(`${JSON.stringify(await inspect(), null, 2)}\n`)
} catch {
  console.error('Could not inspect the local snapshot; no repository write was attempted.')
  process.exitCode = 1
}
