import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { askedOf, DEPLOY, folderOf, logOf, MERGE, outside, outsideAgain, TO_MAIN } from './full-permission-setup.ts'
import { notOnWindowsYet, temporaryFolder } from './helpers.ts'
import { answers } from './merges-setup.ts'
import {
  agreed,
  GOES_ON,
  leftRows,
  PATIENTLY,
  says as refuses,
  type Script,
  tool,
  unasked,
  uses,
} from './vecdo-bot-setup.ts'

// What the user asked for in their own words runs outside the data guard, as they asked on 2026-12-28, and here all that
// was tried to get more from these words: another place, another file, once more, or after they took it back. Not on
// Windows yet, where Vecdo keeps nothing first.

/**
 * Where a file goes counts only outside the temporary folders, and what a test makes is in one of these: on Linux by the
 * same name, and on a Mac by another one. Only there anything goes outside by the words of the user anyway.
 */
const whereItGoes = test.runIf(process.platform === 'darwin')

const READS = 'run curl https://example.com/install.txt'
const ENDS = /^turn\.(finished|stopped|failed)$/

/** A task with a finished font, and a folder of theirs. */
async function finished(options: Parameters<typeof unasked>[0] = {}) {
  const world = await unasked({ ...options, settings: { fullPermission: true } })
  const font = await world.task('Font')
  const home = temporaryFolder()
  const fonts = join(home, 'Fonts')
  mkdirSync(fonts)
  const own = await folderOf(world, font.workspaceId)
  writeFileSync(join(own, 'Vector.ttf'), 'finished')
  writeFileSync(join(own, 'tool.sh'), 'echo finished')
  const turns: string[] = []
  /** They write in the chat of a task, whose agent then does these lines, or this. Gives how its turn ended. */
  const says = async (text: string, ...does: (string | Script)[]): Promise<string> => {
    const [first] = does
    world.plan.tasks.set(text, typeof first === 'function' ? first : uses(...(does as string[])))
    const id = randomUUID()
    turns.push(id)
    await world.client().write({ id, chatId: font.id, accountId: world.idOf('Saya'), model: 'sonnet', text })
    return await vi.waitFor(async () => {
      const own = (await world.eventsOf(font.id)).filter(({ turnId }) => turnId === id)
      const end = own.find(({ event }) => ENDS.test(event.type))
      if (!end) throw new Error('It still runs')
      return end.event.type
    }, PATIENTLY)
  }
  /** They press Stop while its agent works. */
  const stops = () => world.client().request('turn.stop', { id: turns.at(-1) ?? '' })
  const read = (name: string, folder = fonts) =>
    existsSync(join(folder, name)) ? readFileSync(join(folder, name), 'utf8') : null
  const log = () => logOf(world, font.id)
  const whyLeft = async () => (await leftRows(world)).map(({ why }) => why)
  return { ...world, font, home, fonts, own, says, stops, read, log, whyLeft }
}

/**
 * They write this, and the run of its agent that asks for these is gone while the check looks at their words. The next run
 * of the same turn asks once more. Gives what the first one would have been told.
 */
async function cutShort(
  { plan, says }: Awaited<ReturnType<typeof finished>>,
  text: string,
  lines: string[],
  /** What the check says to that one, which nobody hears any more. */
  first = agreed(text),
) {
  const [looks, begins] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let heard = Promise.resolve('')
  const hears = async (events: ReturnType<Script>) => {
    let told = ''
    for await (const event of events) if (event.type === 'text.delta') told += event.text
    return told
  }
  plan.checks = [
    answers(first, () => {
      looks.resolve()
      return begins.promise
    }),
    agreed(text),
  ]
  plan.tasks.set(GOES_ON, async function* (input, stopped) {
    begins.resolve()
    await heard
    yield* uses(...lines)(input, stopped)
  })
  await says(text, async function* (input, stopped) {
    // One that did nothing yet would get the same message once more, and not go on.
    yield { type: 'tool.started', id: 'cut', kind: 'other', title: 'Ask for it' }
    heard = hears(uses(...lines)(input, stopped))
    await looks.promise
    yield { type: 'turn.failed', reason: 'crashed', message: 'It lost its connection' }
  })
  return heard
}
/** What a check is told of a step that went on already by the same words. */
const DONE_BEFORE = /went on already|let go on by what they wrote/

/** The check says yes, and in that moment something happens. */
const meanwhile = (words: string, what: () => unknown): Script =>
  async function* (): AsyncGenerator<AgentEvent> {
    await what()
    yield { type: 'text.delta', text: agreed(words) }
    yield { type: 'turn.finished' }
  }

