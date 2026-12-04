import { createInterface } from 'node:readline/promises'
import type { Decision } from '@vecdo/protocol'

/** Numbers stand for the options. Everything else is the answer of the user in their own words. */
export function parseAnswer({ options, multiple }: Pick<Decision, 'options' | 'multiple'>, typed: string): string {
  const text = typed.trim()
  const numbers = text.split(/[\s,]+/)
  const labels = numbers.flatMap((n) => (/^\d+$/.test(n) ? (options[Number(n) - 1]?.label ?? []) : []))
  const valid = labels.length === numbers.length && (multiple || labels.length === 1)
  return valid ? labels.join(', ') : text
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
