import type { BrowserCommand } from '@vecdo/protocol'

interface Pages {
  extra: readonly string[]
  selected: string | null
}
const PRIMARY: Pages = { extra: [], selected: null }

/**
 * The tasks whose browser an agent used while the user did not see it in the panel, for a quiet dot on the tab Browser of
 * their panel. The panel itself stays as the user left it, as the owner decided on 2026-12-10: the agent works in the
 * page while it is hidden, and the dot goes once the user looks at that browser or closes it.
 */
export class Browsed {
  // The workspace id is always the agent's page. Only the panel addresses the other pages.
  readonly #pages = new Map<string, Pages>()

  pages(task: string): Pages {
    return this.#pages.get(task) ?? PRIMARY
  }

  add(task: string): string {
    const tab = `page-${crypto.randomUUID()}`
    this.#change(task, { extra: [...this.pages(task).extra, tab], selected: tab })
    return tab
  }

  select(task: string, tab: string): void {
    const { extra } = this.pages(task)
    if (tab === task || extra.includes(tab)) this.#change(task, { extra, selected: tab === task ? null : tab })
  }

  close(task: string, tab: string): void {
    const { extra, selected } = this.pages(task)
    const at = extra.indexOf(tab)
    if (at === -1) return
    this.#change(task, {
      extra: extra.filter((id) => id !== tab),
      selected: tab === selected ? (extra[at + 1] ?? extra[at - 1] ?? null) : selected,
    })
  }

  closeExtras(task: string): readonly string[] {
    const { extra } = this.pages(task)
    if (extra.length) this.#change(task, PRIMARY)
    return extra
  }

  #change(task: string, pages: Pages): void {
    if (pages.extra.length) this.#pages.set(task, pages)
    else this.#pages.delete(task)
    if (this.#watched === task && !pages.selected) this.#set(task, false)
    for (const listener of this.#listeners) listener()
  }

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
    if (command.action !== 'where' && (tab !== this.#watched || this.pages(tab).selected)) this.#set(tab, true)
  }

  /** The browser that the user sees in the panel now, `null` for none. Seeing it takes its dot away. */
  watch(tab: string | null): void {
    this.#watched = tab
    if (tab !== null && !this.pages(tab).selected) this.#set(tab, false)
  }

  /** The browser of a task was closed: its dot goes with it. */
  forget(tab: string): void {
    this.#set(tab, false)
  }

  /** Only the tasks that are still there keep their dots, like after one was archived, whose page closed. */
  keep(tabs: string[]): string[] {
    const kept = new Set(tabs)
    for (const tab of this.#tabs) if (!kept.has(tab)) this.#set(tab, false)
    for (const task of this.#pages.keys()) if (!kept.has(task)) this.closeExtras(task)
    return tabs.flatMap((task) => [task, ...this.pages(task).extra])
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
