import { spawn } from 'node:child_process'
import { once } from 'node:events'

// A secret of a task on the clipboard, as the owner decided on 2026-12-10 (3a): after 60 seconds it is cleared, but only
// when the clipboard still holds exactly that secret. Only macOS lets a terminal read the clipboard again, so elsewhere
// it is copied through the terminal itself and stays, which the user is told.

/** How long a copied secret stays on the clipboard. */
export const CLEARED_AFTER_MS = 60_000

/**
 * A program that waits, then clears the clipboard of macOS if it still holds the value that it reads from its input.
 * It runs on its own, so that the terminal is free at once; the value is in its memory alone, for that minute.
 */
export const CLEAR_LATER = `
let value = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (part) => { value += part })
process.stdin.on('end', () => setTimeout(() => {
  const { execFileSync } = require('node:child_process')
  try {
    if (execFileSync('pbpaste', { encoding: 'utf8' }) === value) execFileSync('pbcopy', { input: '' })
  } catch {}
}, Number(process.argv[1])))
`

/** Puts a secret on the clipboard, and says what becomes of it. */
export async function copySecret(value: string, write = (text: string) => process.stdout.write(text)): Promise<string> {
  if (process.platform === 'darwin') {
    const copy = spawn('pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'] })
    copy.stdin.end(value)
    const [code] = await once(copy, 'close')
    if (code === 0) {
      const later = spawn(process.execPath, ['-e', CLEAR_LATER, String(CLEARED_AFTER_MS)], {
        ...{ detached: true, stdio: ['pipe', 'ignore', 'ignore'] },
      })
      later.stdin?.end(value)
      later.unref()
      return 'The clipboard is cleared in 60 seconds, if it still holds it.'
    }
  }
  // The clipboard of the terminal itself, which cannot be read back to see whether it still holds the secret.
  write(`\x1b]52;c;${Buffer.from(value).toString('base64')}\x07`)
  return 'It stays on the clipboard until you copy something else.'
}
