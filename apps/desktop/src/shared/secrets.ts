// The secrets of a task in the app, as the owner decided on 2026-12-10: shown for a moment, copied for a minute.

/** How long a copied secret stays on the clipboard, if nothing else was copied meanwhile. */
export const SECRET_ON_CLIPBOARD_MS = 60_000

/** How long a revealed secret shows its value, before it is hidden again by itself. */
export const SECRET_SHOWN_MS = 10_000

/** At most so many letters of a shown value go into one line, like the heading of a menu, with the seconds left. */
export const SHOWN_START = 24

/**
 * The start of a shown value for one line, like the heading of the menu of a 🔑: its first line, and of a long one its
 * first letters, with … where more comes. A key of many lines does not fit a line, and its start says which one it is;
 * Copy still gives all of it.
 */
export function startOf(value: string, most = SHOWN_START): string {
  const whole = value.trim()
  const line = whole.split(/[\r\n]/, 1)[0] ?? ''
  // By whole letters, never half of one of two parts, like an emoji.
  const letters = Array.from(line)
  const start = letters.length > most ? letters.slice(0, most).join('') : line
  return start.length < whole.length ? `${start}…` : start
}

/** The clipboard as the app uses it for a secret, like the one of Electron, which answers a moment later. */
export interface Clipboard {
  readText(): string | Promise<string>
  writeText(text: string): void | Promise<void>
  clear(): void | Promise<void>
}

/** Windows gives the lines of a text back with its own line ends. */
const lines = (text: string) => text.replace(/\r\n/g, '\n')

/**
 * Secrets of tasks on the clipboard, as the owner decided on 2026-12-10 (3a): one is cleared after `ms`, but only when
 * the clipboard still holds exactly that secret, so that what the user copied since stays. The same secret copied again
 * stays as long from then. When the app ends before, it clears now what it would clear later: a secret never stays
 * because nothing is left to clear it. The values are in this process for that time alone.
 */
export function secretsOnClipboard(clipboard: Clipboard, ms = SECRET_ON_CLIPBOARD_MS) {
  const waiting = new Map<string, ReturnType<typeof setTimeout>>()
  const clear = async (value: string): Promise<void> => {
    waiting.delete(value)
    try {
      if (lines(await clipboard.readText()) === lines(value)) await clipboard.clear()
    } catch {
      // A clipboard that cannot be read now, like one that another app holds: what it has is not known to be the secret.
    }
  }
  return {
    async copy(value: string): Promise<void> {
      if (value === '') return
      await clipboard.writeText(value)
      clearTimeout(waiting.get(value))
      waiting.set(
        value,
        setTimeout(() => void clear(value), ms),
      )
    },
    /** When the app ends: nothing waits any more. */
    async end(): Promise<void> {
      const values = [...waiting.keys()]
      for (const timer of waiting.values()) clearTimeout(timer)
      await Promise.all(values.map(clear))
    },
  }
}
