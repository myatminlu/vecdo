// The fake agents of the tests of the engine (apps/engine/test/fakes) as programs that are installed, in the place of
// the real ones: they say a version, let themselves be updated, and use the folder of the login that the real ones use
// when nobody names one, which the tests always do. Started by fake.rs with the name of the agent and its words.
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const [node = '', file = '', name = '', ...words] = process.argv
const VERSIONS = { claude: '2.1.358 (Claude Code)', codex: 'codex-cli 0.180.0', agy: '1.5.29' }
if (words.includes('--version')) {
  console.log(VERSIONS[name])
  process.exit(0)
}
if (words[0] === 'update') process.exit(0)

process.argv = [node, file, ...words]
/** A folder that the real one would have made by now. In the guard it may be closed, which the fake then says itself. */
const make = (folder) => {
  try {
    mkdirSync(folder, { recursive: true })
  } catch {}
}
if (name === 'claude') {
  process.env.CLAUDE_CONFIG_DIR ??= join(homedir(), '.claude')
  make(join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-')))
}
if (name === 'codex') {
  process.env.CODEX_HOME ??= join(homedir(), '.codex')
  make(process.env.CODEX_HOME)
}
// The login that a user has in their own agy, outside Vecdo: a new user has none.
if (name === 'agy' && !process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE) process.env.FAKE_LOGIN ??= 'signed out'
await import(name === 'agy' ? './antigravity.mjs' : `./${name}.mjs`)
