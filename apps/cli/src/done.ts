import { doneWords, nameWithHiddenShown, type TurnEvent } from '@vecdo/protocol'

// What an agent did without asking, in one line at the end of its turn, for the terminal and the interactive screen.
// All of it with every command is in the log (log.ts).

/** What was done, in the words of the question that it would have been, like "Delete files". */
export const doneTitle = (title: string): string => nameWithHiddenShown(title.replace(/\?$/, ''))

/** What became of a command that nobody was asked about and that did not run. It did not fail. */
export const notRunWords = (instead: 'aside' | 'left' | 'way'): string =>
  instead === 'aside' ? 'set aside for you' : instead === 'left' ? 'left out' : 'not run'

/** What a turn did without asking, counted while it runs. */
export class DoneCount {
  readonly #titles = new Map<string, number>()

  clear(): void {
    this.#titles.clear()
  }

  add({ title }: Pick<Extract<TurnEvent, { type: 'passed' }>, 'title'>): void {
    const name = doneTitle(title)
    this.#titles.set(name, (this.#titles.get(name) ?? 0) + 1)
  }

  /** Like "Done without asking · 12: Run a script ×11, Delete files. See them: vecdo log". Empty when there is nothing. */
  line(task = ''): string {
    const counts = [...this.#titles].toSorted(([, a], [, b]) => b - a)
    if (counts.length === 0) return ''
    const all = counts.reduce((sum, [, count]) => sum + count, 0)
    const each = counts.map(([name, count]) => (count === 1 ? name : `${name} ×${count}`)).join(', ')
    return `${doneWords(all)}: ${each}. See them: vecdo log${task && ` ${task}`}`
  }
}