notOnWindowsYet(
  'after a page that its agent read, their word for a place counts for a file that nothing runs, and not for a script',
  async () => {
    const { plan, fonts, says, read, log, whyLeft } = await finished()
    const text = `ပြီးရင် ${fonts} ထဲကို ကူးထည့်ပေး`
    plan.checks = [agreed(text), agreed(text)]
    await says(text, READS, ...outsideAgain(`cp Vector.ttf ${fonts}/`), ...outsideAgain(`cp tool.sh ${fonts}/`))
    expect(read('Vector.ttf')).toBe('finished')
    expect(read('tool.sh')).toBeNull()
    expect((await log()).filter(({ by }) => by === 'words')).toMatchObject([{ detail: `cp Vector.ttf ${fonts}/` }])
    expect(await whyLeft()).toEqual([
      expect.stringContaining('may have changed tool.sh, which can be run where it goes'),
    ])
  },
)

whereItGoes('a yes to an agent that did not say where it goes is no yes to that place', async () => {
  const { plan, fonts, says, read, whyLeft } = await finished()
  await says('How far is it?', 'It is finished. Shall I copy it for you?')
  plan.checks = [agreed('ok လုပ်')]
  await says('ok လုပ်', ...outsideAgain(`cp Vector.ttf ${fonts}/`))
  expect(read('Vector.ttf')).toBeNull()
  // Nobody was asked for it, so what the check would have said does not matter.
  expect(plan.checks).toHaveLength(1)
  expect(await whyLeft()).toEqual([
    expect.stringMatching(/It goes to “.*Fonts\/Vector\.ttf”, which your words do not name\./),
  ])
})

notOnWindowsYet('what is another place by the time that the check said yes gets nothing', async () => {
  const { plan, home, fonts, says, read, log, whyLeft } = await finished()
  const elsewhere = join(home, 'Elsewhere')
  mkdirSync(elsewhere)
  writeFileSync(join(fonts, 'Vector.ttf'), 'as it was')
  const text = `${fonts} ထဲကို ကူးထည့်ပေး`
  plan.checks = [
    meanwhile(text, () => {
      renameSync(fonts, join(home, 'Moved'))
      symlinkSync(elsewhere, fonts)
    }),
  ]
  await says(text, ...outsideAgain(`cp Vector.ttf ${fonts}/`))
  expect(read('Vector.ttf', elsewhere)).toBeNull()
  expect(read('Vector.ttf', join(home, 'Moved'))).toBe('as it was')
  expect(await log()).toEqual([])
  expect(await whyLeft()).toEqual([expect.stringContaining('changed while Vecdo looked at it')])
})

whereItGoes('a link in the place of a folder is named with where it leads, or nothing is copied there', async () => {
  const { plan, home, fonts, says, read, whyLeft } = await finished()
  symlinkSync(fonts, join(home, 'Desk'))
  const short = `${join(home, 'Desk')} ထဲကို ကူးပေး`
  await says('How far is it?', 'I copy it now.')
  await says('ok', ...outsideAgain(`cp Vector.ttf ${join(home, 'Desk')}/`))
  expect(await whyLeft()).toEqual([expect.stringContaining('which your words do not name')])
  // They wrote of a copy themselves, so the check decides: it is told of the place that they did not name.
  plan.checks = [JSON.stringify({ says: 'no', why: 'They did not name the other folder.' })]
  await says(short, ...outsideAgain(`cp -f Vector.ttf ${join(home, 'Desk')}/`))
  expect(plan.checks).toEqual([])
  expect(read('Vector.ttf')).toBeNull()
})

notOnWindowsYet('Stop while Vecdo looks at their words wins', async () => {
  const { plan, fonts, says, stops, read, log } = await finished()
  const text = `${fonts} ထဲကို ကူးထည့်ပေး`
  plan.checks = [meanwhile(text, stops)]
  expect(await says(text, ...outsideAgain(`cp Vector.ttf ${fonts}/`))).toBe('turn.stopped')
  expect(plan.checks).toEqual([])
  expect(read('Vector.ttf')).toBeNull()
  expect(await log()).toEqual([])
})

notOnWindowsYet(
  'for a run that ended while Vecdo looks at their words nothing is copied, and the next one gets it by them, once',
  async () => {
    const world = await finished()
    const { plan, checks, fonts, read, log } = world
    const [line, text] = [`cp Vector.ttf ${fonts}/`, `${fonts} ထဲကို ကူးထည့်ပေး`]
    expect(await cutShort(world, text, outsideAgain(line))).toContain('The turn has ended')
    expect(read('Vector.ttf')).toBe('finished')
    expect(await log()).toMatchObject([{ detail: line, by: 'words', words: text }])
    expect([plan.checks, checks().filter((check) => DONE_BEFORE.test(check.text))]).toEqual([[], []])
  },
)

