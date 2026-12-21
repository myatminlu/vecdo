import { once } from 'node:events'
import { type ChildProcess, spawn } from '@vecdo/engine/processes'

// A secret of a task on the clipboard, as the owner decided on 2026-12-10 (3a): after 60 seconds it is cleared, but only
// when the clipboard still holds exactly that secret. Only macOS lets a terminal read the clipboard again, so elsewhere
// it is copied through the terminal itself and stays, which the user is told. Only a terminal is given it that way: a
// file, a pipe or the log of a CI that the output goes to would keep the secret itself.

/** How long a copied secret stays on the clipboard. */
export const CLEARED_AFTER_MS = 60_000

/**
 * Waits, then clears the clipboard of macOS if it still holds the value that it reads from its input, to the last line
 * break. It runs on its own, so that the terminal is free at once; the value is in its memory alone, for that time. In
 * the shell of the system, because the program that runs vecdo may be the app, which runs no code but its own.
 */
const CLEAR_LATER = `
value=$(cat; printf x)
sleep "$1"
[ "$(pbpaste; printf x)" = "$value" ] && printf '' | pbcopy
`

/** Clears the clipboard of macOS after `ms`, if it still holds `value` then. */
export function clearLater(value: string, ms = CLEARED_AFTER_MS): ChildProcess {
  const later = spawn('/bin/sh', ['-c', CLEAR_LATER, 'sh', String(ms / 1000)], {
    ...{ detached: true, stdio: ['pipe', 'ignore', 'ignore'] },
  })
  later.stdin?.end(value)
  later.unref()
  return later
}

/** Where vecdo writes, like its output: a terminal, or something else that reads it, like a file or a pipe. */
export interface Output {
  isTTY?: boolean
  write(text: string): unknown
}

/** Why a secret was not copied where the output of vecdo is no terminal, and what to do, in one line. */
export const NOT_A_TERMINAL =
  'Not copied: here vecdo copies through the terminal, and its output is not a terminal, like in a pipe or a file, which would get the secret itself. Run it in a terminal, or show it with: vecdo secret reveal <task> <name>'

/**
 * Puts a secret on the clipboard, and says what becomes of it. Through the terminal only when `out` is one: anything
 * else is refused, with why.
 */
export async function copySecret(value: string, out: Output = process.stdout): Promise<string> {
  if (process.platform === 'darwin') {
    const copy = spawn('pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'] })
    copy.stdin.end(value)
    const [code] = await once(copy, 'close')
    if (code === 0) {
      clearLater(value)
      return 'The clipboard is cleared in 60 seconds, if it still holds it.'
    }
  }
  // The clipboard of the terminal itself, which cannot be read back to see whether it still holds the secret. What is
  // written for it has the value, in base64, so it goes to a terminal alone.
  if (!out.isTTY) throw new Error(NOT_A_TERMINAL)
  out.write(`\x1b]52;c;${Buffer.from(value).toString('base64')}\x07`)
  return 'It stays on the clipboard until you copy something else.'
}
