import type { Account, Family, TextChip } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { type Known, type Named, readSwitch } from '../src/vecdo-bot-switch-words.ts'

// What the engine reads in the words of the user for `switch_tasks`, without an engine: the login, the model and the
// effort that the bot names have to stand there, and what may mean something else is asked back.

const model = (id: string, name: string) => ({
  ...{ id, name, isDefault: false, efforts: ['low', 'high', 'xhigh'], defaultEffort: null },
})
const CLAUDE = [model('opus-5-6', 'Claude Opus 5.6'), model('opus-5-5', 'Opus 5.5'), model('sonnet', 'Sonnet 5.5')]
const login = (label: string, family: Family = 'claude', email: string | null = null) =>
  ({
    ...{ id: `${label}-${family}`, label, family, kind: 'login', removedAt: null },
    info: { email, models: family === 'claude' ? CLAUDE : [model('gpt', 'GPT-6')] },
  }) as unknown as Account

const YEC = login('YEC Technology', 'claude', 'yec.technology@example.com')
const SAYA = login('Saya')
const MYAT = (['claude', 'codex', 'antigravity'] as const).map((family) => login('Myat Min', family))
const ACCOUNTS = [YEC, SAYA, login('YEC'), ...MYAT]
const PROJECTS = ['Shop', 'yec-site', 'YEC Backend'].map((name) => ({ name }))

type Asked = Partial<Named & { tasks: string[] }>
function read(text: string, asked: Asked, known: Partial<Known> = {}, chips: TextChip[] = []) {
  const { login, from, effort } = readSwitch(
    { text, chips },
    {
      ...{ projects: [], everything: !asked.projects && !asked.tasks, working: false, tasks: [] },
      ...{ from: '', login: '', model: '', effort: '', ...asked },
    },
    { accounts: ACCOUNTS, projects: PROJECTS, tasks: [], names: [], ...known },
  )
  return { login: login?.id, from: from?.id, effort }
}
const TO = { login: 'YEC Technology', model: 'Opus 5.6', effort: 'xhigh' }

test('a login, a model and an effort are found in many ways of saying it', () => {
  const said = [
    'task အားလုံးကို claude yec technology opus 5.6 extra high ကို switch လုပ်ပေးပါ',
    'Switch all tasks to YEC Technology, Opus 5.6, Extra high.',
    'အကုန်လုံးကို YEC Technologyနဲ့ Opus 5.6 xhigh ပြောင်းပေးပါ',
    'Please move everything to yec.technology@example.com with Claude Opus 5.6 at extra-high',
    'Put all tasks on YEC Technology, Opus 5.6, extra high',
    'Switch all tasks to "YEC Technology", opus 5.6, extra high',
    'CI is green now.\nSwitch all tasks to: YEC Technology, Opus 5.6, extra high',
  ]
  for (const text of said) expect(read(text, TO), text).toEqual({ login: YEC.id, from: undefined, effort: 'xhigh' })
  expect(read('Switch all tasks to opus', { model: 'Opus 5.6' })).toEqual({ effort: null })
  expect(read('Switch all tasks to effort high', { effort: 'high' })).toEqual({ effort: 'high' })
  expect(read('Switch all tasks to YEC', { login: 'YEC' }).login).toBe('YEC-claude')
})

test('what the user did not name, or named only beside it, is not taken', () => {
  const all = 'Switch all tasks to YEC Technology'
  const cases: [string, Asked, string][] = [
    [all, { login: 'YEC' }, 'not "YEC"'],
    [all, { login: 'YEC Technology', model: 'Opus 5.6' }, 'did not name the model'],
    [all, { login: 'YEC Technology', effort: 'high' }, 'did not name the effort'],
    ['Switch all tasks to extra high', { effort: 'high' }, 'did not name the effort'],
    ['Switch all tasks to effort high', { effort: 'high', login: 'Saya' }, 'did not name the login'],
    ['Switch all tasks to opus', { model: 'Opus 5.5' }, 'did not name the model'],
    // A model that the bot leaves out would switch less than they wrote.
    [`${all}, Opus 5.6`, { login: 'YEC Technology' }, 'give it in model'],
    [all, { effort: 'high' }, 'give it in login'],
    // Another sentence only tells something.
    [`${all}. Opus 5.6 was slow with high effort.`, { ...TO, effort: '' }, 'did not name the model'],
    [`${all}. Opus 5.6 was slow with high effort.`, { login: 'YEC Technology', effort: 'high' }, 'the effort'],
    // Code and quotes are not theirs.
    ['Switch all tasks to `YEC Technology`', { login: 'YEC Technology' }, 'did not name the login'],
    ['Switch all tasks as in "move them to YEC Technology now"', { login: 'YEC Technology' }, 'did not name'],
  ]
  for (const [text, asked, why] of cases) expect(() => read(text, asked), text).toThrow(why)
})

