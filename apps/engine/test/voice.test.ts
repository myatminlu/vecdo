import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { VoiceEnd, VoiceEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { terminalSigner } from '../src/device-key.ts'
import { needOf } from '../src/levels.ts'
import { DICTATE_TIMES, Dictation, joined, loudness } from '../src/voice-dictate.ts'
import { dialer, type Ear, type Said, whyClosed } from '../src/voice-google.ts'
import { fakeGoogle } from './fakes/google-live.ts'
import { connect, temporaryRepository } from './helpers.ts'
import { giveKey, HERE, KEY, lineOf, open, setup, sound, until } from './voice-setup.ts'

test('what the user dictates becomes text, and the sound before Google listens is not lost', async () => {
  // Its last words come right after Google says that it is done, for which a busy computer may take a moment.
  const { fake, client } = await setup({ times: { dictate: { ...DICTATE_TIMES, moreMs: 30 } } })
  await giveKey(client)
  fake.answers = false
  const mic = await open(client)
  const [first, second, third] = [sound(0.1), sound(0.2), sound(0.3)]
  await mic.say(first)
  await mic.say(second)
  const line = await lineOf(fake)
  expect(mic.kinds()).not.toContain('ready')
  line.say({ setupComplete: {} })
  await mic.ready()
  await mic.say(third)
  await until(() => expect(line.got).toEqual(['start', first, second, third]))

  // The key goes in a header, and never in the address.
  expect(line.key).toBe(KEY)
  expect(line.address).toBe('/live')
  expect(line.setup).toMatchObject({
    model: 'models/gemini-transcribe-live-1',
    generationConfig: { responseModalities: ['TEXT'] },
    realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
    // Every word as it was said: what is dictated here is for an agent, and nothing that Google does to the text.
    inputAudioTranscription: { mode: 'VERBATIM', languageCodes: [] },
  })

  line.hears('login page')
  line.hears('login page က အမ် button')
  await until(() => expect(mic.last('hearing')?.text).toBe('login page က အမ် button'))
  await mic.done()
  await until(() => expect(line.got.at(-1)).toBe('end'))
  line.over()
  line.heard('Login page က button ကို ပြင်ပါ။')
  expect(await mic.ended()).toBe('done')
  expect(mic.last('words')?.text).toBe('Login page က button ကို ပြင်ပါ။')
  expect(mic.kinds().slice(-2)).toEqual(['words', 'ended'])
  await until(() => expect(line.closed?.code).toBe(1000))
})

test('word for word, each piece comes after the one before', async () => {
  const { fake, client } = await setup()
  await giveKey(client)
  const mic = await open(client)
  await mic.ready()
  const line = fake.line()
  line.hears('um fix')
  line.heard('Um, fix the login.')
  line.hears('and then')
  await until(() => expect(mic.last('hearing')?.text).toBe('Um, fix the login. and then'))
  await mic.done()
  await until(() => expect(line.got.at(-1)).toBe('end'))
  line.heard('And then, uh, test it.')
  expect(await mic.ended()).toBe('done')
  expect(mic.last('words')?.text).toBe('Um, fix the login. And then, uh, test it.')
})

test('tidied, the last words are all of the text, and never a change of one that was there', async () => {
  const { fake, client } = await setup()
  await client.request('settings.set', { voice: { tidy: true } })
  await giveKey(client)
  const mic = await open(client)
  await mic.ready()
  const line = fake.line()
  expect(line.setup.inputAudioTranscription.mode).toBe('SMART')
  expect(line.setup.inputAudioTranscription).not.toHaveProperty('sourceText')
  line.hears('um fix the login')
  line.heard('Fix the login.')
  line.hears('no the logout and test it')
  await mic.done()
  await until(() => expect(line.got.at(-1)).toBe('end'))
  line.heard('Fix the logout and test it.')
  expect(await mic.ended()).toBe('done')
  expect(mic.last('words')?.text).toBe('Fix the logout and test it.')
})

test('nothing that was heard is lost: not without the internet, nor with an empty or a lost end', async () => {
  const { fake, client } = await setup()
  await giveKey(client)

  const cut = await open(client)
  await cut.ready()
  fake.line().hears('fix the login page')
  await until(() => expect(cut.last('hearing')?.text).toBe('fix the login page'))
  fake.line().drop()
  expect(await cut.ended()).toBe('network')
  expect(cut.last('words')?.text).toBe('fix the login page')

  // "Delete everything", or a Google that heard nothing after all: the user sees what it was, and decides.
  const empty = await open(client)
  await empty.ready()
  fake.line().hears('fix the login page')
  await empty.done()
  await until(() => expect(fake.line().got.at(-1)).toBe('end'))
  fake.line().heard('')
  fake.line().over()
  expect(await empty.ended()).toBe('done')
  expect(empty.last('words')?.text).toBe('fix the login page')

  // It says that it is done, and its last words never come.
  const without = await open(client)
  await without.ready()
  fake.line().hears('and the tests')
  await without.done()
  await until(() => expect(fake.line().got.at(-1)).toBe('end'))
  fake.line().over()
  expect(await without.ended()).toBe('done')
  expect(without.last('words')?.text).toBe('and the tests')

  // A long text that came back with a few words of it, word for word and tidied.
  const all = 'fix the login page and run the tests '.repeat(20).trim()
  for (const tidy of [false, true]) {
    await client.request('settings.set', { voice: { tidy } })
    const long = await open(client)
    await long.ready()
    fake.line().heard('First this.')
    fake.line().hears(all)
    await until(() => expect(long.last('hearing')?.text).toBe(`First this. ${all}`))
    await long.done()
    fake.line().heard('Fix the login page.')
    expect(await long.ended()).toBe('done')
    expect(long.last('words')?.text).toBe(`First this. ${all}`)
  }
})

test('a user who is done before Google listens gets their words all the same', async () => {
  const { fake, client } = await setup()
  await giveKey(client)
  fake.answers = false
  const mic = await open(client)
  const said = sound(0.2)
  await mic.say(said)
  await mic.done()
  await mic.say(sound(0.3)) // after the end: not theirs any more
  const line = await lineOf(fake)
  line.say({ setupComplete: {} })
  await until(() => expect(line.got).toEqual(['start', said, 'end']))
  line.heard('Go on.')
  line.over()
  expect(await mic.ended()).toBe('done')
  expect(mic.last('words')?.text).toBe('Go on.')
  // It never said that it listens: the user had finished.
  expect(mic.kinds()).not.toContain('ready')
})

test('the microphone closes when nobody says anything, and stays open for a voice', () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const dictating = () => {
    const sent: string[] = []
    const events: VoiceEvent[] = []
    const line: { ear?: Ear; ended?: VoiceEnd } = {}
    const dictation = new Dictation({
      dial: (_, given) => {
        line.ear = given
        return {
          ...{ begin: () => sent.push('start'), end: () => sent.push('end'), close: () => sent.push('close') },
          ...{ sound: () => {}, text: () => {}, answer: () => {}, reached: () => {} },
        }
      },
      ...{ tidy: true, names: [], tell: (event) => events.push(event), over: (why) => (line.ended = why) },
    })
    const say = (said: Partial<Said>) =>
      line.ear?.said({ hearing: null, heard: null, words: null, sound: [], hush: false, over: false, ...said })
    line.ear?.open()
    return { sent, events, say, dictation, line }
  }
  /** As long as this, with 100 ms of this sound after the other. */
  const listen = (to: Dictation, seconds: number, data: string) => {
    for (let at = 0; at < seconds * 10; at++) {
      to.sound(data)
      vi.advanceTimersByTime(100)
    }
  }

  // Silence does not hold it, and what was heard before is kept.
  const silent = dictating()
  silent.say({ hearing: 'hello' })
  listen(silent.dictation, 29, sound(0.001))
  expect(silent.sent).toEqual(['start'])
  listen(silent.dictation, 2, sound(0.001))
  expect(silent.sent).toEqual(['start', 'end'])
  silent.say({ heard: 'Hello.', over: true })
  vi.advanceTimersByTime(10)
  expect(silent.line.ended).toBe('quiet')
  expect(silent.events.at(-1)).toEqual({ kind: 'words', text: 'Hello.' })

  // A voice does, also while Google writes nothing down yet.
  const speaking = dictating()
  listen(speaking.dictation, 90, sound(0.2))
  expect(speaking.sent).toEqual(['start'])
  // At the most it takes what Google takes at once.
  listen(speaking.dictation, 8 * 60 + 1, sound(0.2))
  expect(speaking.sent).toEqual(['start', 'end'])
  vi.advanceTimersByTime(DICTATE_TIMES.lastMs)
  expect(speaking.line.ended).toBe('long')
})

