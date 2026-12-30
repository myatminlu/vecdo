import type { EngineClient } from '@vecdo/client'
import { useSyncExternalStore } from 'react'

const NOTHING: readonly never[] = []

/**
 * What this window has begun with an engine and still waits for, the same on every screen, because it outlives the one
 * where it began. The list is made anew with each change, so that React sees it.
 */
export class WindowList<T> {
  readonly #lists = new WeakMap<EngineClient, readonly T[]>()
  readonly #listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  of(client: EngineClient | null): readonly T[] {
    return (client && this.#lists.get(client)) ?? NOTHING
  }

  add(client: EngineClient, one: T): void {
    this.#set(client, [...this.of(client), one])
  }

  remove(client: EngineClient, gone: (one: T) => boolean): void {
    if (this.of(client).some(gone))
      this.#set(
        client,
        this.of(client).filter((one) => !gone(one)),
      )
  }

  change(client: EngineClient, which: (one: T) => boolean, change: (one: T) => T): void {
    if (this.of(client).some(which))
      this.#set(
        client,
        this.of(client).map((one) => (which(one) ? change(one) : one)),
      )
  }

  #set(client: EngineClient, list: readonly T[]): void {
    this.#lists.set(client, list)
    for (const listener of this.#listeners) listener()
  }
}

export const useWindowList = <T>(list: WindowList<T>, client: EngineClient | null): readonly T[] =>
  useSyncExternalStore(list.subscribe, () => list.of(client))