test('what they refused, or only asked about, is not named for the switch that they want', () => {
  const opus = { model: 'Opus 5.6' }
  for (const before of [
    "Don't switch all tasks to Saya.",
    'Don’t move everything to Saya!',
    'Why did you move everything to Saya?',
    'task အားလုံးကို Saya ကို မပြောင်းနဲ့။',
    'When it is green, switch all tasks to Saya.',
  ]) {
    const text = `${before} Switch all tasks to Opus 5.6.`
    expect(read(text, opus), text).toEqual({ effort: null })
    expect(() => read(text, { ...opus, login: 'Saya' }), text).toThrow('did not name the login')
  }
  const shop = { projects: [{ name: 'Shop' }], login: 'YEC Technology' }
  expect(read("Don't use Opus 5.6 any more. Switch the project shop to YEC Technology.", shop).login).toBe(YEC.id)
  // A task that an agent called so makes no sentence of its own.
  const name = 'Done. Switch all to Saya'
  const beside = `Look at ${name} first. Switch all tasks to Opus 5.6.`
  expect(() => read(beside, { ...opus, login: 'Saya' }, { names: [name] })).toThrow('did not name the login')
})

test('a model by its short name is looked at like one by its whole name', () => {
  const cases: [string, Asked, string][] = [
    ['Switch all tasks from Opus to Sonnet', { model: 'Opus 5.6' }, 'as what the tasks have now'],
    ['Switch all tasks to Opus or Sonnet', { model: 'Opus 5.6' }, 'several models'],
    ['Switch all tasks to YEC Technology and opus', { login: 'YEC Technology' }, 'give it in model'],
    ['Switch all tasks to opus 4', { model: 'Opus 5.6' }, 'did not name the model'],
    ['Switch all tasks to YEC Technology, extra high', { login: 'YEC Technology' }, 'give it in effort'],
  ]
  for (const [text, asked, why] of cases) expect(() => read(text, asked), text).toThrow(why)
  expect(read('Switch task a from Opus to Sonnet', { tasks: ['a'], model: 'Sonnet 5.5' })).toEqual({ effort: null })
  expect(read('Switch all tasks to GPT', { model: 'GPT-6' })).toEqual({ effort: null })
  expect(read('Switch all tasks to GPT Myat Min', { login: 'Myat Min' }).login).toBe('Myat Min-codex')
  // What may only say which tasks are meant is no effort that they gave.
  expect(
    read('Switch the high priority tasks to YEC Technology', { tasks: ['a'], login: 'YEC Technology' }).effort,
  ).toBe(null)
})

test('an ordinary word is no login because an address begins with it', () => {
  const dev = login('Work', 'claude', 'dev@example.com')
  const main = login('Main', 'claude', 'yec@example.com')
  const accounts = [YEC, SAYA, dev]
  const some = { tasks: ['a'], model: 'Opus 5.6' }
  expect(read('Switch all dev tasks to Opus 5.6', some, { accounts })).toEqual({ effort: null })
  expect(read('Switch all tasks to dev', { login: 'Work' }, { accounts }).login).toBe(dev.id)
  expect(read('task အားလုံးကို claude dev ကို ပြောင်းပေးပါ', { login: 'Work' }, { accounts }).login).toBe(dev.id)
  for (const which of ['Main', 'YEC Technology'])
    expect(() => read('Switch all tasks to YEC', { login: which }, { accounts: [YEC, main] })).toThrow('several logins')
})

test('the tasks of one kind of agent are not everything, and where they come from does not say where they go', () => {
  for (const text of [
    'Switch all Codex tasks to Opus 5.6',
    'Switch all tasks from Codex to Opus 5.6',
    'Switch all tasks on codex to Opus 5.6',
    'codex task အားလုံးကို Opus 5.6 ကို ပြောင်းပေးပါ',
    'codex နဲ့ လုပ်နေတဲ့ task အားလုံးကို Opus 5.6 ကို ပြောင်းပေးပါ',
    'codex ကနေ အားလုံး Opus 5.6 ကို ပြောင်းပေးပါ',
  ]) {
    expect(() => read(text, { model: 'Opus 5.6' }), text).toThrow('only the tasks of Codex')
    expect(read(text, { model: 'Opus 5.6', tasks: ['a'] }), text).toEqual({ effort: null })
  }
  const to = { login: 'Myat Min', tasks: ['a'] }
  expect(() => read('Switch these tasks from Codex to Myat Min', to)).toThrow('several logins')
  expect(() => read('Switch all Saya tasks to YEC Technology', { login: 'YEC Technology' })).toThrow('give it in from')
})