test('Google that does not answer in time is a problem of the network', async () => {
  const { fake, client } = await setup({ times: { openMs: 150 } })
  await giveKey(client)
  fake.answers = false
  expect(await (await open(client)).ended()).toBe('network')
})

test('Google that refuses or hangs up says why, in the words of Vecdo', async () => {
  const { fake, client } = await setup()
  await giveKey(client)
  for (const [status, why] of [
    [401, 'key'],
    [403, 'key'],
    [429, 'quota'],
    [503, 'network'],
  ] as const) {
    fake.refuses = status
    expect(await (await open(client)).ended()).toBe(why)
  }
  fake.refuses = null
  const mic = await open(client)
  await mic.ready()
  fake.line().close(1011, 'You exceeded your current quota, please check your plan and billing details.')
  expect(await mic.ended()).toBe('quota')
})

test('a line says when all that was sent has come to Google, also after it hung', async () => {
  const fake = await fakeGoogle()
  onTestFinished(() => fake.close())
  const said: string[] = []
  const line = dialer(
    KEY,
    fake.google,
    5_000,
  )({}, { open: () => said.push('open'), said: () => {}, closed: () => said.push('closed') })
  onTestFinished(() => line.close())
  // Before Google listens nothing is sent, so nothing arrives.
  line.reached(() => said.push('too early'))
  await until(() => expect(said).toEqual(['open']))
  line.sound(sound(0.1))
  line.reached(() => said.push(`${fake.line().sounds.length} there`))
  await until(() => expect(said).toEqual(['open', '1 there']))

  fake.line().hangs(true)
  line.sound(sound(0.2))
  line.reached(() => said.push(`${fake.line().sounds.length} there`))
  line.sound(sound(0.3))
  line.reached(() => said.push('and the last one'))
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(said).toHaveLength(2)
  fake.line().hangs(false)
  await until(() => expect(said.slice(2)).toEqual([expect.stringMatching(/^[23] there$/), 'and the last one']))
  expect(fake.line().sounds).toHaveLength(3)

  // Nothing comes of a line that is gone.
  fake.line().hangs(true)
  line.reached(() => said.push('never'))
  line.close()
  line.reached(() => said.push('never'))
  fake.line().hangs(false)
  await until(() => expect(fake.line().closed).not.toBeNull())
  expect(said).toHaveLength(4)
})

