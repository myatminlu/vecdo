import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Change, Idea, Params } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { Attachments } from '../src/attachments.ts'
import { startEngine } from '../src/engine.ts'
import { Ideas } from '../src/ideas.ts'
import { Store } from '../src/store.ts'
import { connect, memorySecrets, temporaryFolder } from './helpers.ts'

// What the user keeps for later: words with their files and folders, which stay until they are deleted, also while more
// than one window changes them.

const file = (name: string, words: string) => ({
  ...{ id: randomUUID(), name, mediaType: 'text/plain', data: Buffer.from(words).toString('base64') },
})

async function setup() {
  const echo = echoAdapter({ delayMs: 0 })
  const data = join(temporaryFolder(), 'data')
  const engine = await startEngine(
    data,
    { echo, claude: echo, codex: echo, antigravity: echo },
    { guard: (command: string[]) => command, secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const changes: Change[] = []
  await client.watchEngine((change) => void changes.push(change))
  return { client, data, changes }
}

test('an idea keeps its words, files and folders in their places, and a change puts the files it has now', async () => {
  const { client, changes } = await setup()
  const folder = join(temporaryFolder(), 'designs')
  mkdirSync(folder)
  writeFileSync(join(folder, 'a.txt'), 'a')
  const [notes, log] = [file('notes.txt', 'one'), file('log.txt', 'two')]
  const id = randomUUID()
  const text = `See notes.txt and ${folder}`
  const saved = await client.request('idea.save', {
    ...{ id, text, attachments: [notes, log], folders: [folder], projectId: null },
    chips: [
      { at: 4, length: 9, attachment: notes.id },
      { at: 18, length: folder.length, folder },
      { at: 4, length: 900, attachment: log.id },
    ],
  })
  expect(saved.chips).toHaveLength(2) // the one outside of the words is left out
  expect(saved.attachments.map(({ name, size }) => [name, size])).toEqual([
    ['notes.txt', 3],
    ['log.txt', 3],
  ])
  expect(saved.folders[0]).toMatchObject({ files: 1 })
  expect(saved.usedAt).toBeNull()
  expect((await client.request('attachment.read', { id: log.id })).name).toBe('log.txt')

  // A folder that is gone meanwhile does not hold up a change, and a file that was taken out goes.
  rmSync(folder, { recursive: true })
  const changed = { id, text: 'See notes.txt', chips: [], attachments: [notes], folders: [folder], projectId: null }
  expect(await client.request('idea.save', changed)).toMatchObject({
    createdAt: saved.createdAt,
    text: 'See notes.txt',
  })
  await expect(client.request('attachment.read', { id: log.id })).rejects.toThrow('No attachment')
  expect(await client.request('idea.list', {})).toHaveLength(1)
  expect(changes.filter(({ kind }) => kind === 'idea')).toHaveLength(2)
  await expect(
    client.request('idea.save', { ...changed, id: randomUUID(), folders: [join(folder, 'nowhere')] }),
  ).rejects.toThrow()
})

test('an idea keeps a file by its place, also once it is gone from there', async () => {
  const { client } = await setup()
  const path = join(temporaryFolder(), 'huge.mov')
  writeFileSync(path, 'x'.repeat(5_000))
  const text = `Cut ${path}`
  const chips = [{ at: 4, length: path.length, folder: path }]
  const params = { id: randomUUID(), text, chips, attachments: [], folders: [path], projectId: null }
  const known = { path, name: 'huge.mov', file: true, bytes: 5_000 }
  expect(await client.request('idea.save', params)).toMatchObject({ chips, folders: [known] })
  rmSync(path)
  const changed = await client.request('idea.save', { ...params, text: `${text} now` })
  expect(changed).toMatchObject({ text: `${text} now`, chips, folders: [known] })
})

test('an idea that was used waits under Used, can wait again, and goes with its files when it is deleted', async () => {
  const { client, data, changes } = await setup()
  const picture = file('a.txt', 'x')
  const id = randomUUID()
  await client.request('idea.save', { id, text: 'a', chips: [], attachments: [picture], folders: [], projectId: null })
  const used = await client.request('idea.use', { id, used: true })
  expect(used.usedAt).not.toBeNull()
  expect(await client.request('idea.use', { id, used: true })).toEqual(used)
  expect((await client.request('idea.use', { id, used: false })).usedAt).toBeNull()
  const kept = join(data, 'attachments', picture.id)
  expect(existsSync(kept)).toBe(true)
  await client.request('idea.remove', { id })
  await client.request('idea.remove', { id })
  expect(existsSync(kept)).toBe(false)
  expect(await client.request('idea.list', {})).toEqual([])
  expect(changes.at(-1)).toEqual({ kind: 'removed', what: 'idea', id })
})

/** An idea with a file and a folder in its words, and a way to add to it as a window does. */
async function withPlan() {
  const { client, data, changes } = await setup()
  const folder = join(temporaryFolder(), 'designs')
  mkdirSync(folder)
  const notes = file('notes.txt', 'one')
  const ideaId = randomUUID()
  const saved = await client.request('idea.save', {
    ...{ id: ideaId, text: `See notes.txt and ${folder} now`, attachments: [notes], folders: [folder] },
    chips: [
      { at: 4, length: 9, attachment: notes.id },
      { at: 18, length: folder.length, folder },
    ],
    projectId: null,
  })
  const add = (text: string, more: Partial<Params<'idea.append'>> = {}) =>
    client.request('idea.append', {
      ...{ id: randomUUID(), ideaId, text, chips: [], attachments: [], folders: [] },
      ...more,
    })
  const now = async () => (await client.request('idea.list', {})).find(({ id }) => id === ideaId) as Idea
  const has = (id: string) => existsSync(join(data, 'attachments', id))
  return { client, changes, ideaId, folder, notes, saved, add, now, has }
}

/** The words that stand where the chips of an idea are. */
const inChips = ({ text, chips }: Idea) => chips.map(({ at, length }) => text.slice(at, at + length))

test('what is added goes to the end of an idea, with its files in their places, and all that it had stays', async () => {
  const { changes, folder, notes, saved, add, now, has } = await withPlan()
  const picture = file('see.png', 'two')
  changes.length = 0
  const added = await add(`Also see.png in ${folder}`, {
    chips: [
      { at: 5, length: 7, attachment: picture.id },
      { at: 16, length: folder.length, folder },
    ],
    ...{ attachments: [picture], folders: [folder] },
  })
  expect(added.text).toBe(`${saved.text}\n\nAlso see.png in ${folder}`)
  expect(inChips(added)).toEqual(['notes.txt', folder, 'see.png', folder])
  expect(added.chips.slice(0, 2)).toEqual(saved.chips)
  expect(added.attachments.map(({ id }) => id)).toEqual([notes.id, picture.id])
  expect(added.folders).toHaveLength(1)
  expect(added).toMatchObject({ createdAt: saved.createdAt, usedAt: null })
  expect(added.changedAt).toBeGreaterThan(saved.changedAt)
  expect([has(notes.id), has(picture.id)]).toEqual([true, true])
  expect(await now()).toEqual(added)
  // Every window hears of it once, and of nothing that only the engine needs.
  expect(changes.filter(({ kind }) => kind === 'idea')).toEqual([{ kind: 'idea', idea: added }])
})

test('the same request adds it once, and with other words by now these take the place of the first', async () => {
  const { client, ideaId, saved, add, now, has } = await withPlan()
  const [first, second] = [file('a.png', 'a'), file('b.png', 'b')]
  const id = randomUUID()
  const one = { id, chips: [{ at: 4, length: 5, attachment: first.id }], attachments: [first] }
  const added = await add('Use a.png', one)
  expect(await add('Use a.png', one)).toEqual(added)
  const other = { id, chips: [{ at: 4, length: 5, attachment: second.id }], attachments: [second] }
  const changed = await add('Use b.png', other)
  expect(changed.text).toBe(`${saved.text}\n\nUse b.png`)
  expect([has(first.id), has(second.id)]).toEqual([false, true])
  // Once it was taken out, its words are in the box of that window again, so there they come from once more, also when it
  // never heard that they are out.
  expect(await client.request('idea.undoAppend', { id, ideaId })).toEqual(saved)
  expect(await client.request('idea.undoAppend', { id, ideaId })).toEqual(saved)
  expect((await add('Use b.png', other)).text).toBe(`${saved.text}\n\nUse b.png`)
  expect(has(second.id)).toBe(true)
  await client.request('idea.undoAppend', { id, ideaId })
  expect(await now()).toEqual(saved)
  await expect(add('Use a.png', { ideaId: randomUUID() })).rejects.toMatchObject({ code: 'not_found' })
})

test('who made an idea and never heard that it is there sends it again, and nothing that others did is gone', async () => {
  const { client, changes } = await setup()
  const id = randomUUID()
  const none = { chips: [], attachments: [], folders: [] }
  const make = (text: string) => client.request('idea.save', { id, text, ...none, projectId: null, since: 0 })
  const texts = async () => (await client.request('idea.list', {})).map(({ text }) => text)
  const made = await make('A timeline')
  // The same once more is done already, and nobody hears of it. With other words by now these take the place of the
  // first, also when the answer is lost again and again.
  changes.length = 0
  expect(await make('A timeline')).toEqual(made)
  expect(changes).toEqual([])
  await make('A timeline of a day')
  await make('A timeline of a week')
  expect(await texts()).toEqual(['A timeline of a week'])

  // Another window added to it meanwhile, which stays behind the words of now.
  const added = await client.request('idea.append', { id: randomUUID(), ideaId: id, text: 'With colours', ...none })
  expect(await make('A timeline of a week')).toEqual(added)
  expect((await make('A timeline of a year')).text).toBe('A timeline of a year\n\nWith colours')
  // Anything else that happened to it they do not know, so they are told.
  await expect(make('A calendar')).rejects.toMatchObject({ code: 'conflict' })
  expect(await texts()).toEqual(['A timeline of a year\n\nWith colours'])
  // Once it was deleted it is a new one.
  await client.request('idea.remove', { id })
  expect((await make('A calendar')).text).toBe('A calendar')
})

test('a file or a folder that two ideas have stays for the other one', async () => {
  const { client, ideaId, folder, notes, saved, add, has } = await withPlan()
  // The words of a new one, whose answer was lost, went to the end of an older one after that.
  const picture = file('see.png', 'two')
  const same = { text: 'see.png', chips: [{ at: 0, length: 7, attachment: picture.id }], attachments: [picture] }
  const other = { id: randomUUID(), ...same, folders: [], projectId: null }
  await client.request('idea.save', other)
  const id = randomUUID()
  await add('see.png', { id, ...same })
  await client.request('idea.undoAppend', { id, ideaId })
  expect(has(picture.id)).toBe(true)
  await add('see.png', { id, ...same })
  await client.request('idea.remove', { id: other.id })
  expect([has(notes.id), has(picture.id)]).toEqual([true, true])
  // Of a folder that is not in its place any more an idea still knows what it was, also for another one that names it.
  renameSync(folder, `${folder} of last year`)
  const [, chip] = saved.chips
  const beside = { id: randomUUID(), text: saved.text, chips: chip ? [chip] : [], attachments: [], folders: [folder] }
  expect(await client.request('idea.save', { ...beside, projectId: null })).toMatchObject({
    ...{ chips: [chip], folders: saved.folders },
  })
  // The last one that has a file takes it along.
  await client.request('idea.remove', { id: ideaId })
  expect([has(notes.id), has(picture.id)]).toEqual([false, false])
})

test('Undo takes out what was added, with its files, and nothing else', async () => {
  const { client, ideaId, folder, saved, add, now, has } = await withPlan()
  const undo = (id: string) => client.request('idea.undoAppend', { id, ideaId })
  const more = join(temporaryFolder(), 'more')
  mkdirSync(more)
  const picture = file('a.png', 'a')
  const [first, second] = [randomUUID(), randomUUID()]
  await add(`Use a.png and ${more} in ${folder}`, {
    ...{ id: first, attachments: [picture], folders: [more, folder] },
    chips: [
      { at: 4, length: 5, attachment: picture.id },
      { at: 14, length: more.length, folder: more },
    ],
  })
  const both = await add('And this', { id: second })
  const without = await undo(first)
  expect(without.text).toBe(`${saved.text}\n\nAnd this`)
  expect(without).toMatchObject({ chips: saved.chips, attachments: saved.attachments, folders: saved.folders })
  expect(without.changedAt).toBeGreaterThan(both.changedAt)
  expect(has(picture.id)).toBe(false)
  expect(await undo(first)).toEqual(without)
  // What another window wrote in front of it moves it.
  const { chips: _, attachments: __, folders: ___, ...words } = { ...without, text: `First of all. ${without.text}` }
  await client.request('idea.save', {
    ...{ id: ideaId, text: words.text, projectId: null, since: without.changedAt },
    ...{ chips: [], attachments: [], folders: [] },
  })
  expect((await undo(second)).text).toBe(`First of all. ${saved.text}`)
  await expect(undo(randomUUID())).rejects.toMatchObject({ code: 'not_found' })
  expect((await now()).text).toBe(`First of all. ${saved.text}`)
})

test('what somebody wrote in, or right behind what was added, is never taken out with it', async () => {
  const { client, ideaId, add, now } = await withPlan()
  const id = randomUUID()
  const added = await add('Paint it blue', { id })
  const write = (text: string, since: number) =>
    client.request('idea.save', {
      ...{ id: ideaId, text, chips: [], attachments: [], folders: [], projectId: null, since },
    })
  const undo = () => client.request('idea.undoAppend', { id, ideaId })
  const behind = await write(`${added.text}, and red`, added.changedAt)
  await expect(undo()).rejects.toMatchObject({ code: 'conflict' })
  const inIt = await write(added.text.replace('blue', 'dark blue'), behind.changedAt)
  await expect(undo()).rejects.toMatchObject({ code: 'conflict' })
  // Also when it is no longer or shorter than before.
  const alike = await write(added.text.replace('blue', 'grey'), inIt.changedAt)
  await expect(undo()).rejects.toMatchObject({ code: 'conflict' })
  expect(await now()).toEqual(alike)
  // As a paragraph of its own behind it, it is something else.
  await write(`${added.text}\n\nAnd red`, alike.changedAt)
  expect((await undo()).text).toMatch(/now\n\nAnd red$/)
})

test('who writes over an idea keeps what was added to it meanwhile, and nothing else is written over', async () => {
  const { client, ideaId, notes, saved, add, now, has } = await withPlan()
  const write = (text: string, since: number, more: Partial<Params<'idea.save'>> = {}) =>
    client.request('idea.save', {
      ...{ id: ideaId, text, chips: [], attachments: [], folders: [], projectId: null, since, ...more },
    })
  const picture = file('a.png', 'a')
  await add('One')
  const added = await add('Use a.png', {
    ...{ chips: [{ at: 4, length: 5, attachment: picture.id }], attachments: [picture] },
  })
  // This window read it before both were added, and took the file and the folder out of its words.
  const whole = await write('Only this', saved.changedAt)
  expect(whole.text).toBe('Only this\n\nOne\n\nUse a.png')
  expect(inChips(whole)).toEqual(['a.png'])
  expect(whole.attachments.map(({ id }) => id)).toEqual([picture.id])
  expect([has(notes.id), has(picture.id)]).toEqual([false, true])
  // What another one takes out stays out, also what was added before it read the idea.
  const third = await add('Three')
  const fourth = await add('Four')
  const shorter = await write('Only this\n\nThree', third.changedAt)
  expect(shorter).toMatchObject({ text: 'Only this\n\nThree\n\nFour', attachments: [] })
  // It asks for the same once more, because the answer was lost: that is done already, or it is told.
  const last = await write('Only this', shorter.changedAt)
  expect(await write('Only this', shorter.changedAt)).toEqual(last)
  await expect(write('Only this\n\nThree', third.changedAt)).rejects.toMatchObject({ code: 'conflict' })

  // Others read it before that, so they would take away what it says now.
  await expect(write('Something else', fourth.changedAt)).rejects.toMatchObject({ code: 'conflict' })
  await expect(write('Something else', added.changedAt)).rejects.toMatchObject({ code: 'conflict' })
  await expect(write('Something else', saved.changedAt)).rejects.toMatchObject({ code: 'conflict' })
  const lost = file('lost.png', 'l')
  await expect(write('Else', saved.changedAt, { attachments: [lost] })).rejects.toMatchObject({ code: 'conflict' })
  expect(has(lost.id)).toBe(false)
  expect(await now()).toEqual(last)
  // Taking back what one added while another writes is no reason to refuse that one.
  const id = randomUUID()
  await add('Two', { id })
  await client.request('idea.undoAppend', { id, ideaId })
  expect((await write('And now this', last.changedAt)).text).toBe('And now this')
})

test('an idea that was used waits again once something new is in it, and Undo gives that back too', async () => {
  const { client, ideaId, add, now } = await withPlan()
  const used = await client.request('idea.use', { id: ideaId, used: true })
  const id = randomUUID()
  expect((await add('One more', { id })).usedAt).toBeNull()
  expect(await client.request('idea.undoAppend', { id, ideaId })).toEqual(used)
  expect(await now()).toEqual(used)
})

test('an idea never gets more than one message can bring, and says what is too much', async () => {
  const { ideaId, client, add, now } = await withPlan()
  const refused = (words: string) => ({ code: 'invalid', message: expect.stringContaining(words) })
  await add('x'.repeat(60_000))
  await expect(add('x'.repeat(50_000))).rejects.toMatchObject(refused('100,000 letters'))
  const files = (many: number) => Array.from({ length: many }, (_, n) => file(`${n}.txt`, 'x'))
  const before = await now()
  await expect(add('Files', { attachments: files(20) })).rejects.toMatchObject(refused('20 files'))
  const big = Array.from({ length: 3 }, (_, n) => file(`${n}.bin`, 'x'.repeat(8 * 1024 * 1024)))
  await add('Big', { attachments: big.slice(0, 2) })
  await expect(
    add('More', { attachments: [...big.slice(2), file('b.bin', 'x'.repeat(2 ** 20))] }),
  ).rejects.toMatchObject(refused('25 MB'))
  expect((await now()).text).toBe(`${before.text}\n\nBig`)
  // One folder may stand in its words again and again, but not more often than who changes it can send.
  const folder = before.folders[0]?.path as string
  const chips = Array.from({ length: 119 }, (_, n) => ({
    ...{ at: n * (folder.length + 1), length: folder.length, folder },
  }))
  await expect(add(`${folder}\n`.repeat(119), { chips, folders: [folder] })).rejects.toMatchObject(
    refused('120 places'),
  )
  // Nor does it get that by a change of somebody who read it before.
  const written = { id: ideaId, text: 'x'.repeat(50_000), chips: [], attachments: [], folders: [], projectId: null }
  await expect(client.request('idea.save', { ...written, since: before.createdAt })).rejects.toMatchObject({
    code: 'conflict',
  })
})

/** The same numbers for the same seed. */
function dice(seed: number): (sides: number) => number {
  let state = seed
  return (sides) => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31
    return Math.floor((state / 2 ** 31) * sides)
  }
}

test.each([1, 2, 3, 4, 5, 6, 7, 8])('many windows at once lose none of their words or files (%i)', (seed) => {
  const root = temporaryFolder()
  const store = new Store(join(root, 'vecdo.db'))
  onTestFinished(() => store.close())
  const roll = dice(seed)
  // A clock that stands still for a while, as when much happens at once.
  let clock = 1_000
  const ideas = new Ideas({
    ...{ store, attachments: new Attachments(join(root, 'files')), now: () => clock },
    look: () => (path) => ({ path, name: path.slice(1), files: 1, bytes: 1, more: false, entries: [] }),
  })
  const id = randomUUID()
  let count = 0
  const uploads: ReturnType<typeof file>[] = []
  /** What a window sends for these words, with a chip in each place where a file or a folder stands in them. */
  const sent = (text: string) => {
    const attachments = uploads.filter(({ name }) => text.includes(name))
    const chips = [...text.matchAll(/w\d+w\.png|\/dir\d/g)].map((found) => ({
      ...{ at: found.index, length: found[0].length },
      ...(found[0].startsWith('/')
        ? { folder: found[0] }
        : { attachment: attachments.find(({ name }) => name === found[0])?.id }),
    }))
    return { text, chips, attachments, folders: [...new Set(text.match(/\/dir\d/g) ?? [])] }
  }
  /** A paragraph like no other, some with a file of their own, and some with a folder that others name too. */
  const paragraph = () => {
    const word = `w${++count}w`
    const what = roll(3)
    if (what === 1) uploads.push(file(`${word}.png`, word))
    return { word, text: what === 0 ? word : what === 1 ? `look at ${word}.png here` : `${word} in /dir${roll(3)} now` }
  }
  const first = paragraph()
  let now = ideas.save({ id, ...sent(first.text), projectId: null })
  /** What has to be in the idea: every word that somebody wrote and that nobody who had read it took out. */
  const live = new Set([first.word])
  const wordsIn = (text: string) => new Set(text.match(/w\d+w/g) ?? [])
  const windows = Array.from({ length: 4 }, () => now)
  const additions: { id: string; word: string }[] = []
  const done = { added: 0, undone: 0, stayed: 0, written: 0, refused: 0 }

  const add = () => {
    const { word, text } = paragraph()
    const request = { id: randomUUID(), ideaId: id, ...sent(text) }
    now = ideas.append(request)
    live.add(word)
    additions.push({ id: request.id, word })
    done.added++
    return () => ideas.append(request)
  }
  const undo = () => {
    // Of older ones the engine does not know any more where they stand.
    const some = additions.slice(-40)
    const one = some[roll(some.length)]
    if (!one) return null
    now = ideas.undoAppend({ id: one.id, ideaId: id })
    live.delete(one.word)
    done.undone++
    return () => ideas.undoAppend({ id: one.id, ideaId: id })
  }
  /** It writes something new between the paragraphs that it read, or takes one of them out. */
  const write = (read: Idea) => {
    const parts = read.text.split('\n\n')
    const { word, text } = paragraph()
    const out = roll(16) < parts.length - 1 ? (parts.splice(roll(parts.length), 1)[0] ?? '') : ''
    if (!out) parts.splice(roll(parts.length + 1), 0, text)
    const request = { id, ...sent(parts.join('\n\n')), projectId: null, since: read.changedAt }
    now = ideas.save(request)
    if (!out) live.add(word)
    for (const each of wordsIn(out)) live.delete(each)
    // Had somebody taken back meanwhile what this one still writes, it would have been refused.
    for (const each of wordsIn(request.text)) expect(live.has(each)).toBe(true)
    done.written++
    return () => ideas.save(request)
  }

  for (let step = 0; step < 250; step++) {
    if (roll(3)) clock += roll(5)
    const which = roll(windows.length)
    const what = roll(10)
    let again: (() => Idea) | null = null
    try {
      again = what < 4 ? add() : what < 6 ? undo() : write(windows[which] as Idea)
    } catch (error) {
      // Too much for one idea, or somebody else wrote there.
      expect(error).toMatchObject({ code: what < 4 ? 'invalid' : 'conflict' })
      if (what < 6) done.stayed++
      else done.refused++
    }
    // The same once more, like after an answer that was lost, changes nothing.
    try {
      if (again && roll(3) === 0) expect(again()).toEqual(now)
    } catch (error) {
      expect(error).toMatchObject({ code: 'conflict' })
    }
    expect(store.findIdea(id)).toEqual(now)
    expect(wordsIn(now.text)).toEqual(live)
    // Each file and folder is there once, stands where the words name it, and the file is on the disk.
    const said = sent(now.text)
    expect(now.chips).toEqual(said.chips)
    expect(new Set(now.attachments.map(({ id }) => id))).toEqual(new Set(said.attachments.map(({ id }) => id)))
    // A folder may stay that two of them named, where a window wrote out the one that brought it.
    const folders = now.folders.map(({ path }) => path)
    expect(folders).toEqual(expect.arrayContaining(said.folders))
    expect(new Set(folders).size).toBe(folders.length)
    for (const each of now.attachments) expect(existsSync(join(root, 'files', each.id, each.name))).toBe(true)
    if (roll(3) === 0) windows[which] = now
  }
  expect(Math.min(...Object.values(done))).toBeGreaterThan(0)
})
