// Closing many tabs at once, from the menu of a tab or the list of all tabs, like in a browser, as the owner chose on
// 2026-12-10, without React, so that tests can check it. The tabs above the chat and those of the panel both use it.

/** What the menu of a tab, or the list of all tabs, closes. */
export type CloseWhat = 'close' | 'others' | 'right' | 'left' | 'seen' | 'all'

/** What a tab above the chat has that the user has not seen, like `TabMark` without its colour. */
export type NewsKind = 'working' | 'answer' | 'question'

/**
 * The tabs that `what` closes, in their order. `at` is the tab whose menu it is, `null` from the list of all tabs.
 * "Close tabs you've seen" closes those without news, and never the tab shown, which the user is looking at.
 */
export function tabsToClose(
  keys: readonly string[],
  what: CloseWhat,
  at: string | null,
  shown: string | null,
  seen: (key: string) => boolean = () => false,
): string[] {
  const place = at === null ? -1 : keys.indexOf(at)
  if (what === 'seen') return keys.filter((key) => key !== shown && seen(key))
  if (what === 'all') return [...keys]
  if (place === -1) return []
  if (what === 'close') return [keys[place] as string]
  if (what === 'others') return keys.filter((_, index) => index !== place)
  return what === 'right' ? keys.slice(place + 1) : keys.slice(0, place)
}

/** How many tabs each row of the menu of `at` closes, for the numbers after them. A row that closes none is dimmed. */
export function closeCounts(
  keys: readonly string[],
  at: string | null,
  shown: string | null,
  seen: (key: string) => boolean = () => false,
): Record<Exclude<CloseWhat, 'close'>, number> {
  const count = (what: CloseWhat) => tabsToClose(keys, what, at, shown, seen).length
  return { others: count('others'), right: count('right'), left: count('left'), seen: count('seen'), all: count('all') }
}

/**
 * The tab shown after `gone` have closed: the one shown when it stays, else the tab whose menu it was, like a browser
 * does after "Close others", else the nearest after the one shown, else before it. `null` when none stays.
 */
export function shownAfter(
  keys: readonly string[],
  gone: ReadonlySet<string>,
  shown: string | null,
  at: string | null = null,
): string | null {
  const stays = (key: string | null): key is string => key !== null && keys.includes(key) && !gone.has(key)
  if (stays(shown)) return shown
  if (stays(at)) return at
  const from = shown === null ? -1 : keys.indexOf(shown)
  const after = keys.slice(from + 1).find((key) => !gone.has(key))
  if (after !== undefined) return after
  return (
    keys
      .slice(0, Math.max(0, from))
      .reverse()
      .find((key) => !gone.has(key)) ?? null
  )
}

/** The one question before tabs close, with its two answers besides Cancel. */
export interface CloseQuestion {
  title: string
  words: string
  /** The tabs it is about, which "Keep … open" keeps while the others close. */
  keep: string[]
  /** "Keep those 4 open", or `null` when the tabs it is about are all that would close. */
  keepLabel: string | null
  /** Closes them all, the answer of Enter. */
  closeLabel: string
}

const NEWS: Record<NewsKind, [one: string, many: string]> = {
  answer: ["has an answer you haven't read", "have answers you haven't read"],
  question: ['asks you something', 'ask you something'],
  working: ['is still working', 'are still working'],
}

const listed = (parts: string[]) =>
  parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`

/**
 * Asks once before tabs above the chat close together, when some of them have news: an answer the user has not read, a
 * question, or an agent that still works. Their tasks go on either way, since closing only hides a tab; the question
 * keeps the user from losing sight of them. `null` when none has news, and they close at once.
 */
export function chatCloseQuestion(closing: readonly { key: string; news: NewsKind | null }[]): CloseQuestion | null {
  const keep = closing.filter(({ news }) => news !== null)
  if (keep.length === 0) return null
  const one = closing.length === 1
  if (one) {
    const [only] = keep
    const said = NEWS[only?.news ?? 'working'][0]
    return {
      title: 'Close this tab?',
      words: `It ${said}. It keeps its work: closing only hides the tab, and the sidebar still has it.`,
      keep: keep.map(({ key }) => key),
      keepLabel: null,
      closeLabel: 'Close it',
    }
  }
  const parts = (['answer', 'question', 'working'] as const).flatMap((kind) => {
    const count = keep.filter(({ news }) => news === kind).length
    return count === 0 ? [] : [`${count} ${NEWS[kind][count === 1 ? 0 : 1]}`]
  })
  return {
    title: `Close ${closing.length} tabs?`,
    words: `${listed(parts)}. They keep their work: closing only hides the tabs, and the sidebar still has them.`,
    keep: keep.map(({ key }) => key),
    keepLabel:
      keep.length < closing.length ? `Keep ${keep.length === 1 ? 'that one' : `those ${keep.length}`} open` : null,
    closeLabel: `Close all ${closing.length}`,
  }
}

/**
 * Asks once before tabs of the panel close together with the Terminal while something runs in it, like `pnpm dev`:
 * closing the Terminal ends its shell and what runs in it. `command` is what runs, `null` while the shell waits, and
 * then nothing is asked. `pages`: pages of the chat close too, which open again from the chat.
 */
export function panelCloseQuestion(
  closing: readonly string[],
  terminal: string,
  command: string | null,
  pages: boolean,
): CloseQuestion | null {
  if (command === null || !closing.includes(terminal)) return null
  const one = closing.length === 1
  return {
    title: one ? 'Close the Terminal?' : `Close ${closing.length} tabs?`,
    words: `${command} still runs in the Terminal, and closing the Terminal stops it.${pages ? ' Pages open again from the chat.' : ''}`,
    keep: [terminal],
    keepLabel: one ? null : 'Keep the Terminal open',
    closeLabel: one ? 'Close it' : `Close all ${closing.length}`,
  }
}
