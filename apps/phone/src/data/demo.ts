import { WORDS } from '@/words/all'
import type { Language } from '@/words/languages'
import { brief, dayOf } from '@/words/time'
import { DEMO, type DemoWords } from './demo-words'
import type { Drawer } from './drawer'
import { countsOf } from './views'
import {
  type Agent,
  type Ask,
  type Attached,
  type Draft,
  type Idea,
  type Item,
  type Kind,
  type New,
  type Part,
  type PictureName,
  type Project,
  type Source,
  STAGES,
  type StageIs,
  type State,
  type Task,
  type World,
} from './world'

// A pretended computer on the phone itself, so that everybody can try Vecdo before they connect a computer of their own.
// All of it is made up, and nothing of it leaves the phone. Its tasks go on by a clock. Nothing of it is kept but the
// ideas of the user, because those are real also here.

type Known = keyof DemoWords['tasks']
type Doing = keyof DemoWords['steps'] | 'own' | 'answered' | 'paused' | 'inMain'

interface Line {
  id: string
  by: 'you' | 'agent'
  at: number
  /** Which of the words of its task, one of the general ones, or what the user wrote. */
  words: number | 'answered' | 'told' | { text: string }
  files: readonly Attached[]
  read: boolean
}

interface Held {
  id: string
  /** `null`: the user made it, and `name` is what they wrote. */
  known: Known | null
  name: string
  project: string
  agent: Agent
  state: State
  began: number
  at: number
  stages: StageIs[]
  doing: Doing
  files: number | null
  checks: [passed: number, all: number] | null
  pull: number | null
  parts: Part['is'][]
  said: Line[]
  ask: keyof DemoWords['asks'] | null
  picture: PictureName | null
  unread: boolean
  /** How many of the photos are done, of the task that makes them smaller. */
  photos: number
  /** How long it is in its stage, in beats. */
  beats: number
}

const BEAT = 1000
/** How long a stage takes, in beats. */
const LONG = [3, 6, 6, 4, 0]
const PHOTOS = 40
/** How long the line may be gone before the phone asks again whether something is still to be sent. */
const LATE = 2 * 60_000

const PROJECTS = ['shop-web', 'office', 'blog', 'shop-app']
/** What somebody noted: for which project, how many days ago, and with which picture. */
const IDEAS: readonly (readonly [project: string, days: number, picture?: PictureName])[] = [
  ...([
    ['shop-web', 0, 'bag'],
    ['shop-web', 1],
    ['office', 3],
    ['blog', 5, 'shop'],
    ['shop-web', 8],
  ] as const),
  ...([
    ['blog', 12],
    ['shop-web', 16],
    ['shop-app', 23],
  ] as const),
]
/** The ids of these. */
const OF_DEMO = /^idea-\d+$/
const MINUTE = 60_000

const stagesOf = (letters: string): StageIs[] =>
  [...letters].map(
    (letter) => ({ d: 'done', n: 'now', a: 'asks', b: 'bad', p: 'paused', o: 'open', s: 'skipped' })[letter] as StageIs,
  )

/** So many days before, at this time of the day. */
function before(now: number, days: number, hours: number, minutes: number): number {
  const day = new Date(now)
  day.setDate(day.getDate() - days)
  return day.setHours(hours, minutes, 0, 0)
}