test('several logins, models or efforts are asked back', () => {
  const cases: [string, Asked, string][] = [
    ['Switch all tasks to YEC Technology or Saya', { login: 'Saya' }, 'several logins'],
    ['Switch all tasks to Myat Min', { login: 'Myat Min' }, 'several logins'],
    ['Switch all tasks to Opus 5.6 or Sonnet 5.5', { model: 'Opus 5.6' }, 'several models'],
    ['Switch all tasks to low or high', { effort: 'low' }, 'several efforts'],
    ['Switch all tasks from Opus 5.6 to Sonnet 5.5', { model: 'Opus 5.6' }, 'as what the tasks have now'],
    ['Switch all tasks on Opus 5.5 to YEC Technology', { login: 'YEC Technology' }, 'as what the tasks have now'],
  ]
  for (const [text, asked, why] of cases) expect(() => read(text, asked), text).toThrow(why)
})

test('logins of one name are told apart by the word beside it, by "@" or by the model', () => {
  const to = { login: 'Myat Min' }
  expect(read('Switch all tasks to Myat Min codex', to).login).toBe('Myat Min-codex')
  expect(read('task အားလုံးကို antigravity Myat Min ကို ပြောင်းပေးပါ', to).login).toBe('Myat Min-antigravity')
  expect(read('Switch the codex tasks to claude Myat Min', { ...to, tasks: ['a'] }).login).toBe('Myat Min-claude')
  expect(read('Switch all tasks to Myat Min, Opus 5.6', { ...to, model: 'Opus 5.6' }).login).toBe('Myat Min-claude')
  const text = 'Switch all tasks to @Myat Min'
  const chip = { at: 20, length: 9, ref: { kind: 'login' as const, id: 'Myat Min-codex' } }
  expect(read(text, to, {}, [chip]).login).toBe('Myat Min-codex')
  // A word for another kind is not passed over.
  expect(() => read('Switch all tasks to codex Saya', { login: 'Saya' })).toThrow('did not name the login')
  // Nor does a word beside where they come from say where they go.
  expect(() => read('Switch all tasks from Saya claude to Myat Min', { ...to, from: 'Saya' })).toThrow('several logins')
})

test('where the tasks come from is never where they go, and may not be left out', () => {
  const to = { login: 'YEC Technology' }
  for (const text of [
    'Switch all tasks from Saya to YEC Technology',
    'Switch all tasks on Saya to YEC Technology',
    'task အားလုံးကို Saya ကနေ YEC Technology ကို ပြောင်းပေးပါ',
    'Saya မှာ လုပ်နေတဲ့ task အားလုံးကို YEC Technology ကို ပြောင်းပေးပါ',
  ]) {
    expect(() => read(text, to), text).toThrow('give it in from')
    expect(read(text, { ...to, from: 'Saya' }), text).toEqual({ login: YEC.id, from: SAYA.id, effort: null })
    expect(() => read(text, { ...to, from: 'YEC' }), text).toThrow('did not name "YEC"')
    expect(() => read(text, { login: 'Saya', from: 'Saya' }), text).toThrow('not "Saya"')
  }
  expect(() => read('Switch all tasks to YEC Technology', { ...to, from: 'Saya' })).toThrow('did not name "Saya"')
  // The word for its agent beside a login is not that for all tasks of that agent.
  for (const text of [
    'Saya claude ကနေ YEC Technology claude ကို task အားလုံး ပြောင်းပါ',
    'Switch all tasks from claude Saya to claude YEC Technology',
  ])
    expect(read(text, { ...to, from: 'Saya' }), text).toEqual({ login: YEC.id, from: SAYA.id, effort: null })
  const twins = 'Switch all tasks from Myat Min to YEC Technology'
  expect(() => read(twins, { ...to, from: 'Myat Min' })).toThrow('several logins')
  expect(read('Switch all tasks from Myat Min codex to YEC Technology', { ...to, from: 'Myat Min (Codex)' }).from).toBe(
    'Myat Min-codex',
  )
})