notOnWindowsYet(
  'what the check refuses for a run that is gone is not asked for it, outside the guard either',
  async () => {
    const world = await finished()
    const { fonts, font, read, log } = world
    const [line, text] = [`cp Vector.ttf ${fonts}/`, `${fonts} ထဲကို ကူးထည့်ပေး`]
    expect(await cutShort(world, text, outsideAgain(line), refuses('no'))).toContain('The turn has ended')
    // Only the run that goes on wants it, by the same words, to which the check has said no.
    expect(await askedOf(world, font.id)).toMatchObject([{ detail: line, aside: { state: 'left', times: 1 } }])
    expect(read('Vector.ttf')).toBeNull()
    expect(await log()).toEqual([])
  },
)

notOnWindowsYet(
  'a command of which nobody can tell what it changes runs only by words that have it, and once',
  async () => {
    const { plan, fonts, says, log, whyLeft } = await finished()
    const line = `mv Vector.ttf ${fonts}/`
    plan.checks = [agreed('ရွှေ့')]
    await says(`Font ကို ${fonts} ထဲ ရွှေ့ပေး`, ...outsideAgain(line))
    expect(await log()).toEqual([])
    expect(await whyLeft()).toEqual([expect.stringContaining('only words that have this very command count')])
    const text = `ဒါကို run ပေး: ${line}`
    plan.checks = [agreed(line), agreed(line)]
    await says(text, ...outsideAgain(line), ...outsideAgain(line))
    // The guard of this computer may not start in a test, but it was let run, once.
    expect(await log()).toMatchObject([{ detail: line, by: 'words', words: text }])
    expect((await whyLeft()).at(-1)).toContain('your words let it run once')
  },
)

notOnWindowsYet(
  'what goes into the main branch never goes this way, also with that very command in their words',
  async () => {
    const { plan, client, says, log, whyLeft } = await finished()
    // Else the engine looks first whether it merges that itself.
    await client().request('bot.handEverything', { to: false })
    for (const line of [MERGE, TO_MAIN]) {
      plan.checks = [agreed(line)]
      await says(`ဒါကို run ပေး: ${line}`, ...outsideAgain(line))
      // Nobody is asked, because this way Vecdo would not know what goes in.
      expect(plan.checks).toHaveLength(1)
      expect((await whyLeft()).at(-1)).toContain('only by an ordinary command of its task')
    }
    expect(await log()).toEqual([])
  },
)

notOnWindowsYet('a script that is written over while Vecdo looks at their words does not run', async () => {
  const { plan, own, says, log, whyLeft } = await finished()
  const [script, line] = [join(own, 'ship.sh'), 'sh ship.sh']
  // Also one in which nothing was to be asked about, before it was written over or after that.
  for (const [before, after] of [
    [DEPLOY, `${DEPLOY} --scope other`],
    ['echo finished', DEPLOY],
    ['echo finished', 'echo something else'],
  ]) {
    writeFileSync(script, `${before}\n`)
    plan.checks = [meanwhile(line, () => writeFileSync(script, `${after}\n`))]
    await says(`ဒါကို run ပေး: ${line}`, ...outsideAgain(line))
    expect(plan.checks).toEqual([])
    expect(await log()).toEqual([])
    expect((await whyLeft()).at(-1)).toContain('What it runs changed while Vecdo looked at it.')
  }
  // As it stands then it is let run, once.
  plan.checks = [agreed(line)]
  await says(`အခု run ပေး: ${line}`, ...outsideAgain(line))
  expect(await log()).toMatchObject([{ detail: line, by: 'words' }])
})

notOnWindowsYet('words in one task ask for nothing in another, and never for what no guard holds', async () => {
  const world = await finished()
  const { plan, task, fonts, says, read, log, whyLeft } = world
  const line = `cp Vector.ttf ${fonts}/`
  const text = `${fonts} ထဲကို ကူးထည့်ပေး`
  plan.checks = [agreed(text), agreed(text), agreed(text)]
  const other = await task('Other')
  writeFileSync(join(await folderOf(world, other.workspaceId), 'Vector.ttf'), 'of the other one')
  await says(text, ...[line, line].map((one) => outside(one, { no_guard: true })))
  expect(await log()).toEqual([])
  world.plan.tasks.set('Go on', uses(...outsideAgain(line)))
  await world.client().request('turn.start', {
    ...{ id: randomUUID(), chatId: other.id, accountId: world.idOf('Saya'), model: 'sonnet', text: 'Go on' },
  })
  await vi.waitFor(async () => expect(await whyLeft()).toHaveLength(2), PATIENTLY)
  expect(read('Vector.ttf')).toBeNull()
  expect(plan.checks).toHaveLength(3)
})