/** What stands in the demo when it begins. Each time is so many minutes ago, but never before today began. */
function beginning(now: number): Held[] {
  const day = dayOf(now)
  let place = 0
  const ago = (minutes: number) => {
    place += 1
    return Math.min(now, Math.max(day + place * MINUTE, now - minutes * MINUTE))
  }
  const yesterday = before(now, 1, 17, 40)

  type Rest = Partial<Omit<Held, 'id' | 'known' | 'stages'>> & { parts?: Part['is'][] }
  const task = (known: Known, project: string, agent: Agent, state: State, stages: string, rest: Rest): Held => ({
    ...{ id: known, known, name: '', project, agent, state, stages: stagesOf(stages) },
    ...{ began: now, at: now, doing: 'own', files: null, checks: null, pull: null, parts: [], said: [], ask: null },
    ...{ picture: null, unread: false, photos: PHOTOS, beats: 0 },
    ...rest,
  })
  const line = (id: string, by: Line['by'], words: number, at: number, picture?: PictureName): Line => ({
    ...{ id, by, words, at, read: true },
    files: picture ? [{ id: `${id}-file`, name: `${picture}.png`, uri: null, picture }] : [],
  })

  // The oldest first, so that whatever is held back at the beginning of a day keeps its order.
  const mailBegan = ago(382)
  const mail = ago(360)
  const backupBegan = ago(341)
  const backup = ago(335)
  const priceBegan = ago(298)
  const price = ago(265)
  const libraryBegan = ago(259)
  const library = ago(240)
  const versionBegan = ago(236)
  const logoBegan = ago(214)
  const version = ago(210)
  const orders = ago(183)
  const logo = ago(165)
  const report = ago(105)
  const pay = ago(53)
  const images = ago(40)
  const find = ago(27)
  const reportAsked = ago(24)
  const ordersAsked = ago(18)
  const payAsked = ago(13)
  const findNow = ago(12)
  return [
    task('pay', 'shop-web', 'Claude', 'you', 'daooo', {
      ...{ began: pay, at: payAsked, parts: ['done', 'asks', 'open'], ask: 'pay' },
      said: [line('pay-1', 'you', 0, pay, 'pay'), line('pay-2', 'agent', 1, payAsked)],
    }),
    task('orders', 'shop-web', 'Claude', 'you', 'dddda', {
      ...{ began: orders, at: ordersAsked, files: 6, checks: [5, 5], pull: 42, parts: ['done', 'done'], ask: 'orders' },
      ...{ picture: 'orders', unread: true },
      said: [line('orders-1', 'you', 0, orders), line('orders-2', 'agent', 1, ordersAsked)],
    }),
    task('report', 'office', 'Codex', 'bad', 'ddboo', {
      ...{ began: report, at: reportAsked, files: 4, checks: [18, 20], parts: ['done', 'bad', 'bad'], ask: 'report' },
      ...{ unread: true, said: [line('report-1', 'agent', 0, reportAsked)] },
    }),
    task('find', 'shop-web', 'Claude', 'working', 'ddnoo', {
      ...{ began: find, at: findNow, files: 3, checks: [2, 4], parts: ['done', 'done', 'now', 'open'] },
      said: [line('find-1', 'you', 0, find), line('find-2', 'agent', 1, findNow)],
    }),
    task('images', 'blog', 'Antigravity', 'working', 'dnooo', {
      ...{ began: images, at: images, files: 31, parts: ['done', 'now', 'open'], photos: 31 },
      said: [line('images-1', 'agent', 0, images)],
    }),
    task('version', 'shop-app', 'Claude', 'watching', 'dddno', {
      ...{ began: versionBegan, at: version, files: 9, checks: [9, 9], pull: 18, parts: ['done', 'watching'] },
      said: [line('version-1', 'agent', 0, version)],
    }),
    task('sms', 'shop-app', 'Codex', 'paused', 'dpooo', { began: yesterday, at: yesterday }),
    task('logo', 'blog', 'Antigravity', 'done', 'ddddd', {
      ...{ began: logoBegan, at: logo, files: 2, checks: [5, 5], pull: 40, parts: ['done', 'done'] },
      ...{ picture: 'shop', unread: true, said: [line('logo-1', 'agent', 0, logo)] },
    }),
    task('library', 'office', 'Codex', 'done', 'ddddd', { began: libraryBegan, at: library, checks: [7, 7], pull: 31 }),
    task('price', 'shop-web', 'Claude', 'done', 'ddddd', { began: priceBegan, at: price, checks: [5, 5], pull: 39 }),
    task('backup', 'office', 'Codex', 'done', 'dsdss', { began: backupBegan, at: backup }),
    task('mail', 'blog', 'Claude', 'done', 'ddddd', { began: mailBegan, at: mail, checks: [3, 3], pull: 38 }),
  ]
}

/** What the bot still has to answer. */
interface Turn {
  /** That of the message. */
  id: string
  beats: number
  /** What it says, in the parts in which it comes. */
  words: string[]
  /** What the user wants: a new task, or something of the one that they asked about. */
  wants: { text: string; files: readonly Attached[] } | null
  about: string | null
}

interface Around {
  id: () => string
  clock?: () => number
  /** Where the ideas of the user outlive the demo. */
  drawer?: Drawer
}

