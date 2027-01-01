// Which passages of an answer link to pull requests, read from the parts of its Markdown and never from its words, so that
// the names of the tasks that made these can stand above them (TaskNames.tsx). No React here, so that tests can check it.

/** A part of Markdown, as far as this looks at it. */
interface Part {
  type: string
  url?: string
  children?: Part[]
  data?: Record<string, unknown>
}

const linksIn = (part: Part): string[] =>
  part.type === 'link' && part.url ? [part.url] : (part.children ?? []).flatMap(linksIn)

/** Several in one text, for an attribute: neither an address nor the id of a task has a space in it. */
export const addressesOf = (kept: string): string[] => (kept ? kept.split(' ') : [])

/** The addresses of pull requests in a passage. A list or a table is none: its lines are short and say what they are about. */
const pullsIn = (part: Part | undefined): string[] =>
  part?.type === 'paragraph' ? linksIn(part).filter((url) => url.includes('/pull/')) : []

const placeOf = (pulls: string[], more: Record<string, string>): Part => ({
  type: 'names',
  data: { hName: 'div', hProperties: { dataPulls: pulls.join(' '), ...more }, hChildren: [] },
})

/**
 * Puts a place for names above an answer, and one above each further paragraph that links to a pull request: with its
 * addresses, and with those of the passage before it, because a name stands only where another task begins.
 */
export function remarkPassages() {
  return (answer: Part) => {
    const [first, ...others] = answer.children ?? []
    if (!first) return
    let before = pullsIn(first)
    const top = placeOf(before, { dataTop: 'true' })
    const rest = others.flatMap((part) => {
      const pulls = pullsIn(part)
      if (pulls.length === 0) return [part]
      const place = placeOf(pulls, { dataBefore: before.join(' ') })
      before = pulls
      return [place, part]
    })
    answer.children = [top, first, ...rest]
  }
}
