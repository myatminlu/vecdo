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

/**
 * Puts a place for the names above each paragraph that links to a pull request, with its addresses, and with those of the
 * passage before it, because a name stands only where another task begins. Not in a list or a table: its lines are short
 * and say themselves what they are about.
 */
export function remarkPassages() {
  return (answer: Part) => {
    let before: string[] = []
    answer.children = (answer.children ?? []).flatMap((part) => {
      const links = part.type === 'paragraph' ? linksIn(part).filter((url) => url.includes('/pull/')) : []
      if (links.length === 0) return [part]
      const place: Part = {
        type: 'names',
        data: {
          hName: 'div',
          hProperties: { dataPulls: links.join(' '), dataBefore: before.join(' ') },
          hChildren: [],
        },
      }
      before = links
      return [place, part]
    })
  }
}
