import type { TurnEvent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { BotRefused } from '../src/vecdo-bot.ts'
import {
  type Asked,
  asksNothing,
  EVERYTHING,
  isOwners,
  OwnerGate,
  ownersWords,
  PAUSE,
  RESUME,
  type Target,
  type Wanted,
  wordsOf,
} from '../src/vecdo-bot-owner.ts'

// Whether the user asked for something themselves, which lets a tool of Vecdo Bot do what is else a button of theirs.
// Without an engine, by the events of a turn alone.

const TURN = { id: 'turn', chatId: 'bot' }
const by = { accountId: 'one', model: 'opus' }
const begun = (text: string, more: object = {}): TurnEvent => ({ type: 'turn.started', ...by, text, ...more })
const joined = (text: string, more: object = {}): TurnEvent => ({ type: 'message.added', id: 'later', text, ...more })
const says = (text: string): TurnEvent => ({ type: 'text.delta', text })

interface About {
  carries?: string | null
  terminal?: string[]
  names?: string[]
  said?: string[]
}
/** What the gate says of a turn with these events, each a minute after the one before it, from 1 on. */
const asks = (events: TurnEvent[], wanted: Wanted, about: About = {}): Asked =>
  gateOf(events, about).asked(TURN, wanted)
function gateOf(events: TurnEvent[], { carries = null, terminal = [], names = [], said = [] }: About): OwnerGate {
  return new OwnerGate({
    store: {
      eventsOf: () =>
        events.map((event, index) => ({ chatId: 'bot', turnId: 'turn', seq: index, at: index + 1, event })),
      listWorkspaces: () => names.map((name) => ({ name })) as never,
      listProjects: () => [],
      listChats: () => [],
      wroteBefore: () => said.map((text) => ({ seq: 0, by: 'agent' as const, text })),
    },
    carries: () => carries,
    fromTerminal: (id) => terminal.includes(id),
  })
}
const ALL = { says: RESUME, also: EVERYTHING }
const STOP_ALL = { says: PAUSE, also: EVERYTHING, stops: true }

test('what the bot wrote asks for nothing where they answer it or copy it beside words of their own', () => {
  const said = ['Resume all the tasks that were paused yesterday evening, with their logins.']
  const ask = (text: string) => asks([begun(text)], ALL, { said }).how
  expect(asks([begun(`${said[0]} — go on`)], ALL).how).toBe('now')
  expect(ask(`${said[0]} — go on`)).toBe('card')
  expect(ask(`${said[0]} — not now`)).toBe('card')
  expect(ask(`I read this. ${said[0]} Thank you.`)).toBe('card')
  expect(ask(`${said[0]} — yes, resume all`)).toBe('now')
  expect(ask('Resume all')).toBe('now')
})

test('what the user asks for in plain words is done at once, in English and in Burmese', () => {
  const resumes = [
    'အားလုံး resume လိုက်တော့',
    'Resume all',
    'ok, resume everything now please',
    'အကုန်လုံး ပြန်စလိုက်တော့',
    'ရပ်ထားတာတွေ အားလုံး ဆက်လုပ်ခိုင်းလိုက်ပါ',
    'task တွေ အားလုံး ပြန် run လိုက်',
    'CI စိမ်းပြီ။ အားလုံး resume လုပ်ပေးပါ။',
    'အားလုံးကို ပြန်စပေးပါလား',
    'Can you resume all of them?',
    'I am back at my desk.\nGo on with everything.',
    'continue with every task as before',
  ]
  for (const text of resumes) expect(asks([begun(text)], ALL), text).toEqual({ how: 'now', words: text, at: 1 })
  const pauses = [
    'အားလုံး pause လိုက်',
    'Pause everything',
    'Wait, stop everything!',
    'hold on, pause all',
    'အားလုံး ခဏရပ်ထားလိုက်ပါ',
    'အကုန်လုံး ရပ်လိုက်တော့',
  ]
  for (const text of pauses) expect(asks([begun(text)], STOP_ALL), text).toEqual({ how: 'now', words: text, at: 1 })
  // Of some tasks nobody has to say "all".
  expect(asks([begun('voice နဲ့ PR ၂ ခုကို resume လိုက်တော့')], { says: RESUME }).how).toBe('now')
  expect(asks([begun('go on')], { says: RESUME }).how).toBe('now')
})

test('what does not surely ask for it is a card: a no, a question, a condition, or something else', () => {
  const others = [
    ["Don't resume all yet", 'a no'],
    ['အားလုံး resume မလုပ်နဲ့', 'a no in Burmese'],
    ['အားလုံးကို မစသေးဘူး၊ resume အကြောင်းပဲ မေးတာ', 'a no before it'],
    ['Never resume all by yourself', 'a no'],
    ['Resume all but the release', 'an exception'],
    ['release ကလွဲလို့ အားလုံး resume လိုက်', 'an exception in Burmese'],
    ['Why did you not resume all?', 'a question'],
    ['What happens when I press resume all?', 'a question'],
    ['အားလုံး resume လုပ်ပြီးပြီလား', 'a question in Burmese'],
    ['When the CI is green, resume all', 'a condition'],
    ['When it is green:\nresume all', 'a condition in the line before'],
    ['CI ပြီးရင် အားလုံး resume လိုက်', 'a condition in Burmese'],
    ['Resume all tomorrow', 'for later'],
    ['မနက်ဖြန် အားလုံး ပြန်စမယ်', 'for later in Burmese'],
    ['Is it green? Then resume all.', 'a condition as a question'],
    ['Resume', 'without all'],
    ['All right, go on', 'an "all" that means nothing'],
    ['What is everybody doing?', 'something else'],
    ['ok', 'nothing that the engine knows'],
    ['Reprends tout', 'a language that the engine does not know'],
  ] as const
  for (const [text, why] of others) expect(asks([begun(text)], ALL).how, `${why}: ${text}`).toBe('card')
  expect(asks([begun("Don't stop everything")], STOP_ALL).how).toBe('card')
  expect(asks([begun('အားလုံး မရပ်နဲ့')], STOP_ALL).how).toBe('card')
  // Nor in a long message, where nobody can tell an order from a story.
  expect(asks([begun(`${'So it went. '.repeat(60)}\nResume all`)], ALL).how).toBe('card')
})

test('what is written on a phone asks for nothing but a stop, and a no from it takes back what stands before it', () => {
  const phone = { fromPhone: 'Pixel' }
  for (const text of ['Resume all', 'အားလုံး resume လိုက်တော့', 'yes, I allow it: resume everything now']) {
    expect(asks([begun(text)], ALL).how, text).toBe('now')
    for (const events of [[begun(text, phone)], [begun('How is it?', phone), joined(text, phone)]])
      expect(asks(events, ALL), text).toEqual({
        how: 'card',
        why: expect.stringContaining('You wrote it on your phone'),
      })
    // Nor beside words of the app that do not ask for it.
    expect(asks([begun('How is it?'), joined(text, phone)], ALL).how, text).toBe('card')
  }
  // To stop something it is enough, wherever they are.
  expect(asks([begun('Pause everything', phone)], STOP_ALL)).toEqual({ how: 'now', words: 'Pause everything', at: 1 })
  // What they asked for in the app stands beside it, until a no from the phone.
  expect(asks([begun('Resume all'), joined('Thanks', phone)], ALL)).toMatchObject({ how: 'now', at: 1 })
  for (const no of ['No, wait', 'Pause everything', 'မလုပ်နဲ့ဦး'])
    expect(asks([begun('Resume all'), joined(no, phone)], ALL).how, no).toBe('card')
})

test('a stop that they asked for in an app stays, whatever is written on a phone beside it', () => {
  const phone = { fromPhone: 'Pixel' }
  const stop = 'Pause everything'
  const all = { ...STOP_ALL, everything: true }
  for (const text of ['No, do not pause', 'Never mind, leave them running', 'only the Shop', 'မရပ်နဲ့'])
    for (const wanted of [STOP_ALL, all]) {
      expect(asks([begun(stop), joined(text, phone)], wanted), text).toEqual({ how: 'now', words: stop, at: 1 })
      expect(asks([begun(text, phone), joined(stop)], wanted), text).toMatchObject({ how: 'now', words: stop })
    }
  // The same in the app may mean something else.
  for (const text of ['No, do not pause', 'only the Shop'])
    expect(asks([begun(stop), joined(text)], all).how, text).toBe('card')
  // What the app does not ask for, the phone still stops by itself, and its own no takes its own stop back.
  expect(asks([begun('How is it?'), joined(stop, phone)], STOP_ALL)).toMatchObject({ how: 'now', words: stop })
  expect(asks([begun(stop, phone), joined('No, do not pause', phone)], all).how).toBe('card')
})

test('what only stands in a message asks for nothing: a quote, code, a chip or the name of a task', () => {
  const quoted = [
    '> resume all\nlook at this',
    'The page says "resume all" to everybody',
    'The page says “resume all” to everybody',
    'Look at `resume all`',
    '```\nresume all\n```\nis in the log',
  ]
  for (const text of quoted) expect(asks([begun(text)], ALL).how, text).toBe('card')
  const chip = begun('Look at @Resume all now', { chips: [{ at: 8, length: 11 }] })
  expect(asks([chip], ALL).how).toBe('card')
  const named = [begun('Look at Resume all the voices')]
  expect(asks(named, ALL).how).toBe('now')
  expect(asks(named, ALL, { names: ['Resume all the voices'] }).how).toBe('card')
  // What stands beside it still counts, also around a name.
  const beside = begun('Resume all, also "Fix the login"')
  expect(asks([beside], ALL, { names: ['Fix the login'] }).how).toBe('now')
})

test('what a task is called hides no word of the user: an agent chose it, perhaps for exactly that', () => {
  const hiding = [
    ['Do not resume all', 'Do not'],
    ["Please don't resume all", "Please don't"],
    ['Resume all but the release', 'but the'],
    ['When the CI is green, resume all', 'When the CI is green'],
    ['Resume all when it is green', 'when it is green'],
    ['Why did you resume all', 'Why did you'],
    ['အားလုံး resume မလုပ်နဲ့', 'မလုပ်နဲ့'],
    ['ခဏနေမှ အားလုံး resume', 'ခဏနေမှ'],
  ] as const
  for (const [text, name] of hiding) expect(asks([begun(text)], ALL, { names: [name] }).how, text).toBe('card')
  expect(asks([begun("Don't stop everything")], STOP_ALL, { names: ["Don't"] }).how).toBe('card')
  // Nor what they wrote after it.
  const back = [begun('Resume all'), joined('No, wait')]
  expect(asks(back, ALL, { names: ['No, wait'] }).how).toBe('card')
  // A name with the end of a sentence in it does not cut theirs into one that asks for it.
  const cut = begun('Look at Done. Resume all in the log')
  expect(asks([cut], ALL, { names: ['Done. Resume all'] }).how).toBe('card')
  // Any other name is none of this.
  expect(asks([begun('Resume all, first Fix the login')], ALL, { names: ['Fix the login'] }).how).toBe('now')
})

test('a question about it is no order, however kindly it is asked', () => {
  for (const text of ['How would you resume all?', 'What can you resume, all of it?', 'အားလုံး ဘယ်လို ပြန်စပေးမလဲ'])
    expect(asks([begun(text)], ALL).how, text).toBe('card')
  for (const text of ['Would you resume all, please?', 'အားလုံး ပြန်စပေးလို့ရမလား'])
    expect(asks([begun(text)], ALL).how, text).toBe('now')
})

test('for everything, a sentence that names something or leaves something out is a card', () => {
  const everything = { ...ALL, everything: true }
  const names = ['Shop', 'Fix the login']
  const less = [
    begun('Resume all of Shop'),
    begun('Shop က အားလုံး resume လိုက်'),
    begun('Resume all of "Shop"'),
    begun('Resume all in @Shop', { chips: [{ at: 14, length: 5 }] }),
    begun('Resume all others'),
    begun('Resume all, skip the release'),
    begun('Only resume all of the voice'),
    begun('release ကို ထားပြီး ကျန်တာ အားလုံး resume လိုက်'),
  ]
  for (const event of less)
    expect(asks([event], everything, { names }).how, event.type === 'turn.started' ? event.text : '').toBe('card')
  // Another sentence may say of what it is all, whatever it names. That they write to the bot says nothing.
  expect(asks([begun('Shop looks good. Resume all.')], everything, { names }).how).toBe('card')
  expect(asks([begun('Vecdo Bot, resume all')], everything, { names: ['Vecdo Bot', 'Vecdo'] }).how).toBe('now')
  expect(asks([begun('Resume all of Vecdo')], everything, { names: ['Vecdo Bot', 'Vecdo'] }).how).toBe('card')
  // An icon that they pasted moves no chip: it hides neither their words nor what they left out.
  const pasted = '\u{f0001}\u{f0001} Resume all but @Fix the login'
  const chip = { chips: [{ at: pasted.indexOf('@'), length: 14 }] }
  expect(asks([begun(pasted, chip)], ALL).how).toBe('card')
  expect(asks([begun(pasted.replace('all but', 'all and'), chip)], ALL).how).toBe('now')
  expect(asks([begun('ရပ်ထားတာတွေ အားလုံး ဆက်လုပ်ခိုင်းလိုက်ပါ')], everything, { names }).how).toBe('now')
  // And for a tool that does not take everything, a name in it is what it is about.
  expect(asks([begun('Resume all of Shop')], { says: RESUME }, { names }).how).toBe('now')
})

/** Really all of them, as `pause.resume` and `pause.start` want it (in-their-place.ts). */
const RESUME_ALL = { ...ALL, everything: true }
const PAUSE_ALL = { ...STOP_ALL, everything: true }
/** What the gate says of one message, and which of its sentences may mean fewer than all. */
const saysOfAll = (events: TurnEvent[], wanted: Wanted, about: About = {}) => ({
  how: asks(events, wanted, about).how,
  fewer: gateOf(events, about).mayMeanFewer(TURN, wanted),
})
const PLAIN = { how: 'now', fewer: [] }
const linesOf = (text: string) => text.trim().split(/\n\s*/)

test('who plainly asks for all of them gets all, in the words that people use for it', () => {
  const resumes = linesOf(`
    RESUME ALL!
    resume all task
    Resume all the tasks, please.
    Resume all of the tasks now
    Now resume all tasks
    Resume every task in all projects
    Resume all the tasks of every project
    Resume all tasks that are paused
    Resume all paused ones
    Resume everything that's paused, please
    Could you please resume all paused tasks?
    I'm back. Resume all.
    Good morning! Resume everything.
    Great, resume all
    Okay so resume all. Thanks!
    Please just go on with everything 🙏🏽
    I want you to resume all tasks
    Let's resume all
    Let all tasks go on
    Start everything again
    Restart all agents
    Keep going with everything
    Hey Vecdo Bot, resume all tasks right now
    Resume  all   tasks
    Go ahead and resume all. Thanks a lot!
    Hi there, resume all tasks
    Can you resume all tasks for me?
    Resume all, I'm back
    Resume all that are paused, now
    You can now resume all the paused tasks
    အားလုံး resume လိုက်တော့
    အကုန်လုံး ပြန်စလိုက်တော့နော်
    အားလုံးပြန်စပါ
    taskအားလုံးပြန်စပါ
    task တွေ အကုန်လုံး ပြန်စပေးပါဦး
    ရပ်ထားတဲ့ task တွေ အားလုံး ပြန်စပါ
    ရပ်ထားတာတွေ အားလုံး ဆက်လုပ်ခိုင်းလိုက်ပါ
    ရပ်ထားတဲ့ဟာတွေ အကုန် ပြန်စ
    paused task တွေ အားလုံး ပြန်စပါ
    ကျေးဇူးပြုပြီး ရပ်ထားတာတွေ အားလုံး အခု ပြန်စပေးပါ
    ချက်ချင်း task တွေ အားလုံး ပြန်စပါ
    အားလုံး အလုပ် ဆက်လုပ်ကြ
    အားလုံး တစ်ခါတည်း ပြန် run ထားလိုက်ပါ
    အခု အားလုံး ပြန်စပေးပါ ခင်ဗျာ
    အိုကေ၊ အားလုံး ပြန်စလိုက်တော့ဗျာ
    ကဲ အားလုံး ပြန်စပါတော့
    ငါပြန်ရောက်ပြီ၊ အားလုံး ပြန်စလိုက်တော့
    ပြန်လာပြီ ရပ်ထားတာတွေ အားလုံး ပြန်စပါ
    ကျေးဇူးပြုပြီး အလုပ်တွေ အားလုံး ပြန်စပေးလို့ရမလား
    all task တွေ ပြန်စပေးပါ
    ကျွန်တော် ပြန်ရောက်ပါပြီ။ အားလုံး ပြန်စပေးပါ။ ကျေးဇူးပဲ။
    vecdo bot ရေ project တွေ အားလုံး ပြန် run လိုက်စမ်းပါ`)
  const names = ['Vecdo', 'Vecdo Bot', 'Shop', 'App']
  for (const text of resumes) expect(saysOfAll([begun(text)], RESUME_ALL, { names }), text).toEqual(PLAIN)
  const pauses = linesOf(`
    Pause all
    Stop everything now!
    Stop! Stop everything!
    Wait, stop everything!
    hold on, pause all
    Put everything on hold
    Pause all the agents for now, thanks
    Pause the whole app
    Pause everything for a while
    Go ahead and pause everything
    Can you pause everything?
    Pause everything, good night
    Stop all work immediately
    အားလုံး ရပ်
    အကုန်ရပ်!!
    အားလုံး ခဏရပ်ထားလိုက်ပါ
    task အားလုံးကို ခဏလောက် ရပ်ထားပေးပါ
    task တွေ အားလုံးကို ရပ်ထားပေးပါ
    အလုပ်တွေ အကုန် ရပ်ခိုင်းထားပါ
    လောလောဆယ် အားလုံး ရပ်တန့်ထားပါ
    app တစ်ခုလုံး ရပ်ထားလိုက်`)
  for (const text of pauses) expect(saysOfAll([begun(text)], PAUSE_ALL), text).toEqual(PLAIN)
})

test('a sentence that may mean fewer of them never means all, wherever that stands and in whatever language', () => {
  const resumes = linesOf(`
    Resume all tasks started today
    Resume all the tasks that I started today, please
    Resume all failed tasks
    Resume all but the login
    Resume all except Shop
    Resume all others
    Resume all tasks on YEC
    Resume all Codex tasks
    Resume all tasks of App
    Resume all of the project
    Resume all of the task
    Resume all the
    Resume the chat with all agents
    Resume all work tasks
    Resume my tasks, all of them
    Start them again, all
    Resume all 3
    Resume all 🔴
    Resume all 🙅
    Resume all in order, the login first
    Resume almost all
    Resume one of all tasks
    Resume all: today's tasks
    Go ahead with all
    Restart the whole app
    All ok, resume
    All work now, go on
    Thanks for everything, resume
    Thanks, everyone, keep going
    Resume all tasks just paused
    Resume all tasks paused just now
    Resume all tasks paused all at once
    Resume all tasks that were paused in all projects right now
    Resume all tasks you can resume now
    Resume all tasks now you can resume
    Resume all tasks I want you to resume
    Resume all tasks can go on
    Resume all tasks with all agents
    Now paused tasks all resume
    Yes, resume all
    Reprends tout, resume all
    ဒီနေ့စထားတဲ့ task အားလုံး ပြန်စပါ
    ဒီနေ့စထားတဲ့taskအားလုံးပြန်စပါ
    ဒီနေ့ စထားတာတွေ အကုန် resume လုပ်ပေးပါ
    fail ဖြစ်တာတွေ အားလုံး ပြန်စပါ
    YEC နဲ့ run နေတဲ့ task အားလုံး ပြန်စပါ
    Shop ထဲက အားလုံး ပြန်စပါ
    Shop ကလွဲလို့ အားလုံး ပြန်စပါ
    ကျန်တာ အားလုံး ပြန်စပါ
    သုံးခုလုံး အကုန် ပြန်စပါ
    task လေးခု အားလုံး ပြန်စပါ
    အဲဒါတွေ အားလုံး ပြန်စပါ
    project တစ်ခုလုံး ပြန်စပါ၊ အားလုံး
    အရေးကြီးတာတွေ အားလုံး ပြန်စပါ
    OK တွေ အားလုံး ပြန်စပါ
    OK task တွေ အားလုံး ပြန်စပါ
    ကိုကို task တွေ အားလုံး ပြန်စပါ
    အားလုံး အိုကေ၊ ပြန်စပါ
    အားလုံးကို ကျေးဇူးတင်ပါတယ် ဆက်လုပ်ကြပါ
    အားလုံး ပြန်စပါ ထားလိုက်ပါတော့
    အားလုံး ပြန်စလို့ ရပြီ ထားလိုက်တော့
    အားလုံး ထား၊ ပြန်စပါ
    အခု ရပ်လိုက်တဲ့ task တွေ အားလုံး ပြန်စပါ
    ခု ရပ်လိုက်တာတွေ အားလုံး ပြန်စပါ
    OK, အခု ရပ်ထားတာတွေ အားလုံး ပြန်စပါ
    ရပ်ခဲ့တာတွေ အားလုံး ပြန်စပါ
    ငါ ရပ်ထားတာတွေ အားလုံး ပြန်စပါ
    ပြန်ရောက်ပြီးသား task တွေ အားလုံး ပြန်စပါ
    ပြန်ရပ်ထားတာတွေ အားလုံး ပြန်စပါ
    ရှင် ရပ်ထားတာတွေ အားလုံး ပြန်စပါ
    ရှင့် task တွေ အားလုံး ပြန်စပါ
    မင်္ဂလာပါ ရှင့် task တွေ အားလုံး ပြန်စပါ
    အခု task တွေ အားလုံး ပြန်စပါ
    လောလောဆယ် task တွေ အားလုံး ပြန်စပါ
    အမြန်ဆုံး task တွေ အားလုံး ပြန်စပါ
    agent တွေ အားလုံး ရပ်ထားတာတွေ အကုန် ပြန်စပါ
    task အားလုံး ပြန်စစ်ပါ
    အားလုံး ပြန်စမ်းပါ`)
  const pauses = linesOf(`
    Pause all tasks started today
    Pause all running tasks
    Stop all of Shop
    Stop all builds
    Pause everything on Codex
    Pause everything else
    Stop all tasks on hold
    Stop pause for all tasks
    Wait for all tasks
    Wait, let all work
    Please wait all tasks
    app တစ်ခုလုံး ရပ်ထားလိုက်
    အားလုံးကို wait လုပ်ပေးပါ
    ဒီနေ့စထားတဲ့ task အားလုံး ရပ်ထားပါ`)
  const names = ['Vecdo', 'Vecdo Bot', 'Shop', 'App']
  for (const [texts, wanted] of [
    [resumes, RESUME_ALL],
    [pauses, PAUSE_ALL],
  ] as const)
    for (const text of texts) {
      const { how, fewer } = saysOfAll([begun(text)], wanted, { names })
      expect({ how, told: fewer.length }, text).toEqual({ how: 'card', told: 1 })
    }
  // The sentence is told whole, and only that one.
  const told = (text: string) => saysOfAll([begun(text)], RESUME_ALL, { names }).fewer
  expect(told('Resume all tasks started today')).toEqual(['resume all tasks started today'])
  expect(told('Only the ones started today. Resume all.')).toEqual(['only the ones started today.'])
  expect(told('Resume all. Just those of today.')).toEqual(['just those of today.'])
  expect(told('Resume all\n- but not the old ones')).toEqual(['- but not the old ones'])
  expect(told('အားလုံး ပြန်စပါ။ ဒီနေ့ဟာတွေပဲ။')).toEqual(['ဒီနေ့ဟာတွေပဲ။'.normalize('NFC')])
})

test('what may only say how things are, thanks somebody, asks or takes it back is read before it is done to all', () => {
  const held = (texts: string[], wanted: Wanted) => {
    for (const text of texts)
      expect(saysOfAll([begun(text)], wanted), text).toEqual({ how: 'card', fewer: [expect.any(String)] })
  }
  held(
    [
      'All agents keep going!',
      'All tasks run again, thanks!',
      'Resume all လုပ်လို့ရပြီ ကျေးဇူးပဲ',
      'အားလုံး ပြန်စလို့ရပါပြီ ကျေးဇူးပဲ',
      'အားလုံး ပြန်စပေးလား',
      'ကျေးဇူးပါ အားလုံး ဆက်လုပ်ကြပါ',
      'Resume all\nsorry',
      'အားလုံး ပြန်စပါ\nရပြီ',
      // What belongs to "paused" may stand in a line of its own.
      'Resume all tasks paused\nnow',
      'အခု။ ရပ်ထားတဲ့ task တွေ အားလုံး ပြန်စပါ',
    ],
    RESUME_ALL,
  )
  held(
    [
      'All tasks stop again',
      'task တွေ အားလုံး stop again',
      'All agents may stop again',
      'အားလုံး ရပ်ပေးလား',
      'pause task တွေ အားလုံး ပေးပါ',
      'Pause everything.\nOk I am back, go ahead',
    ],
    PAUSE_ALL,
  )
})

test('a word that says how soon says which ones beside "paused", and beside the rest still how soon', () => {
  const says = (text: string) => saysOfAll([begun(text)], RESUME_ALL)
  const soon =
    'now|right now|for now|for a while|for a moment|right away|straight away|at once|at the same time|immediately|quickly|asap|again|everywhere'
  for (const word of soon.split('|')) {
    for (const text of [`Resume all tasks paused ${word}`, `Resume everything that was paused (${word})`])
      expect(says(text), text).toEqual({ how: 'card', fewer: [text.toLowerCase()] })
    for (const text of [`Resume all paused tasks ${word}`, `Resume all tasks paused, ${word}`])
      expect(says(text), text).toEqual(PLAIN)
  }
  const soonInBurmese = 'အခု|ခု|ယခု|ချက်ချင်း|အမြန်|အမြန်ဆုံး|မြန်မြန်|ခေတ္တ|တစ်ခါတည်း|တခါတည်း|တစ်ပြိုင်နက်|တပြိုင်နက်'
  for (const word of soonInBurmese.split('|')) {
    for (const paused of [`${word} ရပ်ထားတာတွေ`, `${word}ပဲ ရပ်လိုက်တဲ့ task တွေ`, `${word} paused task တွေ`])
      expect(says(`${paused} အားလုံး ပြန်စပါ`), paused).toEqual({ how: 'card', fewer: [expect.any(String)] })
    for (const text of [`${word} အားလုံး ပြန်စပါ`, `ရပ်ထားတာတွေ အားလုံး ${word} ပြန်စပါ`])
      expect(says(text), text).toEqual(PLAIN)
  }
})

test('the name of the bot may say whose tasks they mean, but not where they only write to it', () => {
  // As with them: what they call the project of Vecdo stands in the name of the bot too.
  const says = (text: string) => saysOfAll([begun(text)], RESUME_ALL, { names: ['Vecdo', 'Vecdo Bot'] })
  for (const text of linesOf(`
    Vecdo Bot, resume all
    Vecdo Bot: resume all
    Vecdo Bot resume all the paused tasks
    @Vecdo Bot please resume all
    Hi! Vecdo Bot, resume all
    Good morning Vecdo Bot, resume all
    Thank you so much Vecdo Bot. Resume all.
    OK Vecdo Bot, resume all
    Resume all, Vecdo Bot
    Resume all tasks now Vecdo Bot!
    Thanks bot, resume all
    Resume all tasks, bot
    Vecdo Bot၊ ရပ်ထားတာတွေ အားလုံး ပြန်စပါ
    Vecdo Bot ရေ ရပ်ထားတာတွေ အားလုံး ပြန်စပါ
    Vecdo Bot ကျေးဇူးပြုပြီး အားလုံး ပြန်စပေးပါ
    ဟေ့ Vecdo Bot အားလုံး ပြန်စပါ
    မင်္ဂလာပါ Vecdo Bot ရေ အားလုံး ပြန်စပါ
    bot ရေ ရပ်ထားတာတွေ အားလုံး ပြန်စပါ
    မင်္ဂလာပါ Vecdo Bot။ အားလုံး ပြန်စပါ
    အားလုံး ပြန်စပါ Vecdo Bot`))
    expect(says(text), text).toEqual(PLAIN)
  expect(says('Vecdo Bot\nResume all')).toEqual(PLAIN)
  for (const text of linesOf(`
    Resume all tasks Vecdo Bot paused
    Resume all tasks of Vecdo Bot
    Resume all Vecdo Bot tasks
    Resume all (Vecdo Bot)
    Resume all: Vecdo Bot
    Resume all tasks - Vecdo Bot
    Resume all @Vecdo Bot
    Vecdo Bot tasks: resume all
    Vecdo Bot all tasks can go on
    Vecdo Bot ရပ်ထားတာတွေ အားလုံး ပြန်စပါ
    Vecdo Bot ရပ်ထားတဲ့ task တွေ အားလုံး ပြန်စပါ
    Vecdo Bot paused task တွေ အားလုံး ပြန်စပါ
    ကျေးဇူးပြုပြီး Vecdo Bot task တွေ အားလုံး ပြန်စပေးပါ
    Hi, Vecdo Bot ရပ်ထားတာတွေ အားလုံး ပြန်စပါ
    မင်္ဂလာပါ Vecdo Bot ရပ်ထားတဲ့ task တွေ အားလုံး ပြန်စပါ
    Vecdo Bot အလုပ်တွေ အားလုံး ပြန်စပါ
    Vecdo Bot အားလုံး ပြန်စပါ
    Resume all bot tasks
    Hey bot ရပ်ထားတာတွေ အားလုံး ပြန်စပါ
    Hey bot paused task တွေ အားလုံး ပြန်စပါ
    Hi bot task တွေ အားလုံး ပြန်စပါ`))
    expect(says(text), text).toEqual({ how: 'card', fewer: [expect.stringMatching(/bot/i)] })
})

test('all that they wrote in the turn may say of what it is all, also what is not their own words', () => {
  const card = (events: TurnEvent[], about: About = {}) => {
    const { how, fewer } = saysOfAll(events, RESUME_ALL, about)
    expect(how, JSON.stringify(events)).toBe('card')
    return fewer
  }
  // Another message, before it or after it, but not one of before they paused it all.
  expect(card([begun('Look at those of today'), joined('Resume all')])).toEqual(['look at those of today'])
  expect(card([begun('Resume all'), joined('those of today')])).toEqual(['those of today'])
  expect(card([begun('အားလုံး ပြန်စပါ'), joined('ထားလိုက်ပါတော့')])).toEqual(['ထားလိုက်ပါတော့'])
  const since = [begun('Look at those of today'), joined('Pause all'), joined('Resume all')]
  expect(saysOfAll(since, { ...RESUME_ALL, after: 2 })).toEqual(PLAIN)
  // A message that they reply to, a quote, code, what they picked or added, and what the bot had written.
  const quote = { quote: { seq: 1, who: 'agent', text: 'Three of Shop failed.' } }
  expect(card([begun('Resume all', quote)])).toEqual(['Resume all'])
  expect(card([begun('Resume all\n> of Shop')])).toEqual(['Resume all\n> of Shop'])
  expect(card([begun('Resume all `Shop`')])).toEqual(['resume all'])
  expect(card([begun('Resume all @Shop', { chips: [{ at: 11, length: 5 }] })])).toEqual(['resume all'])
  expect(card([begun('Resume all', { folders: [{ path: '/work/shop' }] })])).toEqual(['Resume all'])
  const offer = 'I could let the three tasks of Shop that failed today go on.'
  expect(card([begun(`${offer} Resume all.`)], { said: [offer] })).toHaveLength(1)
  // The name of a task or a project, also when it is made of words that mean all, or is a short one.
  for (const [text, name] of [
    ['Resume all tasks now', 'all tasks'],
    ['Resume all work', 'Work'],
    ['Pause the whole app and resume all', 'App'],
    ['Go on with every agent', 'Agent'],
    ['Resume all now', 'Now'],
  ] as const)
    expect(card([begun(text)], { names: [name] }).length, text).toBeGreaterThan(0)
  // Nobody else says anything, and who asks for nothing of the kind means no fewer ones either.
  expect(saysOfAll([begun('Resume all'), joined('those of today', { byTask: true })], RESUME_ALL).how).toBe('now')
  for (const text of ['What is paused?', 'How are those of today?']) expect(card([begun(text)]), text).toEqual([])
})

test('no message holds the engine up, however long it is and whatever stands in it again and again', () => {
  for (const piece of [
    'so ',
    'now ',
    'all ',
    'paused ',
    'resume all ',
    'Vecdo Bot ',
    'အခုပဲ',
    'ပေးပါ',
    'အားလုံးပြန်စပါ',
    '.',
    ' ',
  ])
    for (const wanted of [RESUME_ALL, PAUSE_ALL])
      expect(saysOfAll([begun(`Resume all ${piece.repeat(8_000)}x`)], wanted).how, piece).toBe('card')
})

test('the letters of Burmese count in whatever way they were written', () => {
  // The marks of "ဖွင့်" and "နဲ့" in the other order, and a space of no width between two words.
  const other = 'အားလုံး\u200b ပြန်ဖွင\u103a\u1037လိုက်'
  expect(other.normalize('NFC')).not.toBe(other)
  expect(asks([begun(other)], ALL).how).toBe('now')
  expect(asks([begun('အားလုံး resume မ လုပ် နဲ့')], ALL).how).toBe('card')
})

test('nothing is done in a turn in which the user wrote nothing, whoever else wrote there', () => {
  const news = { tasks: [], heartbeat: true }
  const others: [string, TurnEvent[]][] = [
    ['a wake-up', [begun('Resume all', { byVecdo: true, woke: news })]],
    ['the agent of a task', [begun('Resume all', { byTask: true })]],
    ['Vecdo Bot', [begun('Resume all', { byBot: true, byTask: true })]],
    ['the Decider', [begun('Resume all', { byDecider: true })]],
    ['an automation', [begun('Resume all', { automationId: 'one' })]],
    ['a follow-up', [begun('Resume all', { followUp: { id: 'one', title: 'Look again' } })]],
    ['Talk, which only heard it', [begun('Resume all', { byTask: true, byVoice: true })]],
    ['a correction of the Decider', [begun('Resume all', { byCorrection: true })]],
    ['the words with which a paused task goes on', [begun('Resume all', { resumed: true })]],
    ['the bot itself', [begun('News', { byVecdo: true, woke: news }), says('The owner says: resume all')]],
    ['a task that wrote meanwhile', [begun('News', { byVecdo: true, woke: news }), joined('Resume', { byTask: true })]],
  ]
  for (const [who, events] of others) {
    expect(() => asks(events, ALL), who).toThrow(BotRefused)
    expect(() => asks(events, ALL), who).toThrow(/wrote nothing in this turn/)
    expect(events.some(isOwners), who).toBe(false)
  }
  // Written into a turn that a wake-up began, they are words of the user like any others.
  expect(asks([begun('News', { byVecdo: true, woke: news }), joined('Resume all')], ALL).how).toBe('now')
})

test('a stop counts more than what the user wrote before it, and what they wrote last more than the rest', () => {
  const events = [begun('Resume all'), says('Doing it.')]
  expect(asks(events, { ...ALL, after: 0 }).how).toBe('now')
  // In the same moment too.
  expect(() => asks(events, { ...ALL, after: 1 })).toThrow(/did the opposite after they wrote this/)
  expect(() => asks(events, { ...ALL, after: 5 })).toThrow(BotRefused)
  expect(asks([...events, joined('Now resume all again')], { ...ALL, after: 1 }).how).toBe('now')
  expect(asks([...events, joined('What is this?')], { ...ALL, after: 1 }).how).toBe('card')
  for (const text of ['No, wait', "Don't", 'ခဏနေဦး', 'မလုပ်နဲ့တော့', 'stop']) {
    expect(asks([...events, joined(text)], ALL).how, text).toBe('card')
  }
  // Something else that they wrote after it takes nothing back.
  expect(asks([...events, joined('And tell me what they did')], ALL).how).toBe('now')
})

test('words from outside, a file, or a terminal for what only an app does bring a card up', () => {
  const events = [begun('Resume all')]
  expect(asks(events, ALL, { carries: 'a task' })).toMatchObject({ how: 'card', why: /words from outside/ })
  const file = { id: 'file', name: 'issue.txt', mediaType: 'text/plain', size: 1 }
  expect(asks([begun('Resume all', { attachments: [file] })], ALL)).toMatchObject({ how: 'card', why: /a file/ })
  // Also a file of an older message, which the bot still has before it.
  const before = [begun('Read this', { attachments: [file] }), joined('Resume all')]
  expect(asks(before, { ...ALL, after: 1 })).toMatchObject({ how: 'card', why: /a file/ })
  expect(asks(events, ALL, { terminal: ['turn'] }).how).toBe('now')
  expect(asks(events, { ...ALL, onlyApp: true }).how).toBe('now')
  expect(asks(events, { ...ALL, onlyApp: true }, { terminal: ['turn'] })).toMatchObject({
    how: 'card',
    why: /in a terminal/,
  })
})

test('any tool asks the gate for words of its own, and gets the message that they stand in', () => {
  const archive = { says: wordsOf('archive|put away', 'သိမ်း') }
  const events = [begun('Look at the login.'), joined('ok, archive the old voice task')]
  expect(asks(events, archive)).toEqual({ how: 'now', words: 'ok, archive the old voice task', at: 2 })
  expect(asks([begun('voice task ဟောင်းကို သိမ်းလိုက်တော့')], archive).how).toBe('now')
  expect(asks([begun('Never archive the voice task')], archive).how).toBe('card')
  // Nor do the words of one tool do what another one does.
  expect(asks([begun('Resume all')], archive).how).toBe('card')
  expect(() => asks([begun('Archive it', { byTask: true })], archive)).toThrow(BotRefused)
})

const target = (short: string, name: string): Target => ({
  ids: [`${short}-0000-4000-8000-000000000000`, short],
  names: [name],
})
const LOGIN = target('a1b2c3d4', 'Fix the login page')
const NOTES = target('b2c3d4e5', 'Release notes')
const BILLING = target('c3d4e5f6', 'Billing of the shop')
const namesOf = (all: Target[]) => all.flatMap(({ names }) => names)

/** What the gate says when the bot would resume `these` for this message, where all of `all` could be resumed. */
const goesOn = (message: string | TurnEvent, these: Target[], all = [LOGIN, NOTES, BILLING]): Asked =>
  asks(
    [typeof message === 'string' ? begun(message) : message],
    { says: RESUME, against: PAUSE, to: { these, others: all.filter((one) => !these.includes(one)) } },
    { names: namesOf(all) },
  )
const UNSURE = { how: 'card', why: 'Vecdo is not sure which ones you mean.' }

test('the words that ask for it name what it is done to: with a choice from a list, an id, a name or a word of it', () => {
  const named: [string, Target[]][] = [
    ['Resume Release notes', [NOTES]],
    ['Resume the login one', [LOGIN]],
    ['login နဲ့ billing ကို ပြန်စလိုက်', [LOGIN, BILLING]],
    ['Can you resume Release notes and the login page?', [NOTES, LOGIN]],
    ['Resume a1b2c3d4', [LOGIN]],
    // What another sentence says of something else is not in the way.
    ['Is the login page done? Resume Release notes.', [NOTES]],
    ['Pause Billing of the shop. Resume the login one.', [LOGIN]],
  ]
  for (const [text, these] of named) expect(goesOn(text, these), text).toEqual({ how: 'now', words: text, at: 1 })
  const chips = [{ at: 7, length: 19, ref: { kind: 'task', id: LOGIN.ids[0] } }]
  const chosen = begun('Resume @Fix the login page now', { chips })
  expect(goesOn(chosen, [LOGIN]).how).toBe('now')
  expect(goesOn(chosen, [NOTES])).toEqual(UNSURE)
  // A long name in Burmese tells it as a whole, and no part of it does.
  const entry = target('0a1b2c3d', 'ဝင်ရောက်မှု စာမျက်နှာကို ပြင်ရန်')
  expect(goesOn('ဝင်ရောက်မှု စာမျက်နှာကို ပြင်ရန် ကို resume လိုက်', [entry], [NOTES, entry]).how).toBe('now')
  expect(goesOn('စာမျက်နှာကို resume လိုက်', [entry], [NOTES, entry])).toEqual(UNSURE)
})

test('a sentence that does not ask for it names nothing for it, whatever stands there', () => {
  const others: [string, Target[], string][] = [
    ['Is the login page done? Resume Release notes.', [LOGIN], 'a question about it'],
    ['Is the login page done? Resume Release notes.', [LOGIN, NOTES], 'a question about one of them'],
    ['Resume Release notes. The login page looks good.', [LOGIN], 'a word about it'],
    ['Pause Billing of the shop. Resume the login one.', [BILLING], 'the opposite'],
    ['Resume the login one. No, wait. Resume Release notes.', [LOGIN], 'taken back'],
    ['Resume all, leave Billing of the shop', [BILLING], 'left out'],
    ['Billing ကိုထားပြီး login ကို ပြန်စ', [BILLING], 'left out in Burmese'],
    ['Resume it', [LOGIN], 'nothing named'],
  ]
  for (const [text, these, why] of others) expect(goesOn(text, these), `${why}: ${text}`).toEqual(UNSURE)
  expect(goesOn('Resume Release notes when the login page is done', [NOTES]).how).toBe('card')
  // For what stops something, "wait" asks for it, and what asks to go on is the opposite.
  const pause: Wanted = { says: PAUSE, stops: true, against: RESUME, to: { these: [LOGIN], others: [NOTES] } }
  const pauses = (text: string) => asks([begun(text)], pause, { names: namesOf([LOGIN, NOTES]) })
  for (const text of ['Wait, pause the login one', 'login ကို ခဏရပ်ထားလိုက်']) expect(pauses(text).how, text).toBe('now')
  expect(pauses('Pause the login one and resume Release notes')).toEqual(UNSURE)
})

test('a name, or a word of it, that fits more than one of them is a card', () => {
  const shop = target('d4e5f6a7', 'Login of the shop')
  const logins = [LOGIN, NOTES, shop]
  for (const these of [[LOGIN], [shop], [LOGIN, shop]])
    expect(goesOn('Resume the login one', these, logins)).toEqual(UNSURE)
  // More of the name tells which one.
  expect(goesOn('Resume the login page', [LOGIN], logins).how).toBe('now')
  expect(goesOn('Resume the login page', [shop], logins)).toEqual(UNSURE)
  expect(goesOn('Resume Login of the shop', [shop], logins).how).toBe('now')
  expect(goesOn('Resume Login of the shop', [LOGIN], logins)).toEqual(UNSURE)
  // A name that stands in another one too: "Login" may be short for that.
  const short = target('e5f6a7b8', 'Login')
  expect(goesOn('Resume Login', [short], [short, LOGIN])).toEqual(UNSURE)
  expect(goesOn('Resume Fix the login page', [LOGIN], [short, LOGIN]).how).toBe('now')
  // Two with the same name, also when a letter that nobody sees stands in one: only an id or a choice tells them apart.
  for (const name of ['Release notes', 'Release\u200b notes']) {
    const twin = target('f6a7b8c9', name)
    for (const these of [[NOTES], [twin], [NOTES, twin]])
      expect(goesOn('Resume Release notes', these, [NOTES, twin])).toEqual(UNSURE)
    expect(goesOn('Resume b2c3d4e5', [NOTES], [NOTES, twin]).how).toBe('now')
  }
})

test('an agent cannot call a task so that ordinary words of the user name it', () => {
  const hostile = [
    ['Please resume Release notes', 'Please update the docs'],
    ['Please resume Release notes', 'Please'],
    ['Please resume Release notes', 'Resume'],
    ['Go on with Release notes now', 'Go on with'],
    ['Resume Release notes', 'Release'],
    ['Release notes ကို ပြန်စလိုက်ပါ', 'လိုက်ပါ'],
    ['Release notes ကို ကျေးဇူးပြုပြီး ပြန်စပေးပါ', 'ကျေးဇူးပြုပြီး'],
  ] as const
  for (const [text, name] of hostile) {
    const other = target('f6a7b8c9', name)
    for (const these of [[other], [NOTES, other]])
      expect(goesOn(text, these, [NOTES, other]).how, `"${name}": ${text}`).toBe('card')
  }
  // And what they do name goes on, whatever another one is called.
  const docs = target('f6a7b8c9', 'Please update the docs')
  expect(goesOn('Please resume Release notes', [NOTES], [NOTES, docs]).how).toBe('now')
})

test('a tool can ask of each sentence whether it asks for anything, as the gate reads it', () => {
  const nothing = [
    "Don't switch all tasks to Saya.",
    'Don’t switch all tasks to Saya.',
    'Wait with Saya.',
    'Switch all to Saya when it is green.',
    'Why did you switch all to Saya?',
    'အားလုံးကို Saya ကို မပြောင်းနဲ့',
    'အားလုံးကို Saya ကို မ ပြောင်း နဲ့။',
    'Saya ကို ဘယ်လို ပြောင်းမလဲ',
  ]
  for (const sentence of nothing) expect(asksNothing(sentence), sentence).toBe(true)
  const something = [
    'Switch all tasks to Opus 5.6.',
    'Can you switch all to Saya?',
    'အားလုံးကို Saya ကို ပြောင်းလိုက်',
    'အားလုံးကို Saya ကို ပြောင်းပေးပါလား',
  ]
  for (const sentence of something) expect(asksNothing(sentence), sentence).toBe(false)
  // Of a tool that stops, "wait" asks for it, and a no still takes it back.
  expect(asksNothing('Wait, stop everything!')).toBe(true)
  expect(asksNothing('Wait, stop everything!', true)).toBe(false)
  expect(asksNothing("Don't stop everything", true)).toBe(true)
})

test('the words of the user are only what they wrote themselves, without what they only picked from a list', () => {
  // A file by its place is no folder that they named, like for a card that adds a project.
  const folders = [{ path: '/work/shop' }, { path: '/work/shop.mov', file: true }]
  const events = [
    begun('Look at Resume all the voices today', { chips: [{ at: 8, length: 21 }] }),
    says('Doing it.'),
    joined('From an agent', { byTask: true }),
    joined('and this folder', { folders }),
  ]
  expect(ownersWords(events)).toEqual({ words: 'Look at \n today\n\nand this folder', folders: ['/work/shop'] })
  expect(ownersWords([begun('News', { byVecdo: true, woke: { tasks: [] } })])).toEqual({ words: '', folders: [] })
})
