import { useSyncExternalStore } from 'react'

const NOTHING: readonly never[] = []

/**
 * What this window has begun with an engine and still waits for, the same on every screen, because it outlives the one
 * where it began. `of`: the client of that engine, or something that lives as long as the window, for what outlives a
 * connection too. The list is made anew with each change, so that React sees it.
 */
export class WindowList<T> {
  readonly #lists = new WeakMap<object, readonly T[]>()
  readonly #listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  of(owner: object | null): readonly T[] {
    return (owner && this.#lists.get(owner)) ?? NOTHING
  }

  add(owner: object, one: T): void {
    this.#set(owner, [...this.of(owner), one])
  }

  remove(owner: object, gone: (one: T) => boolean): void {
    if (this.of(owner).some(gone))
      this.#set(
        owner,
        this.of(owner).filter((one) => !gone(one)),
      )
  }

  change(owner: object, which: (one: T) => boolean, change: (one: T) => T): void {
    if (this.of(owner).some(which))
      this.#set(
        owner,
        this.of(owner).map((one) => (which(one) ? change(one) : one)),
      )
  }

  #set(owner: object, list: readonly T[]): void {
    this.#lists.set(owner, list)
    for (const listener of this.#listeners) listener()
  }
}

export const useWindowList = <T>(list: WindowList<T>, owner: object | null): readonly T[] =>
  useSyncExternalStore(list.subscribe, () => list.of(owner))
