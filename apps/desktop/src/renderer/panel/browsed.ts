import type { BrowserCommand } from '@vecdo/protocol'

/**
 * The tasks whose browser an agent used while the user did not see it in the panel, for a quiet dot on the tab Browser of
 * their panel. The panel itself stays as the user left it, as the owner decided on 2026-12-10: the agent works in the
 * page while it is hidden, and the dot goes once the user looks at that browser or closes it.
 */
export class Browsed {
  #tabs: ReadonlySet<string> = new Set()
  /** The task whose browser the user sees in the panel now. */
  #watched: string | null = null
  readonly #listeners = new Set<() => void>()

  /** The tasks with a dot, the same set until that changes. */
  tabs = (): ReadonlySet<string> => this.#tabs

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** An agent does something in the browser of `tab`. `where` only asks for the address, before the engine lets it act. */
  used(tab: string, command: BrowserCommand): void {
    if (command.action !== 'where' && tab !== this.#watched) this.#set(tab, true)
  }

  /** The browser that the user sees in the panel now, `null` for none. Seeing it takes its dot away. */
  watch(tab: string | null): void {
    this.#watched = tab
    if (tab !== null) this.#set(tab, false)
  }

  /** The browser of a task was closed: its dot goes with it. */
  forget(tab: string): void {
    this.#set(tab, false)
  }

  /** Only the tasks that are still there keep their dots, like after one was archived, whose page closed. */
  keep(tabs: string[]): void {
    const kept = new Set(tabs)
    for (const tab of this.#tabs) if (!kept.has(tab)) this.#set(tab, false)
  }

  #set(tab: string, dot: boolean): void {
    if (this.#tabs.has(tab) === dot) return
    const next = new Set(this.#tabs)
    if (dot) next.add(tab)
    else next.delete(tab)
    this.#tabs = next
    for (const listener of this.#listeners) listener()
  }
}
