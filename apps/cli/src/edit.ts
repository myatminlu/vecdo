import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { spawnSync } from '@vecdo/engine/processes'

/** Opens the editor of the user, or takes the new text from a pipe. */
export async function editText(before: string, name: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const given = await text(process.stdin)
    if (!given.trim()) throw new Error('The new text is empty, so nothing was saved.')
    return given
  }
  const folder = mkdtempSync(join(tmpdir(), 'vecdo-edit-'))
  const file = join(folder, name)
  const editor = process.env.VISUAL || process.env.EDITOR || 'nano'
  try {
    writeFileSync(file, before)
    // Through the shell, because it can have options, like "code --wait".
    const { status } = spawnSync('/bin/sh', ['-c', `${editor} "$1"`, 'sh', file], { stdio: 'inherit' })
    if (status !== 0) throw new Error(`The editor "${editor}" ended with an error, so nothing was saved.`)
    return readFileSync(file, 'utf8')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
