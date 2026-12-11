// Probe of the independent re-review of ead0d898: sourcing the usual files of a shell. Kept as a test: what it says
// must stay as reviewed, in expected/.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, vi } from 'vitest'

const fake = vi.hoisted(() => ({ home: '' }))
vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>()
  const homedir = () => fake.home || os.homedir()
  return { ...os, homedir, default: { ...os, homedir } }
})

import { concernsOf } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeHome, probeOutput } from './log.ts'

test('dotfiles', () => {
  fake.home = join(probeHome('dotfiles'), 'me')
  mkdirSync(join(fake.home, '.nvm'), { recursive: true })
  writeFileSync(
    join(fake.home, '.zshrc'),
    'export ZSH="$HOME/.oh-my-zsh"\nZSH_THEME="robbyrussell"\nplugins=(git)\nsource $ZSH/oh-my-zsh.sh\neval "$(rbenv init - zsh)"\nexport PATH="$HOME/.local/bin:$PATH"\n',
  )
  writeFileSync(
    join(fake.home, '.bashrc'),
    '[ -f ~/.fzf.bash ] && source ~/.fzf.bash\nexport NVM_DIR="$HOME/.nvm"\n[ -s "$NVM_DIR/nvm.sh" ] && \\. "$NVM_DIR/nvm.sh"\n',
  )
  writeFileSync(
    join(fake.home, '.nvm/nvm.sh'),
    'nvm_clear_cache() {\n  command rm -rf "${NVM_DIR}/.cache"\n}\nnvm() { :; }\n',
  )
  const task = temporaryFolder()
  for (const command of [
    'source ~/.zshrc',
    'source ~/.bashrc',
    'source ~/.nvm/nvm.sh && nvm use 20',
    '. ~/.nvm/nvm.sh',
  ]) {
    for (const mode of [false, 'full'] as const) {
      const concerns = (concernsOf as any)(command, task, undefined, 0, mode)
      probeSays(
        `[dotfiles] (${mode === 'full' ? 'full' : 'guarded'}) ${command} -> ${concerns.map((c: any) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'}`,
      )
    }
  }
})

const probeSays = probeOutput(import.meta.url)
