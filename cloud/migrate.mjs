import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { database, importSql, verify, extract, ensure, hash } from './tools.mjs'
import { protectMirror, capture, rollbackTree, seal, open, save, parseRecord } from './recovery.mjs'

const [command, ...args] = process.argv.slice(2)
const readJson = (file) => parseRecord(readFileSync(file, 'utf8'))
const db = database()
async function main() {
  switch (command) {
    case 'key':
      save(args[0], randomBytes(32))
      break
    case 'backup-git':
      protectMirror(args[0], args[1], readFileSync(args[2]), args[3])
      break
    case 'backup-sql': {
      const key = readFileSync(args[2])
      const dump = readFileSync(args[0])
      save(args[1], seal(dump, key))
      const restored = open(readFileSync(args[1]), key)
      ensure(restored.equals(dump), 'restore mismatch')
      db.raw.exec(restored.toString())
      ensure(
        db.prepare('PRAGMA integrity_check').first().integrity_check === 'ok',
        'SQL restore failed',
      )
      break
    }
    case 'restore-sql':
      save(args[1], open(readFileSync(args[0]), readFileSync(args[2])))
      break
    case 'prepare': {
      const snapshot = capture(args[0], readJson(args[1]), readFileSync(args[2], 'utf8'))
      const sql = importSql(snapshot)
      db.raw.exec(sql)
      db.raw.exec(sql)
      await verify(db, snapshot, true)
      save(args[3] + '.json', JSON.stringify(snapshot))
      save(args[3] + '.sql', sql)
      break
    }
    case 'verify':
      db.raw.exec(readFileSync(args[1], 'utf8'))
      const snapshot = readJson(args[0])
      await verify(db, snapshot, true)
      if (args[2]) {
        const { repo, branch, repo_id, synthetic } = snapshot.binding
        const scope = hash(JSON.stringify([repo.toLowerCase(), branch]))
        const source = hash(JSON.stringify(snapshot))
        save(args[2] + '.scope', scope)
        save(
          args[2] + '.activate.sql',
          "UPDATE control SET phase='live', revision=revision+1 WHERE singleton=1 AND revision=1 AND phase='locked' AND source_hash='" +
            source +
            "' AND repo_id=" +
            repo_id +
            ' AND synthetic=' +
            Number(synthetic) +
            ';\n',
        )
      }
      break
    case 'reverse': {
      db.raw.exec(readFileSync(args[0], 'utf8'))
      ensure(
        db.prepare('SELECT phase FROM control').first()?.phase === 'locked',
        'freeze D1 before rollback',
      )
      const snapshot = await extract(db)
      await verify(db, snapshot)
      const rebuilt = database()
      rebuilt.raw.exec(importSql(snapshot))
      await verify(rebuilt, snapshot, true)
      rebuilt.raw.close()
      rollbackTree(snapshot, args[1])
      break
    }
    default:
      throw Error('unknown offline operation')
  }
}
try {
  await main()
  console.log('Verified offline operation.')
} catch {
  console.error(
    'Offline operation failed. Keep the write fence in place. Inspect the private inputs locally.',
  )
  process.exitCode = 1
} finally {
  db.raw.close()
}