export class Demo implements Source {
  readonly #listeners = new Set<() => void>()
  readonly #clock: () => number
  readonly #id: () => string
  readonly #drawer: Drawer | null
  #language: Language
  #timer: ReturnType<typeof setInterval> | null = null
  #world: World | null = null
  #tasks: Held[]
  #items: Item[]
  #drafts: Draft[] = []
  /** Each is answered after the one before it. */
  #turns: Turn[] = []
  #stopped = false
  #botUnread = false
  #asleepAt: number | null = null
  #first: string | null = null
  #projects: string[] = [...PROJECTS]
  /** A number stands for one of the demo, in the words of the language. */
  #ideas: (Omit<Idea, 'text' | 'madeUp'> & { text: string | number })[]
  #unopened: string[] = []
  #automations: { id: string; known: number | null; text: string; when: number; may: number; project: string }[]
  #off = new Set<string>()
  #pull = 42
  #minute = 0

  constructor(language: Language, around: Around) {
    this.#language = language
    this.#clock = around.clock ?? Date.now
    this.#id = around.id
    this.#drawer = around.drawer ?? null
    const now = this.#clock()
    this.#tasks = beginning(now)
    const at = Math.max(dayOf(now), now - 16 * MINUTE)
    // The words of the first exchange are those of the language, so only their ids are kept.
    this.#items = [
      { kind: 'said', id: 'first', of: 'first', at, text: '', files: [], read: true },
      { kind: 'answer', id: 'first-answer', of: 'first', at, text: '', taskId: null },
    ]
    this.#ideas = IDEAS.map(([project, days, picture], n) => ({
      ...{ id: `idea-${n}`, text: n, project, usedAt: null, taskId: null, waits: false },
      at: days === 0 ? Math.max(dayOf(now), now - 95 * MINUTE) : before(now, days, 20, 15),
      files: picture ? [{ id: `idea-${n}-file`, name: `${picture}.png`, uri: null, picture }] : [],
    }))
    this.#readDrawer()
    this.#automations = ['shop-web', 'office', 'shop-app'].map((project, n) => ({
      ...{ id: `automation-${n}`, known: n, text: '', when: 0, may: 0, project },
    }))
    this.#off.add('automation-2')
  }

  // ---- what the screens read ----

  now(): World {
    this.#world ??= this.#made()
    return this.#world
  }
  subscribe(listener: () => void) {
    this.#listeners.add(listener)
    this.#timer ??= setInterval(() => this.beat(), BEAT)
    return () => {
      this.#listeners.delete(listener)
      if (this.#listeners.size === 0) this.close()
    }
  }
  close() {
    if (this.#timer !== null) clearInterval(this.#timer)
    this.#timer = null
  }
  speak(language: Language) {
    if (language === this.#language) return
    this.#language = language
    this.#changed()
  }

  /** Brings back what the user noted before, also in an earlier demo. */
  async #readDrawer() {
    const { ideas: kept, unopened } = (await this.#drawer?.ideas().catch(() => null)) ?? { ideas: [], unopened: [] }
    if (kept.length === 0 && unopened.length === 0) return
    // What was kept of one of the demo is worth nothing without that one, and it is there again.
    this.#unopened = unopened.filter((id) => !OF_DEMO.test(id))
    const ids = new Set(kept.map(({ id }) => id))
    this.#ideas = [
      // One without words is one of the demo that the user threw away.
      ...kept.filter(({ text }) => text !== '').map((idea) => ({ ...idea, usedAt: null, taskId: null, waits: false })),
      ...this.#ideas.filter(({ id }) => !ids.has(id)),
    ]
    this.#changed()
    for (const { id, files } of kept) {
      for (const file of files) {
        if (file.picture) continue
        const shows = (uri: string) => {
          const opened = (one: Attached) => (one.id === file.id ? { ...one, uri } : one)
          this.#ideas = this.#ideas.map((idea) => (idea.id === id ? { ...idea, files: idea.files.map(opened) } : idea))
          this.#changed()
        }
        // One that does not open keeps its name in the idea.
        await this.#drawer?.file(id, file.id, shows).catch(() => {})
      }
    }
  }

  #changed() {
    this.#world = null
    for (const listener of this.#listeners) listener()
  }

  #made(): World {
    const words = DEMO[this.#language]
    const now = this.#clock()
    const tasks = this.#tasks.map((task) => this.#taskOf(task, now))
    const asks = this.#tasks.flatMap((task) => this.#askOf(task))
    return {
      computer: this.#asleepAt === null ? { is: 'here', lastAt: null } : { is: 'gone', lastAt: this.#asleepAt },
      bot: {
        is: this.#stopped ? 'stopped' : this.#turns.length > 0 ? 'working' : 'idle',
        items: this.#items.map((item) => {
          if (item.id === 'first' && item.kind === 'said') return { ...item, text: words.bot.ask }
          if (item.id === 'first-answer' && item.kind === 'answer') return { ...item, text: words.bot.answer }
          return item
        }),
        ...{ drafts: this.#drafts, unread: this.#botUnread },
      },
      tasks,
      asks: asks.sort((a, b) => Number(b.first) - Number(a.first)),
      projects: this.#projects.map((name, colour): Project => ({ name, colour })),
      ideas: this.#ideas
        .map((idea) => ({
          ...idea,
          text: typeof idea.text === 'number' ? (words.ideas[idea.text] ?? '') : idea.text,
          madeUp: typeof idea.text === 'number',
        }))
        .sort((a, b) => b.at - a.at),
      unopened: this.#unopened.length,
      automations: this.#automations.map(({ id, known, text, when, may, project }) => {
        const told = known === null ? null : words.automations[known]
        const { whens, mays } = WORDS[this.#language].add
        return {
          ...{ id, project, on: !this.#off.has(id) },
          name: told?.name ?? text,
          when: told?.when ?? whens[when] ?? '',
          may: told?.may ?? mays[may] ?? '',
          runs:
            [
              [true, true, true, true, true, true, true],
              [true, true, false, true, true, true, true],
              [true, false, true],
            ][known ?? -1] ?? [],
        }
      }),
      files: this.#tasks.flatMap(({ said, project, picture, id }) => [
        ...said.flatMap(({ files }) => files.map((file) => ({ ...file, project }))),
        ...(picture ? [{ id: `${id}-picture`, name: `${id}.png`, uri: null, picture, project }] : []),
      ]),
    }
  }

  #taskOf(task: Held, now: number): Task {
    const words = DEMO[this.#language]
    const { files } = WORDS[this.#language].task
    const told = task.known && words.tasks[task.known]
    const photos = task.known === 'images' && task.photos < PHOTOS
    const minutes = Math.max(1, Math.floor((now - task.at) / MINUTE))
    const doing: Record<Doing, string> = {
      ...words.steps,
      ...{ own: told ? told.now : '', answered: words.answered, paused: words.paused, inMain: words.inMain },
    }
    const failed = task.checks && task.stages[2] === 'bad' ? task.checks[1] - task.checks[0] : 0
    const mark =
      task.state === 'bad'
        ? `${failed} ✕`
        : photos
          ? `${task.photos}/${PHOTOS}`
          : task.state === 'working'
            ? WORDS[this.#language].task.minutes(minutes)
            : task.pull !== null && task.state !== 'done'
              ? `#${task.pull}`
              : null
    return {
      ...{ id: task.id, project: task.project, state: task.state, at: task.at, agent: task.agent, stages: task.stages },
      ...{ picture: task.picture, unread: task.unread, mark },
      name: told ? told.name : task.name,
      now: photos && task.state === 'working' ? words.image(task.photos + 1) : doing[task.doing] || null,
      notes: [
        brief(task.began, now),
        photos ? `${task.photos}/${PHOTOS}` : task.files === null ? null : files(task.files),
        task.checks && (failed > 0 ? `${failed} ✕` : `${task.checks[0]}/${task.checks[1]}`),
        task.pull === null ? null : `#${task.pull}`,
        task.stages[4] === 'done' ? brief(task.at, now) : null,
      ],
      changed:
        task.known === 'find'
          ? [
              { file: 'search/List.tsx', added: 4, gone: 1 },
              { file: 'search/phone.ts', added: 31, gone: 0 },
              { file: 'search/phone.test.ts', added: 22, gone: 0 },
            ]
          : [],
      parts: task.parts.map((is, n) => ({
        ...{ text: told?.parts?.[n] ?? '', is },
        note: task.known === 'find' && is === 'done' ? (['0.2s', '0.1s'][n] ?? null) : null,
      })),
      said: task.said.map(({ id, by, at, words: line, files, read }) => ({
        ...{ id, by, at, files, read },
        text:
          typeof line === 'number' ? (told?.said?.[line] ?? '') : typeof line === 'string' ? words[line] : line.text,
      })),
    }
  }

  #askOf(task: Held): Ask[] {
    if (!task.ask) return []
    const words = DEMO[this.#language]
    const { name, project } = this.#taskOf(task, this.#clock())
    const made = words.asks[task.ask]
    const said: { text: string; why?: string; options?: string[] } =
      typeof made === 'function' ? { text: made(name) } : made
    const onMac = task.ask === 'orders' || task.ask === 'merge'
    const drawn = (['button', 'words', 'phone'] as const).map((picture) => (task.ask === 'pay' ? picture : null))
    return [
      {
        ...{ id: `${task.id}-ask`, taskId: task.id, task: name, project, at: task.at, onMac },
        ...{ text: said.text, why: said.why ?? null, first: this.#first === task.id },
        options: (said.options ?? []).map((label, n) => ({ label, picture: drawn[n] ?? null })),
        ...{
          picture: onMac ? task.picture : null,
          checks: onMac ? task.checks : null,
          files: onMac ? task.files : null,
        },
      },
    ]
  }

  // ---- what goes on by itself ----

  /** One beat of its clock. The tests beat it themselves. */
  beat() {
    const now = this.#clock()
    if (this.#asleepAt !== null) {
      const late = this.#drafts.filter((draft) => !draft.late && now - draft.at > LATE)
      if (late.length === 0) return
      this.#drafts = this.#drafts.map((draft) => (late.includes(draft) ? { ...draft, late: true } : draft))
      return this.#changed()
    }
    const working = this.#tasks.filter(({ state }) => state === 'working')
    const moved = working.filter((task) => this.#goesOn(task, now)).length > 0
    const said = this.#answers(now)
    // How many minutes something takes stands on the screen too.
    const minute = Math.floor(now / MINUTE)
    if (!moved && !said && minute === this.#minute) return
    this.#minute = minute
    this.#changed()
  }

  /** Whether anything of it is other than before. */
  #goesOn(task: Held, now: number): boolean {
    task.beats += 1
    const unread = task.beats < 2 ? [] : task.said.filter(({ read }) => !read)
    for (const line of unread) line.read = true
    if (unread.length > 0) {
      this.#says(task, 'told', now)
      return true
    }
    if (task.known === 'images' && task.photos < PHOTOS && task.stages[1] === 'now') {
      if (task.beats < 6) return false
      Object.assign(task, { photos: task.photos + 1, beats: 0 })
      return true
    }
    if (task.known === 'find' && task.parts[3] === 'open') {
      if (task.beats < 45) return false
      Object.assign(task, { parts: ['done', 'done', 'done', 'now'], checks: [3, 4], beats: 0 })
      return true
    }
    const stage = task.stages.indexOf('now')
    if (stage < 0 || task.beats < (LONG[stage] ?? 0) * (task.known ? 3 : 1)) return false
    task.beats = 0
    task.stages[stage] = 'done'
    if (stage === 1) task.files ??= 3
    if (stage === 2) {
      const all = task.checks?.[1] ?? 5
      task.checks = [all, all]
      task.parts = task.parts.map(() => 'done')
    }
    if (stage < 3) {
      task.stages[stage + 1] = 'now'
      task.doing = (['read', 'write', 'check', 'pull'] as const)[stage + 1] ?? 'pull'
      const open = task.parts.indexOf('open')
      if (stage === 1 && open >= 0)
        task.parts = task.parts.map((is, n) => (n < open ? 'done' : n === open ? 'now' : is))
      return true
    }
    // Its pull request is there. Whether it goes into main, only the user decides, and only on the computer.
    this.#pull += 1
    task.pull ??= this.#pull
    task.stages[4] = 'asks'
    Object.assign(task, { state: 'you', at: now, doing: 'done', ask: 'merge', unread: true })
    this.#tellsReady(task, now)
    return true
  }

  /** The bot promised to say when what it started is ready. One that was stopped meanwhile says nothing. */
  #tellsReady(task: Held, now: number) {
    const started = this.#items.find((item) => item.kind === 'answer' && item.taskId === task.id)
    if (!started || this.#stopped) return
    const text = DEMO[this.#language].bot.ready(this.#taskOf(task, now).name)
    this.#items = [...this.#items, { kind: 'answer', id: this.#id(), of: started.of, at: now, text, taskId: task.id }]
    this.#botUnread = true
  }

  /** One beat of the message that it answers now. */
  #answers(now: number): boolean {
    const [turn] = this.#turns
    if (!turn) return false
    turn.beats += 1
    const { id: of, wants, about } = turn
    const starts = wants !== null && about === null
    const step = `${of}-step`
    const answer = `${of}-answer`
    if (turn.beats === 1) {
      this.#change(of, { read: true })
      this.#items = [
        ...this.#items,
        { kind: 'step', id: step, of, at: now, does: starts ? 'starts' : 'looks', runs: true },
      ]
      return true
    }
    if (turn.beats === 2) {
      this.#change(step, { runs: false })
      if (wants && about) this.tell(about, wants.text, wants.files)
      else if (wants) this.#make(taskFrom(of), wants.text, 'shop-web', wants.files, now)
      return true
    }
    const next = turn.words.shift()
    const before = this.#items.find(({ id }) => id === answer)
    if (next === undefined) {
      const taskId = starts ? taskFrom(of) : about
      if (taskId) this.#change(answer, { taskId })
      this.#turns = this.#turns.slice(1)
    } else if (before?.kind === 'answer') this.#change(answer, { text: before.text + next })
    else {
      this.#items = [...this.#items, { kind: 'answer', id: answer, of, at: now, text: next, taskId: null }]
      this.#botUnread = true
    }
    return true
  }
  #change(id: string, change: { read: true } | { runs: false } | { text: string } | { taskId: string }) {
    this.#items = this.#items.map((item) => (item.id === id ? { ...item, ...change } : item))
  }

  #says(task: Held, words: Line['words'], now: number) {
    task.said = [...task.said, { id: this.#id(), by: 'agent', at: now, words, files: [], read: true }]
  }

  #make(id: string, text: string, project: string, files: readonly Attached[], now: number) {
    if (this.#tasks.some((task) => task.id === id)) return
    const name = nameOf(text)
    this.#tasks = [
      {
        ...{ id, known: null, name, project, agent: 'Claude', state: 'working', began: now, at: now },
        ...{ stages: stagesOf('noooo'), doing: 'read', files: null, checks: null, pull: null, parts: [], ask: null },
        ...{ picture: null, unread: false, photos: PHOTOS, beats: 0 },
        said: [{ id: `${id}-1`, by: 'you', at: now, words: { text }, files, read: true }],
      },
      ...this.#tasks,
    ]
  }

  // ---- what the user does ----

  #task(id: string): Held | undefined {
    return this.#asleepAt === null ? this.#tasks.find((task) => task.id === id) : undefined
  }

  say(text: string, files: readonly Attached[], about: string | null = null): string {
    const id = this.#id()
    const at = this.#clock()
    if (this.#asleepAt === null) this.#hears({ id, text, files, about }, at)
    else this.#drafts = [...this.#drafts, { id, text, files, about, at, late: false }]
    this.#changed()
    return id
  }

  #hears(message: Omit<Draft, 'at' | 'late'>, at: number) {
    const { id, text, files } = message
    this.#stopped = false
    this.#turns = [...this.#turns, this.#turnFor(message, at)]
    this.#items = [...this.#items, { kind: 'said', id, of: id, at, text, files, read: false }]
  }

  #turnFor({ id, text, files, about: aboutId }: Omit<Draft, 'at' | 'late'>, now: number): Turn {
    const words = DEMO[this.#language]
    const { bot, task } = WORDS[this.#language]
    const { quick } = bot
    const tasks = this.#tasks.map((one) => this.#taskOf(one, now))
    const about = tasks.find((one) => one.id === aboutId)
    // What they write about a task begins with that.
    const begins = about ? task.about(about.name) : ''
    const own = text.startsWith(begins) ? text.slice(begins.length).replace(/^:\s*/, '') : text
    const asked = quick.findIndex((one) => plain(one) === plain(own))
    const isWish = asked < 0 && !isQuestion(own)
    // What a task asks only the user answers, and whatever it is told then would be the answer.
    const asks = about !== undefined && this.#task(about.id)?.ask !== null
    const wants = isWish && !asks
    const named = (states: State[]) => tasks.filter(({ state }) => states.includes(state)).map(({ name }) => name)
    const today = tasks.filter(({ state, at }) => state === 'done' && at >= dayOf(now)).map(({ name }) => name)
    const wanted = own.trim() || (files[0]?.name ?? '')
    const told = about
      ? (wants ? words.bot.passedOn : isWish ? words.bot.asks : words.bot.stands)(about.name)
      : asked === 0
        ? words.bot.what(named(['working']), countsOf(tasks, now).turn)
        : asked === 1
          ? words.bot.today(today)
          : asked === 2
            ? words.bot.wrong(named(['bad'])[0] ?? null)
            : wants
              ? words.bot.started(nameOf(wanted))
              : words.bot.knows(quick)
    return {
      ...{ id, beats: 0, words: inParts(told), about: about?.id ?? null },
      wants: wants ? { text: wanted, files } : null,
    }
  }

  sayAgain(id: string) {
    const now = this.#clock()
    this.#drafts = this.#drafts.map((draft) => (draft.id === id ? { ...draft, late: false, at: now } : draft))
    if (this.#asleepAt === null) this.#sendHeld(now)
    this.#changed()
  }
  takeBack(id: string) {
    this.#drafts = this.#drafts.filter((draft) => draft.id !== id)
    this.#changed()
  }
  readBot() {
    if (!this.#botUnread) return
    this.#botUnread = false
    this.#changed()
  }

  stopAll() {
    if (this.#asleepAt !== null) return
    const now = this.#clock()
    for (const task of this.#tasks) if (task.state === 'working') this.#pause(task, now)
    // A step that it was in the middle of did not come to its end, so nothing says that it did.
    this.#items = this.#items.filter((item) => item.kind !== 'step' || !item.runs)
    this.#turns = []
    this.#stopped = true
    const id = this.#id()
    this.#items = [...this.#items, { kind: 'note', id, of: id, at: now, text: DEMO[this.#language].bot.stopped }]
    this.#changed()
  }

  answer(askId: string, text: string) {
    const task = this.#task(askId.replace(/-ask$/, ''))
    if (!task?.ask) return
    const now = this.#clock()
    const { ask } = task
    const last = ask === 'report' ? DEMO[this.#language].asks.report.options[2] : null
    task.said = [...task.said, { id: this.#id(), by: 'you', at: now, words: { text }, files: [], read: true }]
    Object.assign(task, { ask: null, at: now, unread: false, beats: 0 })
    if (this.#first === task.id) this.#first = null
    // "Leave it for now", or a no to what only the computer lets go on.
    if (ask === 'orders' || ask === 'merge' || text === last) this.#pause(task, now)
    else {
      this.#says(task, 'answered', now)
      this.#runs(task)
    }
    this.#changed()
  }

  /** Lets a task go on where it stood. */
  #runs(task: Held) {
    const at = task.stages.findIndex((is) => is !== 'done' && is !== 'skipped')
    const stage = Math.min(at < 0 ? 1 : at, 3)
    task.stages = STAGES.map((_, n) => (n < stage ? (task.stages[n] ?? 'done') : n === stage ? 'now' : 'open'))
    task.parts = task.parts.map((is) => (is === 'asks' || is === 'bad' ? 'now' : is))
    task.state = 'working'
    task.doing = (['read', 'write', 'check', 'pull'] as const)[stage] ?? 'write'
    if (stage < 3) task.pull = null
  }
  #pause(task: Held, now: number) {
    task.stages = task.stages.map((is) => (is === 'now' || is === 'asks' ? 'paused' : is))
    Object.assign(task, { state: 'paused', doing: 'paused', at: now })
  }

  putFirst(askId: string) {
    this.#first = askId.replace(/-ask$/, '')
    this.#changed()
  }

  tell(taskId: string, text: string, files: readonly Attached[]) {
    const task = this.#task(taskId)
    if (!task) return
    if (task.ask && task.ask !== 'orders' && task.ask !== 'merge' && files.length === 0) {
      return this.answer(`${taskId}-ask`, text)
    }
    const now = this.#clock()
    task.said = [...task.said, { id: this.#id(), by: 'you', at: now, words: { text }, files, read: false }]
    task.beats = 0
    if (task.state !== 'working') {
      // What was done is looked at once more, from the stage in which it is written.
      if (task.stages[4] === 'done' || task.ask) task.stages = stagesOf('dnooo')
      Object.assign(task, { ask: null, at: now })
      if (this.#first === task.id) this.#first = null
      this.#runs(task)
    }
    this.#changed()
  }
  stopTask(taskId: string) {
    const task = this.#task(taskId)
    if (task?.state !== 'working') return
    this.#pause(task, this.#clock())
    this.#changed()
  }
  goOn(taskId: string) {
    const task = this.#task(taskId)
    if (task?.state !== 'paused') return
    task.at = this.#clock()
    this.#runs(task)
    this.#changed()
  }
  readTask(taskId: string) {
    const task = this.#tasks.find(({ id }) => id === taskId)
    if (!task?.unread) return
    task.unread = false
    this.#changed()
  }

  /** It is taken also while the Mac sleeps: then it waits on the phone, however long that is, and goes by itself. */
  #note({ id, text, project, files }: Kind['idea'] & { id: string }) {
    const was = this.#ideas.find((idea) => idea.id === id)
    const { at, usedAt, taskId } = was ?? { at: this.#clock(), usedAt: null, taskId: null }
    const words = { id, text: text.trim(), project, at, files }
    this.#ideas = [
      { ...words, usedAt, taskId, waits: this.#asleepAt !== null },
      ...this.#ideas.filter((idea) => idea !== was),
    ]
    this.#drawer?.keep(words)
  }
  dropIdea(id: string) {
    this.#ideas = this.#ideas.filter((idea) => idea.id !== id)
    // One of the demo would be there again when that begins anew, so the drawer has to know that it is gone.
    if (OF_DEMO.test(id)) this.#drawer?.keep({ id, text: '', project: null, at: this.#clock(), files: [] })
    else this.#drawer?.drop(id)
    this.#changed()
  }
  dropUnopened() {
    for (const id of this.#unopened) this.#drawer?.drop(id)
    this.#unopened = []
    this.#changed()
  }

  add(made: New) {
    if (made.kind === 'idea') {
      this.#note(made)
      return this.#changed()
    }
    if (this.#asleepAt !== null) return
    const text = made.text.trim()
    if (made.kind === 'task') {
      const { id: taskId, idea: from } = made
      const usedAt = this.#clock()
      this.#make(taskId, text, made.project, made.files, usedAt)
      // The drawer keeps it all the same: the pretended Mac forgets the task, and nobody wants to have lost the idea.
      this.#ideas = this.#ideas.map((idea) =>
        idea.id === from && idea.taskId !== taskId ? { ...idea, usedAt, taskId } : idea,
      )
    } else if (made.kind === 'automation') {
      if (!this.#automations.some(({ id }) => id === made.id)) {
        const { id, when, may, project } = made
        this.#automations = [{ id, known: null, text, when, may, project }, ...this.#automations]
      }
    } else {
      const name =
        text
          .replace(/\.git$/, '')
          .split('/')
          .filter(Boolean)
          .at(-1) ?? text
      if (!this.#projects.includes(name)) this.#projects = [...this.#projects, name]
    }
    this.#changed()
  }
  turn(automationId: string, on: boolean) {
    if (on) this.#off.delete(automationId)
    else this.#off.add(automationId)
    this.#changed()
  }

  sleep(on: boolean) {
    const now = this.#clock()
    this.#asleepAt = on ? now : null
    if (!on) {
      this.#sendHeld(now)
      this.#ideas = this.#ideas.map((idea) => (idea.waits ? { ...idea, waits: false } : idea))
    }
    this.#changed()
  }
  /** What was written less than two minutes ago arrives by itself. The rest waits for the user. */
  #sendHeld(now: number) {
    for (const draft of this.#drafts) if (!draft.late) this.#hears(draft, now)
    this.#drafts = this.#drafts.filter(({ late }) => late)
  }
}

/** The words without how somebody wrote them: nobody has to end a question with its mark. */
const plain = (words: string) => words.toLowerCase().replace(/[\s?!.။]/g, '')
/** Whether somebody wants to know something. The bot of the demo has few answers, and starts no task for a question. */
const isQuestion = (words: string) => /(\?|လား|လဲ)[\s။]*$/.test(words)

/** The id of the task that the bot starts for a message. */
const taskFrom = (message: string) => `${message}-task`

/** The name of a task by what the user wrote: its first line, not too long and without a full stop. */
export function nameOf(text: string): string {
  const first = text.trim().split('\n')[0] ?? ''
  const line = first.replace(/[.။]$/, '') || first
  const letters = [...line]
  return letters.length > 42 ? `${letters.slice(0, 40).join('').trimEnd()}…` : line
}

/** In three parts, each cut behind a space, as the words of an agent arrive. */
function inParts(text: string): string[] {
  const words = text.split(/(?<=\s)/)
  const each = Math.ceil(words.length / 3)
  return [0, 1, 2].map((n) => words.slice(n * each, (n + 1) * each).join('')).filter(Boolean)
}
