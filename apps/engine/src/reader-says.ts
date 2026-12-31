// What a reader makes of a command line in words of its own (line-reader.ts), as everybody else hears it: as what an AI
// says, which may be wrong, and in quotes that it cannot end itself, because a script that it read may have wanted it to
// speak as Vecdo. The next time it may put the same in other words, so whoever compares two questions about one line
// leaves these out.

/** How everybody hears what a reader made of a line: it may be wrong, and it is no word of Vecdo. */
export const BY_AI = 'An AI that read it says:'

/** And where both found nothing in it, but somebody decides it all the same. */
export const FOUND_NOTHING = 'An AI read all that it runs and found nothing in it that only you decide.'

/** Signs with which a text could end the quote in which it stands, and go on as if it were a word of Vecdo. */
const QUOTES = new Set('"“”„‟«»‹›「」『』〝〞＂[]')

/** What a reader said, as what it is: a script that it read may have wanted it to say so. */
export const inQuotes = (said: string): string =>
  `“${[...said].map((letter) => (QUOTES.has(letter) ? "'" : letter)).join('')}”`

/** What a question says of a line without what the readers made of it, who may put the same in other words next time. */
export function withoutSaid(text: string | null | undefined): string {
  let left = (text ?? '').split(FOUND_NOTHING).join(' ')
  for (let at = left.indexOf(BY_AI); at >= 0; at = left.indexOf(BY_AI)) {
    const end = left.indexOf('”', at)
    left = `${left.slice(0, at)} ${end < 0 ? '' : left.slice(end + 1)}`
  }
  return left
    .split(' ')
    .filter((word) => word !== '')
    .join(' ')
}
