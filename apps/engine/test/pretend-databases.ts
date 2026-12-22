import { readFileSync, writeFileSync } from 'node:fs'
import { onTestFinished } from 'vitest'
import { type DatabaseServer, type DatabaseState, digestOfState, type FindServer } from '../src/database-servers.ts'
import { NotKept } from '../src/kept-files.ts'
import { probe } from '../src/local-servers.ts'

// A server of databases that only pretends, so that everything that can go wrong does.

export type Rows = Record<string, string[]>

/** A server of databases in memory: a database is its tables with their rows, a copy of one a file of JSON. */
export class Pretend {
  id = 'postgres 1'
  databases = new Map<string, Rows>()
  bytes = 5_000_000
  free: number | null = 100_000_000_000
  /** How often it was looked for, and what goes wrong. */
  found = 0
  down: string | null = null
  dumpFails: string | null = null
  loadFails: string | null = null
  dropFails = false
  /** Changes what comes out of a copy, like a restore that loses rows. */
  comesOut: (rows: Rows) => Rows = (rows) => rows
  /** Runs while a copy is made, like something that writes meanwhile. */
  meanwhile: () => void | Promise<void> = () => {}
  /** Runs when an Undo is about to put the copy in the place of the database. */
  beforeSwap: () => void = () => {}

  find: FindServer = async (at) => {
    this.found++
    if (this.down) throw new NotKept(this.down)
    return this.#server(at.name ?? 'postgres')
  }

  state(name: string): DatabaseState {
    const rows = this.databases.get(name)
    if (!rows) throw new NotKept('it is not there')
    const tables = Object.entries(rows).map(([table, held]) => [
      table,
      { rows: held.length, hash: held.toSorted().join() },
    ])
    return { tables: Object.fromEntries(tables), counters: {}, names: Object.keys(rows).sort().join() }
  }

  #server(name: string): DatabaseServer {
    const load = async (file: string, scratch: string) => {
      this.databases.set(scratch, {})
      if (this.loadFails) throw new NotKept(this.loadFails)
      this.databases.set(scratch, this.comesOut(JSON.parse(readFileSync(file, 'utf8'))))
      return this.state(scratch)
    }
    const drop = async (scratch: string) => {
      if (this.dropFails) throw new NotKept('its server does not answer')
      this.databases.delete(scratch)
    }
    const repair = async (scratch: string, old: string) => {
      const was = this.databases.get(old)
      if (was) {
        this.databases.set(name, was)
        this.databases.delete(old)
      }
      await drop(scratch)
    }
    return {
      ...{ engine: 'postgres', id: this.id, name, where: 'PostgreSQL 18 in the container shop-db-1' },
      size: async () => (this.databases.has(name) ? this.bytes : null),
      free: async () => this.free,
      dump: async (file, _room, known) => {
        const state = this.state(name)
        const text = JSON.stringify(this.databases.get(name))
        if (known(state)) return { state, about: '{}' }
        if (this.dumpFails) throw new NotKept(this.dumpFails)
        await this.meanwhile()
        writeFileSync(file, text)
        return { state, about: '{}' }
      },
      ...{ load, drop, repair },
      replace: async (file, scratch, old, _about, was) => {
        const state = await load(file, scratch)
        this.beforeSwap()
        const now = this.databases.get(name)
        if (now) this.databases.set(old, now)
        this.databases.set(name, this.databases.get(scratch) as Rows)
        this.databases.delete(scratch)
        if (was !== null && digestOfState(this.state(old)) !== was) {
          await repair(scratch, old)
          throw new NotKept('something wrote into it meanwhile. It is as it was')
        }
        await drop(old)
        return state
      },
    }
  }
}

/** For one test, a server of PostgreSQL listens on every port of this computer that is looked at. */
export function everyPortIsPostgres(): void {
  const { listener, answers, publishedImages } = probe
  probe.listener = () => ['postgres']
  probe.answers = () => true
  probe.publishedImages = () => null
  onTestFinished(() => void Object.assign(probe, { listener, answers, publishedImages }))
}
