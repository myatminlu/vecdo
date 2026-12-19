import { oneLineBreak } from './chips.ts'

/** Pasted plain text at or above this length (characters or lines) becomes a `.txt` attachment chip. */
export const LONG_PASTE_CHARS = 4_000
export const LONG_PASTE_LINES = 80

const TIMESTAMP = /^[ \t]*\[?(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}|\d{2}:\d{2}:\d{2}(?:[.,]\d{3})?)\]?/m
const STACK_FRAME = /^[ \t]+at[ \t]+\S+|Traceback \(most recent call last\):/m
const NAMED_ERROR = /\b(?:Type|Reference|Syntax|Range|Assertion|Request)?Error:/
const LOG_LEVEL = /\b(?:ERROR|WARN(?:ING)?|INFO|DEBUG|FATAL|TRACE)\b/g

/** Whether pasted plain text is long enough that sending it as a `.txt` file keeps the chat readable. */
export function shouldAttachPastedText(text: string): boolean {
  const normalized = oneLineBreak(text)
  return normalized.length >= LONG_PASTE_CHARS || normalized.split('\n').length >= LONG_PASTE_LINES
}

/** Whether text looks like terminal output, server logs, or a stack trace rather than prose. */
export function looksLikeLog(text: string): boolean {
  if (TIMESTAMP.test(text) || STACK_FRAME.test(text) || NAMED_ERROR.test(text)) return true
  return (text.match(LOG_LEVEL)?.length ?? 0) >= 2
}

/** Picks a non-colliding `.txt` filename for long pasted text or logs. */
export function pastedTextName(text: string, existingNames: readonly string[]): string {
  const base = looksLikeLog(text) ? 'pasted-log' : 'pasted-text'
  const used = new Set(existingNames.map((name) => name.toLowerCase()))
  const first = `${base}.txt`
  if (!used.has(first)) return first
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}.txt`
    if (!used.has(candidate)) return candidate
  }
}

/** Builds an in-memory UTF-8 `.txt` `File` with normalized line endings from pasted text. */
export function pastedTextFile(text: string, existingNames: readonly string[]): File {
  const normalized = oneLineBreak(text)
  return new File([normalized], pastedTextName(normalized, existingNames), { type: 'text/plain' })
}