test('the reasons of Google are read by their words', () => {
  expect(whyClosed(1007, 'API key not valid. Please pass a valid API key.')).toBe('key')
  expect(whyClosed(1008, "Method doesn't allow unregistered callers (callers without established identity).")).toBe(
    'key',
  )
  expect(whyClosed(1007, 'User location is not supported for the API use.')).toBe('region')
  expect(whyClosed(1011, 'Resource has been exhausted (e.g. check quota).')).toBe('quota')
  expect(whyClosed(1008, 'Session closed due to client inactivity.')).toBe('quiet')
  expect(whyClosed(1011, 'Deadline expired before operation could complete.')).toBe('long')
  expect(whyClosed(1006, '')).toBe('network')
  expect(whyClosed(1011, 'Internal error encountered.')).toBe('other')
  expect(whyClosed(1007, 'Request contains an invalid argument.')).toBe('other')
  expect(whyClosed(1000, '')).toBe('other')
})

test('a key is asked about with a request that costs nothing, and one that Google refuses is not kept', async () => {
  const { fake, client } = await setup()
  const check = (key: string) => client.request('voice.key', { key, check: true })
  expect(await check(KEY)).toEqual({ state: 'works', why: null })
  expect(fake.asked).toEqual([KEY])
  expect(fake.lines).toHaveLength(0)

  // Nothing that is no key goes to Google.
  expect((await check('two words')).state).toBe('refused')
  expect((await check('short')).state).toBe('refused')
  expect((await check('စကားလုံးတွေ-ပါတဲ့-key-တစ်ခု')).state).toBe('refused')
  expect(fake.asked).toHaveLength(1)
  // With the space or the line that came along from the page.
  expect((await check(` ${KEY}\n`)).state).toBe('works')
  expect(fake.asked.at(-1)).toBe(KEY)

  await client.request('voice.key', { key: null, check: false })
  fake.models = [
    { status: 400, body: { error: { message: 'API key not valid.', details: [{ reason: 'API_KEY_INVALID' }] } } },
  ]
  expect(await check(KEY)).toEqual({ state: 'refused', why: 'Google does not know this key.' })
  expect(await (await open(client)).ended()).toBe('key')

  // One that was just made: Google knows it a moment later.
  fake.models = [{ status: 401 }, { status: 401 }, { status: 200 }]
  expect((await check(KEY)).state).toBe('works')
  fake.models = [{ status: 401 }]
  expect((await check(KEY)).state).toBe('refused')
  fake.models = [{ status: 403 }]
  expect((await check(KEY)).state).toBe('refused')

  // Nobody knows: the key may be right, so it is kept.
  fake.models = [{ status: 400, body: { error: { message: 'User location is not supported for the API use.' } } }]
  expect((await check(KEY)).state).toBe('unknown')
  fake.models = [{ status: 500 }]
  expect((await check(KEY)).state).toBe('unknown')
  await (await open(client)).ready()
})

