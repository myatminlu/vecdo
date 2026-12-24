import { setTimeout as sleep } from 'node:timers/promises'
import type { AgentEvent } from '@vecdo/protocol'
import type { AgentAdapter, AgentRun, TurnInput } from '../../engine/src/adapter.ts'
import { echoAdapter } from '../../engine/src/adapters/echo.ts'
import { HUB_NAME, toolTitle } from '../../engine/src/hub.ts'
import { OWNER_WRITES } from '../../engine/src/vecdo-bot-words.ts'

// The agents of the pretended computer: Vecdo Bot, which answers in the language it is written to, and those of its
// tasks. No CLI and no login is used, so nothing runs and nothing costs anything. What they do with Vecdo is real: a
// task that this bot starts is one of the engine.

const MODELS = [
  { id: 'sonnet', name: 'Sonnet (pretended)', isDefault: true, efforts: [], defaultEffort: null },
  { id: 'opus', name: 'Opus (pretended)', isDefault: false, efforts: [], defaultEffort: null },
]

/** What the bot says, in the two languages in which this page is mostly tried. */
interface Words {
  hello: (said: string) => string
  long: string
  ask: string
  start: string
  later: string
  started: string
  fine: string
  woken: string
  heard: (said: string) => string
}
const quote = (said: string) => said.split('\n').join('\n> ')
const TABLE = '| Task | How | Files |\n|---|---|---|\n| Login tests | works | 12 |\n| Order page | waits for you | 6 |'
const CODE = '```ts\nexport const total = (rows: Row[]) => rows.reduce((sum, { price }) => sum + price, 0)\n```'
const ENGLISH: Words = {
  hello: (said) =>
    `I only pretend here, so that you can try the phone: nothing runs and nothing costs anything.\n\nYou wrote:\n\n> ${quote(said)}`,
  long: `## A long answer\n\nThis is how a long one looks, with all that a bot likes to write.\n\n1. The **order page** is ready, with \`src/orders/page.tsx\` and five more files\n2. The payment errors wait for you\n   - a button to try again\n   - or why it failed\n\n${TABLE}\n\n${CODE}\n\nMore about this is at [the page of the project](https://example.com/shop). Nothing of this is real.`,
  ask: 'Shall I start a task for this?',
  start: 'Start it',
  later: 'Not now',
  started: 'The task has started. You see it among the tasks at the top, and I tell you when it is done.',
  fine: 'All right, I leave it.',
  woken: 'I have looked at it: all is well.',
  heard: (said) => `And this, which you wrote meanwhile:\n\n> ${quote(said)}`,
}
const BURMESE: Words = {
  hello: (said) =>
    `ဒီမှာ ကျွန်တော်က ဟန်ဆောင်ရုံပါ။ ဖုန်းကို စမ်းကြည့်လို့ရအောင်ပါ။ တကယ် ဘာမှ မလုပ်ပါ၊ ငွေလည်း မကုန်ပါ။\n\nသင် ရေးတာက —\n\n> ${quote(said)}`,
  long: `## စာအရှည်\n\nဘော့က စာအရှည် ရေးရင် ဖုန်းမှာ ဒီလို ပေါ်ပါတယ်။\n\n1. **အော်ဒါစာမျက်နှာ** ပြီးပါပြီ။ \`src/orders/page.tsx\` နဲ့ နောက်ထပ် ဖိုင် ငါးခု ပါပါတယ်\n2. ငွေပေးချေမှု ပြင်တာက သင့်ကို စောင့်နေပါတယ်\n   - ထပ်ကြိုးစားမယ့် ခလုတ်\n   - ဒါမှမဟုတ် မအောင်မြင်ရတဲ့ အကြောင်းရင်း\n\n${TABLE}\n\n${CODE}\n\nအသေးစိတ်ကို [ပရောဂျက်ရဲ့ စာမျက်နှာ](https://example.com/shop) မှာ ကြည့်ပါ။ ဒါတွေ အားလုံး အတုပါ။`,
  ask: 'ဒါအတွက် task တစ်ခု စလိုက်ရမလား။',
  start: 'စပါ',
  later: 'နောက်မှ',
  started: 'Task စပါပြီ။ အပေါ်က task စာရင်းမှာ မြင်ရပါမယ်။ ပြီးရင် ပြောပါမယ်။',
  fine: 'ကောင်းပါပြီ၊ ထားလိုက်ပါမယ်။',
  woken: 'ကြည့်ပြီးပါပြီ။ အားလုံး အဆင်ပြေပါတယ်။',
  heard: (said) => `သင် ကြားထဲမှာ ရေးတာလည်း ရပါတယ် —\n\n> ${quote(said)}`,
}
const wordsFor = (text: string) => (/\p{Script=Myanmar}/u.test(text) ? BURMESE : ENGLISH)

/** What the bot leaves to the owner, as its block at the end of an answer says it. */
const asks = ({ ask, start, later }: Words) =>
  `\n\n\`\`\`vecdo-status\n${JSON.stringify({
    decide: { title: 'Your decision', items: [{ text: ask, options: [start, later], recommended: start }] },
  })}\n\`\`\``

/**
 * What the owner wrote, which comes after all that the engine says. Only from the beginning of a line, because the engine
 * tells the bot with a mark before each line what was said earlier. `undefined`: Vecdo woke the bot.
 */
