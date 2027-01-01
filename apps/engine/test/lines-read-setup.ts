import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { folderOf } from './full-permission-setup.ts'
import { gate, PATIENTLY, setup, times, together, type World, wordsOf } from './vecdo-bot-setup.ts'

// What the tests share of how command lines are read before anybody is asked about them (lines-read.ts): the two who
// read are pretended, `plan.readers` says what they say, and no line is ever run.

export type Options = NonNullable<Parameters<typeof setup>[0]>

/** A program by a value, which the policy does not read. */
export const READ = 'S=sh; $S go.sh'

/** How the words begin that an agent gets which writes a line once more, before anybody was asked. */
export const TOLD = 'Nothing of this has run yet, and nobody was asked.'

/** A task of the user, in whose folder a script lies. `computer`: a chat of This computer. */
export async function withScript(
  world: World,
  name: string,
  { text = 'print 1\n', computer = false }: { text?: string; computer?: boolean } = {},
) {
  const { client, task } = world
  const place = computer ? { in: (await client().request('project.computer', { id: randomUUID() })).id } : {}
  const made = await task(name, null, place)
  const folder = await folderOf(world, made.workspaceId)
  /** Writes the script anew, or another file beside it. */
  const writes = (script: string, file = 'go.sh') => writeFileSync(join(folder, file), script)
  writes(text)
  return { ...made, folder, writes }
}

/** A chat of This computer with a script, and its agent, which does these lines in its first turn. */
export async function chat(options: Options, ...lines: string[]) {
  const world = await setup({ on: false, ...options })
  const disk = await withScript(world, 'Disk', { computer: true })
  const runs = (...more: string[]) => world.start(disk.id, together(...more.map((line) => `run ${line}`)))
  if (lines.length > 0) await runs(...lines)
  return { world, disk, runs }
}

/** What the user is asked now, once. */
export const asked = async ({ asked: waits }: World) => (await waits())[0]

/** What both say of the next line, but only after the user has done something meanwhile. */
export function both({ plan, lines }: World, says: string, meanwhile: () => Promise<unknown>) {
  const [reads, before] = [gate(), lines().length]
  plan.readers = () =>
    async function* () {
      await reads.opened
      yield { type: 'text.delta', text: says }
      yield { type: 'turn.finished' }
    }
  return async () => {
    await vi.waitFor(() => expect(lines().length).toBe(before + 2), PATIENTLY)
    await meanwhile()
    reads.open()
  }
}

/** How often its agent was told to write a line once more, and how often it let one run. */
export const toldOf = async (world: World, id: string) => {
  const said = await wordsOf(world, id)
  return { said, told: times(said, TOLD), ran: times(said, 'I would run it now') }
}