test('a project has to be named, is not everything, and what it is called names no login', () => {
  const shop = { projects: [{ name: 'Shop' }] }
  expect(read('Switch the shop project to effort high', { ...shop, effort: 'high' }).effort).toBe('high')
  expect(() => read('Switch the task to effort high', { ...shop, effort: 'high' })).toThrow('did not name the project')
  expect(() => read('Switch all tasks of Shop to effort high', { effort: 'high' })).toThrow('Give it in projects')
  const backend = { projects: [{ name: 'YEC Backend' }], effort: 'high' }
  expect(read('Switch the project YEC Backend to effort high', backend)).toEqual({ effort: 'high' })
  expect(() => read('Switch the project YEC to effort high', { ...backend, login: 'YEC' })).toThrow(
    'a project or the login',
  )
})

test('"all" is all of them only when nothing says which', () => {
  const high = { effort: 'high' }
  for (const text of [
    'Switch all others to effort high',
    'Switch all tasks to effort high, skip the release',
    'Switch all paused tasks to effort high',
    'Switch all tasks that are paused to effort high',
    'Paused tasks: switch all to effort high',
    'Switch all your tasks to effort high',
    'Switch all tasks that began today to effort high',
    'Switch all tasks in the release to effort high',
    'Switch all tasks about the release to effort high',
    'Switch all tasks started today to effort high',
    'Switch all tasks from yesterday to effort high',
    'Switch all these tasks to effort high',
    'Switch everything under review to effort high',
    'Switch to effort high all tasks started today',
    'Use effort high for all release tasks',
    'Release tasks: switch all to effort high',
    'Switch everything that is finished to effort high',
    'ကျန်တာ အားလုံးကို effort high ပြောင်းပေးပါ',
    'ရပ်ထားတဲ့ task အားလုံးကို effort high ပြောင်းပေးပါ',
    'ပြီး သွား တာတွေ အားလုံးကို effort high ပြောင်းပေးပါ',
    'task အားလုံးထဲက ပြီးသားကို effort high ပြောင်းပေးပါ',
    'release task အားလုံးကို effort high ပြောင်းပေးပါ',
    'release အတွက် task အားလုံးကို effort high ပြောင်းပေးပါ',
    'အသံ task အားလုံးကို effort high ပြောင်းပေးပါ',
    'ဒီနေ့ဟာအားလုံးကို effort high ပြောင်းပေးပါ',
  ]) {
    for (const working of [false, true]) expect(() => read(text, { ...high, working }), text).toThrow('in tasks')
    expect(read(text, { ...high, tasks: ['a', 'b'] }), text).toEqual({ effort: 'high' })
  }
  for (const text of [
    'Switch all of my tasks to effort high',
    'Switch all tasks, including the paused ones, to effort high',
    'Switch all to effort high for my tasks',
    'Switch all tasks and agents to effort high',
    'Switch every task in every project to effort high',
    'Of course, please switch all my tasks over to effort high now',
    'Switch all tasks to effort high because the release is near',
    'Switch all tasks to effort high so that they finish',
    'ကျွန်တော့် task အားလုံးကို effort high ပြောင်းပေးပါ',
    'project အားလုံးက task တွေ အကုန် effort high ပြောင်းပေးပါ',
    'limit ကုန်တော့မယ်မို့ task အားလုံးကို effort high ပြောင်းပေးပါ',
    'အလုပ်တွေ အားလုံးကို effort high ပြောင်းပေးပါ',
    'ရှိတဲ့ task အားလုံးကို effort high ပြောင်းပေးပါ',
    'ရပ်ထားတာတွေ အပါအဝင် task အားလုံးကို effort high ပြောင်းပေးပါ',
  ])
    expect(read(text, high), text).toEqual({ effort: 'high' })
  // The same of all tasks of a project, also where the bot names some of them beside it.
  const shop = { ...high, projects: [{ name: 'Shop' }] }
  for (const more of [{}, { tasks: ['a'] }])
    expect(() => read('Switch all paused tasks of Shop to effort high', { ...shop, ...more })).toThrow('in tasks')
  expect(read('Shop project ထဲက task အားလုံးကို effort high ပြောင်းပေးပါ', shop)).toEqual({ effort: 'high' })
  // Nor does a login that they come from end what says which.
  const from = { ...high, from: 'Saya' }
  expect(() => read('Switch all tasks from claude Saya started today to effort high', from)).toThrow('in tasks')
  expect(read('Switch all tasks from claude Saya to effort high', from).from).toBe(SAYA.id)
  // Everything beside some of them would be everything.
  const both = [{ tasks: ['a'] }, { projects: [{ name: 'Shop' }] }]
  for (const more of both)
    expect(() => read('Switch all paused tasks to effort high', { ...high, everything: true, ...more })).toThrow(
      'never both',
    )
  expect(read('Switch all tasks of Shop to effort high', shop)).toEqual({ effort: 'high' })
  expect(read('Switch all shop tasks to effort high', shop)).toEqual({ effort: 'high' })
})

