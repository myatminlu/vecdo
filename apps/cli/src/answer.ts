import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { text } from 'node:stream/consumers'
import type { Decision } from '@vecdo/protocol'

/** Numbers stand for the options. Everything else is the answer of the user in their own words. */
export function parseAnswer({ options, multiple }: Pick<Decision, 'options' | 'multiple'>, typed: string): string {
  const words = typed.trim()
  const numbers = words.split(/[\s,]+/)
  const labels = numbers.flatMap((n) => (/^\d+$/.test(n) ? (options[Number(n) - 1]?.label ?? []) : []))
  const valid = labels.length === numbers.length && (multiple || labels.length === 1)
  return valid ? labels.join(', ') : words
}

/** Reads an answer from the terminal. Returns nothing when `signal` ends the question. */
export async function readAnswer(decision: Decision, signal: AbortSignal): Promise<string | null> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  terminal.on('SIGINT', () => process.emit('SIGINT'))
  try {
    for (;;) {
      const typed = await terminal.question('Number or your own words: ', { signal })
      if (typed.trim()) return parseAnswer(decision, typed)
    }
  } catch {
    return null
  } finally {
    terminal.close()
  }
}

/** Reads something that must not be seen on the screen or in the history of the shell. */
export async function readSecret(question: string): Promise<string> {
  if (!process.stdin.isTTY) return (await text(process.stdin)).trim()
  process.stdout.write(question)
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() })
  const terminal = createInterface({ input: process.stdin, output: nowhere, terminal: true })
  terminal.on('SIGINT', () => process.emit('SIGINT'))
  try {
    return (await terminal.question('')).trim()
  } finally {
    terminal.close()
    process.stdout.write('\n')
  }
}