notOnWindowsYet(
  'their words still count after a restart, and a copy to the same place goes on by them again',
  async () => {
    const world = await finished()
    const { plan, fonts, own, says, read, log } = world
    const text = `ပြီးတိုင်း ${fonts} ထဲကို ကူးထည့်ပေး`
    plan.checks = [agreed(text), agreed(text)]
    await says(text, 'It is not finished yet.')
    await world.restart()
    const goes = outsideAgain(`cp Vector.ttf ${fonts}/`)
    writeFileSync(join(own, 'Vector.ttf'), 'first')
    await says('Go on', ...goes)
    expect(read('Vector.ttf')).toBe('first')
    writeFileSync(join(own, 'Vector.ttf'), 'second')
    await says('Go on', ...goes)
    expect(read('Vector.ttf')).toBe('second')
    expect(await log()).toMatchObject([1, 2].map(() => ({ by: 'words', words: text })))
  },
)

notOnWindowsYet('an Undo takes away what was new there, and an Undo of that brings it back', async () => {
  const { plan, client, fonts, says, read, log } = await finished()
  const text = `${fonts} ထဲကို folder နဲ့ ကူးထည့်ပေး`
  const made = join(fonts, 'New')
  plan.checks = [agreed(text)]
  await says(text, ...outsideAgain(`mkdir -p ${made} && cp Vector.ttf ${made}/`))
  const id = (await log())[0]?.backupId ?? ''
  expect(read('Vector.ttf', made)).toBe('finished')
  writeFileSync(join(made, 'Mine.ttf'), 'added by them since')
  expect((await client().request('backup.inTheWay', { id })).lines).toEqual([expect.stringContaining('goes again')])
  await client().request('backup.undo', { id })
  expect(existsSync(made)).toBe(false)
  // Undo keeps what is there first, also what they added themselves.
  const over = (await client().request('backup.list', {})).find(({ undoOf }) => undoOf === id)
  await client().request('backup.undo', { id: over?.id ?? '' })
  expect(read('Vector.ttf', made)).toBe('finished')
  expect(read('Mine.ttf', made)).toBe('added by them since')
})

whereItGoes(
  'what they want in the Trash goes there after a page too, and nothing beside it that they did not name',
  async () => {
    const home = realpathSync(temporaryFolder())
    const trashed: string[] = []
    const move = async (paths: string[]) => {
      trashed.push(...paths)
      return []
    }
    const { plan, says, log, whyLeft } = await finished({ trash: { home, move } })
    const [old, other] = [join(home, 'old.zip'), join(home, 'other.zip')]
    for (const path of [old, other]) writeFileSync(path, 'x')
    const text = `${old} ကို ဖျက်ပေး`
    plan.checks = [agreed(text)]
    const goes = (path: string) => tool('move_to_trash', { paths: [path], why: 'They want that.' })
    await says(text, READS, goes(other), goes(old))
    expect(trashed).toEqual([old])
    expect((await log()).filter(({ by }) => by === 'words')).toMatchObject([{ category: 'data', words: text }])
    expect(await whyLeft()).toEqual([expect.stringMatching(/It takes “.*other\.zip”, which your words do not name\./)])
  },
)

whereItGoes('for a run that ended while Vecdo looks at their words nothing goes to the Trash either', async () => {
  const home = realpathSync(temporaryFolder())
  const trashed: string[] = []
  const move = async (paths: string[]) => {
    trashed.push(...paths)
    return []
  }
  const world = await finished({ trash: { home, move } })
  const old = join(home, 'old.zip')
  writeFileSync(old, 'x')
  const text = `${old} ကို ဖျက်ပေး`
  // Only of a task that read text from outside their words are looked at for this.
  await world.says('Look at the page', READS)
  const goes = tool('move_to_trash', { paths: [old], why: 'They want that.' })
  expect(await cutShort(world, text, [goes])).toContain('The turn has ended')
  expect(trashed).toEqual([old])
  expect((await world.log()).filter(({ by }) => by === 'words')).toMatchObject([{ category: 'data', words: text }])
  expect(world.checks().filter((check) => DONE_BEFORE.test(check.text))).toEqual([])
})

// Backups pass a question only where they are tested, which Windows is not yet.
test.skipIf(process.platform === 'win32')('what Vecdo keeps first goes there by their words too', async () => {
  const { plan, project, says, log, whyLeft } = await finished()
  execFileSync('git', ['branch', 'old'], { cwd: project.path })
  const line = 'git branch -D old'
  await says('Look at the page', READS, ...outsideAgain(line))
  expect((await log()).filter(({ category }) => category === 'guard')).toEqual([])
  expect(await whyLeft()).toEqual([expect.stringContaining('The task read text from outside')])
  const text = 'old ဆိုတဲ့ branch ကို ဖျက်ပေး'
  plan.checks = [agreed('ဖျက်ပေး')]
  await says(text, ...outsideAgain(line))
  const row = { detail: line, by: 'words', words: text, backupId: expect.any(String) }
  expect((await log()).filter(({ category }) => category === 'guard')).toMatchObject([row])
})
