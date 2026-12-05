import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Account, type EngineInfo, FAMILY_NAMES, type Params, RequestError } from '@vecdo/protocol'
import { Backups } from './backups.ts'
import { Context } from './context.ts'
import { Decisions } from './decisions.ts'
import { type Adapters, Runner } from './runner.ts'
import { startServer } from './server.ts'
import { Store } from './store.ts'
import { Workspaces } from './workspaces.ts'

export interface Engine extends EngineInfo {
  close(): Promise<void>
}

/** Starts an engine that keeps everything it stores in `dataDir`. */
export async function startEngine(
  dataDir: string,
  adapters: Adapters,
  options: { silenceMs?: number } = {},
): Promise<Engine> {
  const logDir = join(dataDir, 'logs')
  mkdirSync(logDir, { recursive: true, mode: 0o700 })
  const store = new Store(join(dataDir, 'data.db'))
  const decisions = new Decisions(store)
  const backups = new Backups(join(dataDir, 'backups'))
  const workspaces = new Workspaces(store, backups, join(dataDir, 'workspaces'))
  const context = new Context(store, join(dataDir, 'context'))
  const runner = new Runner({ store, workspaces, context, decisions, adapters, logDir, ...options })
  const addAccount = ({ home, ...account }: Params<'account.add'>): Account => {
    if (adapters[account.family].hasOneLogin) {
      const other = store.listAccounts().find((a) => a.family === account.family && a.id !== account.id)
      if (!other) return store.addAccount({ ...account, home: null })
      const name = FAMILY_NAMES[account.family]
      throw new RequestError('invalid', `${name} has one login for this computer, and that is "${other.label}" already`)
    }
    if (home && !existsSync(home)) throw new RequestError('not_found', `No folder ${home}`)
    const folder = home === undefined ? join(dataDir, 'accounts', account.id) : home
    if (home === undefined) mkdirSync(join(dataDir, 'accounts', account.id), { recursive: true, mode: 0o700 })
    return store.addAccount({ ...account, home: folder })
  }
  const token = randomBytes(32).toString('base64url')
  const server = await startServer({ store, context, decisions, runner, workspaces, addAccount }, token)
  const info: EngineInfo = { url: server.url, token, pid: process.pid }

  // Apps on this computer read this file to find the engine. Replaced in one step, so nobody reads half of it.
  const file = join(dataDir, 'engine.json')
  writeFileSync(`${file}.new`, JSON.stringify(info), { mode: 0o600 })
  renameSync(`${file}.new`, file)

  return {
    ...info,
    async close() {
      rmSync(file, { force: true })
      await runner.close()
      await server.close()
      store.close()
    },
  }
}
