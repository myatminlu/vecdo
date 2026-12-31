import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { folderOf } from './full-permission-setup.ts'
import { type setup, times, type World, wordsOf } from './vecdo-bot-setup.ts'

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

/** How often its agent was told to write a line once more, and how often it let one run. */
export const toldOf = async (world: World, id: string) => {
  const said = await wordsOf(world, id)
  return { said, told: times(said, TOLD), ran: times(said, 'I would run it now') }
}