test('what Google says of a key counts no more once the user took it away or gave another one', async () => {
  const { fake, client } = await setup({ times: { againMs: [250] } })
  const give = (key: string | null) => client.request('voice.key', { key, check: key !== null })
  // Google knows it a moment later, in which the user presses Remove.
  fake.models = [{ status: 401 }, { status: 200 }]
  const taken = give(KEY)
  await until(() => expect(fake.asked).toHaveLength(1))
  await give(null)
  expect((await taken).state).toBe('works')
  expect(await (await open(client)).ended()).toBe('key')

  fake.models = [{ status: 401 }, { status: 200 }]
  const before = give(KEY)
  await until(() => expect(fake.asked).toHaveLength(3))
  await give(`${KEY}-other`)
  await before
  await (await open(client)).ready()
  expect(fake.line().key).toBe(`${KEY}-other`)
})

test('a key is only in memory, and is forgotten when nobody uses it or the user takes it away', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  // Long enough that a busy computer opens the microphone again in that time.
  const forgetMs = 1_000
  const longer = () => new Promise((resolve) => setTimeout(resolve, forgetMs + 200))
  const { fake, client, dataDir } = await setup({ times: { forgetMs } })
  await giveKey(client)
  const mic = await open(client)
  await mic.ready()
  // Not while the microphone is open.
  await longer()
  await client.request('voice.stop', { id: mic.id })
  await (await open(client)).ready()
  // The user takes it away while it is used: it ends at once.
  const taken = await open(client)
  await taken.ready()
  expect(await client.request('voice.key', { key: null, check: false })).toEqual({ state: 'none', why: null })
  expect(await taken.ended()).toBe('cancelled')
  await until(() => expect(fake.line().closed).not.toBeNull())
  expect(await (await open(client)).ended()).toBe('key')

  await giveKey(client)
  await longer()
  expect(await (await open(client)).ended()).toBe('key')
  // Nowhere on the disk, nor in what the engine wrote down of its errors.
  for (const name of ['data.db', 'data.db-wal']) {
    expect(readFileSync(join(dataDir, name)).includes(KEY)).toBe(false)
  }
  expect(JSON.stringify(errors.mock.calls)).not.toContain(KEY)
})