const ownWords = (text: string): string | undefined => `\n${text}`.split(`\n${OWNER_WRITES}`)[1]?.trim()

/** What a script needs of its turn. Every wait ends when the turn is stopped. */
interface Playing {
  wait(ms: number): Promise<void>
  /** Takes in what the user wrote meanwhile. */
  heard(): Generator<AgentEvent, string[]>
}
type Script = (input: TurnInput, turn: Playing) => AsyncGenerator<AgentEvent>

function plays(script: Script, input: TurnInput): AgentRun {
  const abort = new AbortController()
  const inbox: { id: string; text: string }[] = []
  let ended = false
  const turn: Playing = {
    wait: (ms) => sleep(ms, undefined, { signal: abort.signal }),
    *heard() {
      const added = inbox.splice(0)
      for (const { id } of added) yield { type: 'message.read', id }
      return added.map(({ text }) => ownWords(text) ?? text)
    },
  }
  return {
    stop: () => abort.abort(),
    say(added) {
      if (ended) return false
      inbox.push(added)
      return true
    },
    events: (async function* () {
      yield* script(input, turn)
      ended = true
      yield { type: 'turn.finished' }
    })(),
  }
}

/** How `echo.ts` begins what a tool said that did not work. */
const FAILED = /^Failed: /

let steps = 0
/** One use of a tool of Vecdo. `does`: what it really does, whose result it gives. */
async function* step(turn: Playing, tool: string, does?: () => Promise<string>): AsyncGenerator<AgentEvent, string> {
  const id = `step-${++steps}`
  yield { type: 'tool.started', id, kind: 'other', title: toolTitle(HUB_NAME, tool) }
  await turn.wait(900)
  const result = (await does?.()) ?? ''
  yield { type: 'tool.finished', id, ok: !FAILED.test(result) }
  return result
}

/** Says something a few letters at a time, like a model does. */
async function* says(turn: Playing, text: string): AsyncGenerator<AgentEvent> {
  for (const part of text.match(/[\s\S]{1,12}/gu) ?? []) {
    await turn.wait(45)
    yield { type: 'text.delta', text: part }
  }
}

export function pretendedAgents(project: string): AgentAdapter {
  const echo = echoAdapter({ delayMs: 40 })
  /** The folders of the tasks that work on after a pause. */
  const working = new Set<string>()
  let started = 0

  /** Uses a tool of the hub of this turn, like the CLI of a real agent. */
  const withHub = async (input: TurnInput, tool: string, given: object): Promise<string> => {
    let said = ''
    for await (const event of echo.run({ ...input, text: `tool ${tool} ${JSON.stringify(given)}` }).events) {
      if (event.type === 'text.delta') said += event.text
    }
    return said
  }

  const bot: Script = async function* (input, turn) {
    const own = ownWords(input.text)
    /** The language in which it asks something at its end, `null`: nothing. */
    let asksIn: Words | null = null
    if (own === undefined) {
      yield* step(turn, 'read_task')
      yield* says(turn, wordsFor(input.text).woken)
    } else {
      const words = wordsFor(own)
      if (own.endsWith(` — ${words.start}`)) {
        const task = { project, name: `Try ${++started}`, task: 'Works 20 seconds' }
        const result = yield* step(turn, 'new_task', () => withHub(input, 'new_task', task))
        yield* says(turn, FAILED.test(result) ? result : words.started)
      } else if (own.endsWith(` — ${words.later}`)) {
        yield* says(turn, words.fine)
      } else {
        yield* step(turn, 'list_tasks')
        yield* step(turn, 'read_task')
        const long = /\blong\b|အရှည်/i.test(own)
        yield* says(turn, long ? words.long : words.hello(own))
        if (!long) asksIn = words
      }
    }
    for (let more = yield* turn.heard(); more.length > 0; more = yield* turn.heard()) {
      const said = more.join('\n')
      asksIn = wordsFor(said)
      yield* says(turn, `\n\n${asksIn.heard(said)}`)
    }
    if (asksIn) yield { type: 'text.delta', text: asks(asksIn) }
  }

  const works: Script = async function* (input, turn) {
    working.add(input.cwd)
    const seconds = Number(/Works (\d+)/.exec(input.text)?.[1] ?? 3_600)
    yield { type: 'text.delta', text: 'I work on it.' }
    for (let past = 0; past < seconds; past += 5) {
      const id = `step-${++steps}`
      yield { type: 'tool.started', id, kind: 'command', title: 'pnpm test' }
      await turn.wait(5_000)
      yield { type: 'tool.finished', id, ok: true }
    }
    working.delete(input.cwd)
    yield { type: 'text.delta', text: '\n\nIt is done.' }
  }

  return {
    ...echo,
    async check(account) {
      const limit = { period: 'week' as const, model: null, usedPercent: 20, minutes: 10_080 }
      const limits = [{ ...limit, resetsAt: Date.now() + 5 * 24 * 60 * 60_000 }]
      return { ...(await echo.check(account, null)), limits, limitsAt: Date.now(), models: MODELS }
    },
    run(input) {
      if (input.onlyHub) return plays(bot, input)
      const asked = input.text.replace(/^(\([\s\S]*?\)\n\n)+/, '')
      return asked.startsWith('Works') || working.has(input.cwd) ? plays(works, input) : echo.run(input)
    },
  }
}