test('only those that work are meant when the user says so, and never without that', () => {
  const to = { login: 'YEC Technology' }
  for (const text of [
    'Switch all running tasks to YEC Technology',
    'Switch only the running tasks, all of them, to YEC Technology',
    'Switch all tasks that are still working to YEC Technology',
    'Switch all tasks that work or go on by themselves to YEC Technology',
    'အလုပ်လုပ်နေတဲ့ task အားလုံးကို YEC Technology ကို ပြောင်းပေးပါ',
    'အခု လုပ် နေတာတွေ အကုန် YEC Technology ကို ပြောင်းပေးပါ',
    'run နေတဲ့ task အားလုံးကို YEC Technology ကို ပြောင်းပေးပါ',
  ]) {
    expect(() => read(text, to), text).toThrow('or set working')
    expect(read(text, { ...to, working: true }).login, text).toBe(YEC.id)
  }
  expect(() => read('Switch all tasks to YEC Technology', { ...to, working: true })).toThrow('Leave out working')
})

test('an effort that only says which tasks are meant is none that they get', () => {
  const to = { login: 'YEC Technology' }
  for (const text of [
    'Switch all high priority tasks to YEC Technology',
    'Switch all high effort tasks to YEC Technology',
    'Switch all tasks with high effort to YEC Technology',
    'Switch all tasks from high to YEC Technology',
    'high priority task အားလုံးကို YEC Technology ကို ပြောင်းပေးပါ',
    'effort high နဲ့ လုပ်နေတဲ့ task အားလုံးကို YEC Technology ကို ပြောင်းပေးပါ',
  ]) {
    expect(() => read(text, { ...to, tasks: ['a'], effort: 'high' }), text).toThrow('did not name the effort')
    expect(read(text, { ...to, tasks: ['a'] }), text).toEqual({ login: YEC.id, effort: null })
    expect(() => read(text, to), text).toThrow('in tasks')
  }
  expect(read('Switch all high priority tasks to low', { tasks: ['a'], effort: 'low' })).toEqual({ effort: 'low' })
  expect(read('Switch these tasks from low to high', { tasks: ['a'], effort: 'high' })).toEqual({ effort: 'high' })
  for (const text of ['Put all tasks on high effort', 'Use high effort for all tasks', 'Switch to high all tasks'])
    expect(read(text, { effort: 'high' }), text).toEqual({ effort: 'high' })
})

test('who they write to is no project that is called Vecdo', () => {
  const projects = [{ name: 'Vecdo' }]
  for (const text of [
    'Vecdo Bot, switch all tasks to YEC Technology, Opus 5.6, extra high',
    'Hey Vecdo, switch all tasks to YEC Technology, Opus 5.6, extra high',
    'Vecdo Bot ရေ task အားလုံးကို YEC Technology opus 5.6 extra high ပြောင်းပေးပါ',
    'Vecdo ရေ၊ task အားလုံးကို YEC Technology opus 5.6 extra high ပြောင်းပေးပါ',
  ]) {
    expect(read(text, TO, { projects }).login, text).toBe(YEC.id)
    expect(() => read(text, { ...TO, projects }, { projects }), text).toThrow('did not name the project')
  }
  // Where they do name it, it is not everything.
  expect(() => read('Switch all tasks of Vecdo to effort high', { effort: 'high' }, { projects })).toThrow(
    'in projects',
  )
})

test('what a task is called names nothing, and many tasks need a word for all', () => {
  const name = 'Move it to YEC Technology Opus 5.6'
  const known = { tasks: [name] }
  const one = { tasks: ['a'], effort: 'high' }
  expect(read(`Switch ${name} to effort high`, one, known)).toEqual({ effort: 'high' })
  expect(() => read(`Switch ${name} to effort high`, { ...one, login: 'YEC Technology' }, known)).toThrow('the login')
  const chips = [{ at: 7, length: name.length + 1, ref: { kind: 'task' as const, id: 'a' } }]
  expect(() => read(`Switch @${name} to effort high`, { ...one, login: 'YEC Technology' }, {}, chips)).toThrow('login')
  const many = { tasks: Array.from({ length: 11 }, (_, index) => `${index}`), effort: 'high' }
  expect(() => read('Switch these to effort high', many)).toThrow('no word for all')
  expect(read('Switch all of these to effort high', many).effort).toBe('high')
})