test('the minutes of a day are counted, and the microphone closes when they are used up', async () => {
  let now = new Date(2026, 11, 23, 22, 0).getTime()
  const { fake, client } = await setup({ now: () => now })
  await client.request('settings.set', { voice: { minutesADay: 1 } })
  await giveKey(client)
  expect(await client.request('voice.today', {})).toEqual({ seconds: 0 })
  const mic = await open(client)
  await mic.ready()
  now += 45_000
  expect(await client.request('voice.today', {})).toEqual({ seconds: 45 })
  await client.request('voice.stop', { id: mic.id })
  now += 60_000 // closed: this counts nothing
  expect(await client.request('voice.today', {})).toEqual({ seconds: 45 })
  const more = await open(client)
  await more.ready()
  now += 20_000
  await client.request('voice.stop', { id: more.id })
  expect(await (await open(client)).ended()).toBe('spent')
  expect(fake.lines).toHaveLength(2)
  // Another limit counts at once, and so does another day.
  await client.request('settings.set', { voice: { minutesADay: null } })
  await (await open(client)).ready()
  await client.request('settings.set', { voice: { minutesADay: 1 } })
  now = new Date(2026, 11, 24, 8, 0).getTime()
  expect((await client.request('voice.today', {})).seconds).toBeGreaterThan(0) // open since yesterday
  const tomorrow = new Date(2026, 11, 25, 8, 0).getTime()
  await client.request('settings.set', { voice: { minutesADay: null } })
  now = tomorrow
  await (await open(client)).ready()
})

test('fewer minutes close a microphone that is open, and more of them do not', async () => {
  let now = new Date(2026, 11, 23, 22, 0).getTime()
  // Google says no last words here, for which it would wait.
  const { client } = await setup({ now: () => now, times: { dictate: { ...DICTATE_TIMES, lastMs: 20 } } })
  await client.request('settings.set', { voice: { minutesADay: 15 } })
  await giveKey(client)
  const mic = await open(client)
  await mic.ready()
  now += 5 * 60_000
  await client.request('settings.set', { voice: { minutesADay: 30 } })
  await client.request('settings.set', { voice: { minutesADay: null } })
  await client.request('settings.set', { voice: { names: false } })
  await mic.say()
  expect(mic.kinds()).toEqual(['ready'])
  await client.request('settings.set', { voice: { minutesADay: 5 } })
  expect(await mic.ended()).toBe('spent')
})

test('one window has the microphone at a time, and gives it back when it goes away', async () => {
  const { fake, engine, client } = await setup()
  const other = await connect(engine)
  await giveKey(client)
  const mic = await open(client)
  await mic.ready()
  await expect(open(other)).rejects.toMatchObject({ code: 'busy' })
  // Nor does another window speak into it, stop it or finish it.
  await other.request('voice.sound', { id: mic.id, data: sound(0.5) })
  await other.request('voice.stop', { id: mic.id })
  await other.request('voice.done', { id: mic.id })
  await mic.say(sound(0.25))
  await until(() => expect(fake.line().sounds).toEqual([sound(0.25)]))
  expect(mic.kinds()).toEqual(['ready'])

  // The same request again opens nothing.
  await client.request('voice.start', { id: mic.id, kind: 'dictate', here: HERE })
  expect(fake.lines).toHaveLength(1)
  // A second one in the same window takes its place.
  const next = await open(client)
  expect(await mic.ended()).toBe('cancelled')
  await next.ready()
  client.close()
  await until(() => expect(fake.line().closed).not.toBeNull())
  await (await open(other)).ready()
})

test('only an app of the user opens the microphone or gives a key', async () => {
  const { fake, engine, dataDir } = await setup()
  const reader = await connect(engine, null)
  await expect(reader.request('voice.key', { key: KEY, check: true })).rejects.toMatchObject({ code: 'unauthorized' })
  await expect(open(reader)).rejects.toMatchObject({ code: 'unauthorized' })
  expect((await reader.request('voice.today', {})).seconds).toBe(0)
  const terminal = await connect(engine, terminalSigner(dataDir))
  // Never something that waits for a yes in an app: that would keep the key with the request.
  await expect(giveKey(terminal)).rejects.toMatchObject({ code: 'unauthorized' })
  await expect(open(terminal)).rejects.toMatchObject({ code: 'unauthorized' })
  expect(fake.asked).toHaveLength(0)
  for (const method of ['key', 'start', 'sound', 'done', 'stop', 'here', 'mute', 'answer'] as const) {
    expect(needOf(`voice.${method}`, {} as never)).toBe('app')
  }
})

test('what the user turned off stays closed, and Google hears only the names that it may', async () => {
  const { fake, client } = await setup()
  await giveKey(client)
  const path = temporaryRepository()
  const project = await client.request('project.add', { id: randomUUID(), path })
  await client.request('project.rename', { id: project.id, name: 'Yati Shop' })
  const task = { projectId: project.id, name: 'Fix login page' }
  await client.request('workspace.create', { id: randomUUID(), ...task })
  const named = { projectId: project.id, name: `Use sk-ant-${'x'.repeat(26)}` }
  await client.request('workspace.create', { id: randomUUID(), ...named })
  await (await open(client)).ready()
  const { customVocabulary: names } = fake.line().setup.inputAudioTranscription
  expect(names).toEqual(expect.arrayContaining(['Vecdo', 'Yati Shop', 'Fix login page']))
  expect(JSON.stringify(names)).not.toContain('sk-ant')

  await client.request('settings.set', { voice: { names: false } })
  const mic = await open(client)
  await mic.ready()
  expect(JSON.stringify(fake.line().setup)).not.toMatch(/Yati|Fix login/)

  // Turned off, it does not go on until the user has finished either.
  await client.request('settings.set', { voice: { talk: false } })
  await mic.say()
  expect(mic.kinds()).not.toContain('ended')
  await client.request('settings.set', { voice: { dictate: false } })
  expect(await mic.ended()).toBe('cancelled')
  await expect(open(client)).rejects.toMatchObject({ code: 'invalid' })
  expect(fake.lines).toHaveLength(2)
})

test('the settings of the voice keep what a request does not say', async () => {
  const { client } = await setup()
  const { voice } = await client.request('settings.set', { voice: { wait: null } })
  expect(voice).toEqual({ dictate: true, talk: true, tidy: false, wait: null, names: true, minutesADay: 60 })
  expect((await client.request('settings.set', { voice: { minutesADay: 30 } })).voice).toEqual({
    ...voice,
    minutesADay: 30,
  })
})

test('how loud a sound is, and two pieces of a text', () => {
  expect(loudness(sound(0))).toBe(0)
  expect(loudness(sound(1))).toBeCloseTo(Math.SQRT1_2, 1)
  expect(loudness('')).toBe(0)
  expect(joined('', 'a')).toBe('a')
  expect(joined('a', '')).toBe('a')
  expect(joined('a', 'b')).toBe('a b')
  expect(joined('a', ', b')).toBe('a, b')
  expect(joined('a\n', 'b')).toBe('a\nb')
  expect(joined('ပြင်ပါ', '။ ပြီးရင်')).toBe('ပြင်ပါ။ ပြီးရင်')
})
