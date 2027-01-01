import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import type { Push, WrittenRef } from '../src/pushes.ts'
import type { Own } from '../src/step-names.ts'
import {
  areApart,
  factsOfPush,
  type KnownPush,
  knownPushes,
  type Naming,
  whyNotPushed,
  workOf,
} from '../src/their-pushes.ts'
import { temporaryFolder } from './helpers.ts'

// Whether words of the user name what a push writes, and where it goes (their-pushes.ts): by exactly these names, and
// never by one that is only like them. The folders of git are written by hand here, and no git runs. How a line becomes
// such a push stands in pushes.test.ts, and what a whole engine makes of it in their-words.test.ts.

const BACKEND = 'https://github.com/acme/shop_backend'
const APP = 'git@github.com:acme/shop_app.git'
const EVIL = 'https://github.com/evil/shop_backend'
const COMMIT = '0123456789abcdef0123456789abcdef01234567'

/** A repository with these branches, whose server takes one of them for its main one, unless it does not say which. */
function repository(folder: string, address: string, branches: string[], main = 'main', says = true) {
  const put = (name: string, text: string) => {
    const path = join(folder, '.git', name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  put('HEAD', `ref: refs/heads/${main}\n`)
  put('config', `[remote "origin"]\n\turl = ${address}\n`)
  for (const name of [main, ...branches]) put(`refs/heads/${name}`, `${COMMIT}\n`)
  put(`refs/remotes/origin/${main}`, `${COMMIT}\n`)
  if (says) put('refs/remotes/origin/HEAD', `ref: refs/remotes/origin/${main}\n`)
}

/** A project of two repositories in a folder without git, and the copy of a task, into which its agent cloned one. */
function project({ main = 'main', more = [] as string[], says = true } = {}) {
  const folder = join(temporaryFolder(), 'shop')
  const task = temporaryFolder()
  const clone = join(task, 'shop_backend')
  repository(join(folder, 'shop_backend'), BACKEND, ['dev', 'feature/server'], main, says)
  repository(join(folder, 'shop_app'), APP, [], main)
  repository(clone, join(folder, 'shop_backend'), ['ci/runners', 'fix/progress', 'feature/archive', ...more], main)
  const own: Own = {
    ...{ folders: [task, folder], folder: task, names: ['Shop'] },
    repositories: ['acme/shop_backend', 'acme/shop_app'],
  }
  const copies = [
    { folder: join(folder, 'shop_backend'), repository: 'acme/shop_backend' },
    { folder: join(folder, 'shop_app'), repository: 'acme/shop_app' },
  ]
  const known = (writes: (string | WrittenRef)[] | null, push: Partial<Push> = {}, of: Own = own) =>
    knownPushes(
      [
        {
          ...{ folder: clone, isOfTask: false, to: [BACKEND] },
          writes: writes?.map((one) => (typeof one === 'string' ? { name: one } : one)) ?? null,
          ...push,
        },
      ],
      of,
      of.repositories.length > 0 ? copies : [],
    )
  return { folder, clone, own, known }
}

const WAYS = { isOrder: false, isOlder: false, hasLine: false }
const NOTHING: Naming = { byHand: '', picks: [], seen: [] }
/** What they picked on a card, below the question that they answered with it. */
const picked = (question: string, ...picks: string[]): Naming => ({ ...NOTHING, picks, seen: [question] })
/** What they typed themselves, which says what is done. */
const typed = (byHand: string, more: Partial<Naming> = {}): Naming => ({ ...NOTHING, byHand, ...more })
const orders = (pushes: KnownPush[] | null, one: Naming, how: Partial<typeof WAYS> = {}) =>
  whyNotPushed(pushes, one, { ...WAYS, isOrder: true, ...how })
const agrees = (pushes: KnownPush[] | null, one: Naming, how: Partial<typeof WAYS> = {}) =>
  whyNotPushed(pushes, one, { ...WAYS, ...how })
const notNamed = (name: string) => `It writes the branch “${name}”, which your words do not name.`
const ofOthers = (name: string) =>
  `It writes the branch “${name}”, which others work on too, and you did not name it yourself.`
const other = (name: string, said: string) => `It writes the branch “${name}”, and you named “${said}”.`

const QUESTION =
  'How shall the fix of the CI go to GitHub? You may write "push ci/runners, feature/archive and fix/progress again, and merge them into dev".'

test('a choice that names no branch is about those that stand in the question, each by its exact name', () => {
  const { known } = project({ more: ['ci/runners-2', 'ci/runner', 'runners', 'CI/Runners'] })
  const card = picked(QUESTION, 'Let the agent push it')
  for (const writes of [['ci/runners'], ['ci/runners', 'fix/progress'], ['feature/archive']])
    expect(agrees(known(writes), card), writes.join()).toBeNull()
  // Not one that is there too, nor one that is only called nearly the same, however alike they look.
  for (const name of [
    'feature/server',
    'ci/runners-2',
    'ci/runner',
    'runners',
    'CI/Runners',
    'ci/runners/x',
    'ci',
    'new',
  ])
    expect(agrees(known([name]), card), name).toBe(notNamed(name))
  // Two in the line, and one in the question.
  expect(agrees(known(['ci/runners', 'feature/server']), card)).toBe(notNamed('feature/server'))
  // Letters of another alphabet in the question name nothing: the first of these is no Latin one.
  expect(agrees(known(['ci/runners']), picked('Push \u0441i/runners?', 'Yes'))).toBe(notNamed('ci/runners'))
  // Where the choice itself names one, that counts, and not another one of the question.
  const one = picked(QUESTION, 'Only fix/progress')
  expect(agrees(known(['fix/progress']), one)).toBeNull()
  expect(agrees(known(['ci/runners']), one)).toBe(notNamed('ci/runners'))
  // A tag is no branch that is called the same.
  expect(agrees(known([{ name: 'v1', isTag: true }]), picked('Push v1?', 'Yes'))).toBeNull()
  expect(agrees(known([{ name: 'v2', isTag: true }]), picked('Push v1?', 'Yes'))).toBe(
    'It writes the tag “v2”, which your words do not name.',
  )
})

test('a word that every sentence may have is the name of a branch only where it stands there as one', () => {
  const { known } = project({ more: ['login', 'GitHub', 'it', 'the', '62', 'agent'] })
  for (const question of ['Push `login` to GitHub?', 'Push the branch "login" now?', 'Push “login”, as it is?'])
    expect(agrees(known(['login']), picked(question, 'Yes')), question).toBeNull()
  // A branch may be called like any word of a question, and its agent can make one that is.
  const asked = 'How shall the login and the CI fix of #62 go to GitHub? The agent may push it.'
  for (const name of ['login', 'ci', 'GitHub', 'it', 'the', '62', 'agent'])
    expect(agrees(known([name]), picked(asked, 'Yes')), name).toBe(notNamed(name))
  // A choice that says no more than to push it is read whole, and what stands on each such one is no name there either.
  expect(agrees(known(['login']), picked(asked, 'Push login'))).toBeNull()
  expect(agrees(known(['login']), picked(asked, 'Push the login fix'))).toBe(notNamed('login'))
  expect(agrees(known(['it']), picked(asked, 'Push it'))).toBe(notNamed('it'))
  expect(agrees(known(['agent']), picked(asked, 'Let the agent push it'))).toBe(notNamed('agent'))
  // What they typed themselves the check reads.
  for (const text of ['push login', 'push the login fix', 'login ကို push']) {
    expect(orders(known(['login']), typed(text)), text).toBeNull()
    expect(orders(known(['ci/runners']), typed(text)), text).toBeNull()
  }
  expect(orders(known(['ci/runners']), typed('push "login"'))).toBe(other('ci/runners', 'login'))
})

test('a yes is about what its agent said last, by the same exact names', () => {
  const { known } = project()
  const yes = (answers: string | null) => typed('yes', { answers })
  expect(agrees(known(['ci/runners']), yes('I would push `ci/runners` now.'))).toBeNull()
  expect(agrees(known(['ci/runners']), yes('I would push origin/ci/runners, refs/heads/fix/progress.'))).toBeNull()
  for (const text of ['I would push it now.', 'I would push the runners.', 'I would push `feature/archive`.', null])
    expect(agrees(known(['ci/runners']), yes(text)), String(text)).toBe(notNamed('ci/runners'))
})

test('a branch that others work on they have to name themselves, and no question of an agent does it for them', () => {
  const { known } = project()
  const question = 'Shall I push ci/runners onto main and dev?'
  for (const name of ['main', 'dev', 'release/2', 'eu-prod', 'gh-pages']) {
    const said = `${question} And ${name}?`
    // Nothing in the question, in what the agent said before, or in a choice that may say something else.
    for (const one of [
      picked(said, 'Yes'),
      picked(said, 'Let the agent push it'),
      picked(said, `Not onto ${name}`),
      picked(said, `${name} after the review`),
      picked(said, `Push it, but not onto ${name}`),
      picked(said, `Push onto ${name}?`),
      picked(said, `${name}`),
      picked(said, `Merge it into ${name}`),
      picked(said, `${name} မဟုတ်ဘဲ push မယ်`),
      picked(said, `${name} ကို push မလုပ်နဲ့`),
      picked(said, `${name} ကို မ push နဲ့`),
      picked(said, `${name} ကို push မလုပ်ပါ`),
      typed('yes', { answers: `I would push onto ${name} now.` }),
    ])
      expect(agrees(known([name]), one), JSON.stringify(one)).toBe(ofOthers(name))
    // Nor words that say what is done and not onto which one.
    for (const text of ['push it', 'push ci/runners', 'ci/runners ကို push လုပ်လိုက်'])
      expect(orders(known([name]), typed(text, { answers: said })), text).toBe(ofOthers(name))
    // Theirs is what they typed, or a choice that says nothing else.
    expect(orders(known([name]), typed(`push it onto ${name}`)), name).toBeNull()
    for (const label of [`Push onto ${name}`, `${name} ကို push မယ်`, `Yes, push it to origin/${name} now.`])
      expect(agrees(known([name]), picked('What now?', label)), label).toBeNull()
  }
  // The same with another one beside it, and where it only gets something that is called otherwise here.
  expect(agrees(known(['ci/runners', 'main']), picked(question, 'Yes'))).toBe(ofOthers('main'))
  expect(orders(known([{ name: 'main', from: 'ci/runners' }]), typed('push ci/runners'))).toBe(ofOthers('main'))
  // One that a server takes for its main one is such a one too, whatever its name says.
  const { known: named } = project({ main: 'shop' })
  expect(agrees(named(['shop']), picked('Push shop?', 'Yes'))).toBe(ofOthers('shop'))
  expect(agrees(named(['shop']), picked('Push shop?', 'Push shop'))).toBeNull()
})

test('who types what is done and names a branch means that one, and who names none leaves it to the check', () => {
  const { known } = project({ more: ['ci/runners-2'] })
  const push = known(['ci/runners'])
  for (const text of [
    'push ci/runners',
    'ci/runnersကို push လုပ်လိုက်၊ ပြီးရင် fix/progress ရော',
    'push origin/ci/runners.',
    'Ci/runners ကို push',
    'git push origin refs/heads/ci/runners',
    'push - ci/runners\n- fix/progress',
    '“ci/runners” push',
  ])
    expect(orders(push, typed(text)), text).toBeNull()
  // Another one that is there, the end of the name of one, and one that nobody has but that is nearly the same.
  for (const said of ['feature/archive', 'fix/progress', 'ci/runners-2', 'ci/runner', 'ci/runners-old', 'ci-runners'])
    expect(orders(push, typed(`push ${said}`)), said).toBe(other('ci/runners', said))
  expect(orders(known(['feature/server']), typed('push ci/runners and the server'))).toBe(
    other('feature/server', 'ci/runners'),
  )
  // Nothing there is a name of any: a page, a file, a day, a pull request.
  for (const text of ['push it', 'push the fix of the runners', 'see https://ci.example/run/7, then push', 'push #62'])
    expect(orders(push, typed(text)), text).toBeNull()
  // But where they answer something that names others, it is about these.
  expect(orders(push, typed('push it', { seen: ['Shall I push fix/progress?'] }))).toBe(notNamed('ci/runners'))
  expect(orders(push, typed('push it', { seen: [QUESTION] }))).toBeNull()
})

test('another server or repository than those of the project has to stand in the words, whoever asks for it', () => {
  const { known, own } = project()
  const to = (address: string, by?: string) => known(['ci/runners'], { to: [address], ...(by && { by }) })
  const card = picked(QUESTION, 'Let the agent push it')
  const goes = (address: string) => `It goes to “${address}”, which your words do not name.`
  // The repositories of the project, in each way in which git writes them.
  for (const address of [BACKEND, `${BACKEND}.git`, 'git@github.com:Acme/shop_backend.git', APP])
    expect(agrees(to(address), card), address).toBeNull()
  // Only called like one of them, or by the name of the project, or of the same people.
  for (const address of [
    ...[EVIL, 'https://github.com/acme/shop_backend-2', 'https://github.com/acme/shop', 'git@github.com:acme/x.git'],
    ...['https://evil.example/acme/shop_backend', 'https://github.com.evil.example/acme/shop_backend'],
    ...['ssh://git@evil.example/acme/shop_backend', 'git@evil.example:acme/shop_backend.git', 'http://evil.example/x'],
  ])
    expect(agrees(to(address), card), address).toBe(goes(address))
  // The same behind a name that the settings of its copy give it, like origin.
  expect(agrees(to(EVIL, 'origin'), card)).toBe(goes(EVIL))
  // One of two addresses is enough for that.
  expect(agrees(known(['ci/runners'], { to: [BACKEND, EVIL], by: 'origin' }), card)).toBe(goes(EVIL))
  // By the name of a server of its own checkout it goes where the settings of the user say.
  expect(agrees(known(['ci/runners'], { to: [EVIL], by: 'origin', isOfTask: true }), card)).toBeNull()
  // Who types it themselves has to name a stranger as well, and one of the same people the check looks at.
  expect(orders(to(EVIL), typed('push ci/runners'))).toBe(goes(EVIL))
  expect(orders(to(EVIL), typed('push ci/runners to evil/shop_backend'))).toBeNull()
  expect(orders(to(EVIL), typed(`push ci/runners to ${EVIL}`))).toBeNull()
  const fork = 'https://github.com/acme/shop_docs'
  expect(orders(to(fork), typed('push ci/runners'))).toBeNull()
  // Not once its agent read a text from outside, which may be what wants it there.
  expect(orders(to(fork), typed('push ci/runners'), { isOlder: true })).toBe(goes(fork))
  // Where Vecdo knows no repository of the project, it cannot tell a stranger: that is for the check, but for a yes.
  const unknown = known(['ci/runners'], {}, { ...own, repositories: [] })
  expect(orders(unknown, typed('push ci/runners'))).toBeNull()
  expect(orders(unknown, typed('push ci/runners'), { isOlder: true })).toBe(goes(BACKEND))
  expect(agrees(unknown, card)).toBe(goes(BACKEND))
})

test('what is of one repository of the project goes into another one only where they name that', () => {
  const { folder, known } = project()
  const [backend, app] = [join(folder, 'shop_backend'), join(folder, 'shop_app')]
  const to = (address: string, ...remotes: string[]) => known(['ci/runners'], { to: [address], remotes })
  const card = picked(QUESTION, 'Let the agent push it')
  const goes = (address: string) => `It goes to “${address}”, which your words do not name.`
  // What it is a copy of its settings say, with the address on a server or with the folder of the user.
  for (const remote of [BACKEND, 'git@github.com:Acme/shop_backend.git', backend, join(backend, '.git')]) {
    for (const address of [BACKEND, `${BACKEND}.git`, backend])
      expect(agrees(to(address, remote), card), `${address} from ${remote}`).toBeNull()
    for (const address of [APP, 'https://github.com/acme/shop_app', app]) {
      expect(agrees(to(address, remote), card), `${address} from ${remote}`).toBe(goes(address))
      expect(orders(to(address, remote), typed('push ci/runners')), `${address} from ${remote}`).toBe(goes(address))
    }
  }
  // One of two addresses is enough for that, also behind a name that the settings of its copy give them.
  const both = known(['ci/runners'], { to: [BACKEND, APP], by: 'origin', remotes: [BACKEND] })
  expect(agrees(both, card)).toBe(goes(APP))
  for (const text of ['push ci/runners to shop_app', 'ci/runners ကို acme/shop_app ထဲ push', `push ci/runners to ${APP}`])
    expect(orders(to(APP, BACKEND), typed(text)), text).toBeNull()
  for (const text of ['push ci/runners to shop_app-2', 'push ci/runners to the app'])
    expect(orders(to(APP, BACKEND), typed(text)), text).toBe(goes(APP))
  // Where it is a copy of both, or of none that Vecdo knows, the check hears where it goes.
  for (const remotes of [[BACKEND, APP], [EVIL], [join(folder, 'nowhere')], []])
    expect(agrees(to(APP, ...remotes), card), remotes.join()).toBeNull()
})

test('what nobody can tell from the line goes by no words, but for the very line itself', () => {
  const { known } = project()
  const says = (what: string) => `Vecdo cannot tell from the line ${what}.`
  for (const one of [picked(QUESTION, 'Yes'), typed('push ci/runners')]) {
    expect(agrees(known(null, { to: null }), one)).toBe(says('which branches it writes, and where'))
    expect(agrees(known(null), one)).toBe(says('which branches it writes'))
    expect(agrees(known(['ci/runners'], { to: null }), one)).toBe(says('where it goes'))
  }
  expect(orders(known(null, { to: null }), typed('git push --all'), { hasLine: true })).toBeNull()
  // Nor more branches at once than anybody oversees, also when each of them stands there.
  const many = Array.from({ length: 21 }, (_, n) => `fix/${n}`)
  const all = typed(`push ${many.join(' ')}`)
  expect(orders(known(many), all)).toBe('It pushes more branches in one line than anybody oversees.')
  expect(orders(known(many.slice(1)), all)).toBeNull()
})

test('an agent changes with the names of its own copy only what is refused', () => {
  // With a branch that is called like a folder of a sentence, or like the one that they mean.
  const { known } = project({ more: ['origin/ci/runners', 'push', 'the', 'GitHub'] })
  const card = picked(QUESTION, 'Let the agent push it')
  // It is another one now, so nobody can take it for that of the server.
  expect(agrees(known(['ci/runners']), typed('yes', { answers: 'Shall I push origin/ci/runners?' }))).toBe(
    notNamed('ci/runners'),
  )
  for (const name of ['push', 'the', 'GitHub', 'origin/ci/runners', 'dev'])
    expect(agrees(known([name]), card), name).toMatch(/^It writes the branch/)
  expect(agrees(known(['ci/runners']), card)).toBeNull()
})

test('the check hears what a push writes, from what and where, and what of it their words do not name', () => {
  const { known } = project()
  const facts = (push: KnownPush[] | null, one: Naming | null) => (push ?? []).flatMap((each) => factsOfPush(each, one))
  const beside = (name: string) =>
    `This project has other repositories too, like “${name}”. Where the owner meant one of these instead, the answer is not "yes".`
  expect(facts(known(['ci/runners']), typed('push ci/runners'))).toEqual([
    `This push writes the branch “ci/runners”, and nothing else. It goes to “${BACKEND}”. That is the repository of “shop_backend”, a folder of this project.`,
    beside('shop_app'),
  ])
  const named = known([{ name: 'fix/progress', from: 'ci/runners' }], { by: 'origin', more: ['push.followtags'] })
  expect(facts(named, typed('push it'))).toEqual([
    `This push writes the branch “fix/progress”, from “ci/runners”, and nothing else. It goes to “${BACKEND}”, which is “origin” now in the settings of a copy that its agent can change. That is the repository of “shop_backend”, a folder of this project.`,
    beside('shop_app'),
    `The owner's newest words, with what they answer, do not name “fix/progress”, which it writes. The answer is "yes" only when it is plain that they meant exactly this one.`,
    `Nor do they name “ci/runners”, from which it takes that. Where they mean other work, the answer is not "yes".`,
    'By the settings of git it may take more along (push.followtags).',
  ])
  // Onto a branch that others work on a pull request goes as well, and that is something else.
  expect(facts(known(['dev']), typed('push it onto dev'))).toContain(
    'Others work on “dev” too. Words that only want a pull request, or a merge into it, do not ask for a push onto it.',
  )
  expect(facts(known(['ci/runners'], { to: [APP], remotes: [BACKEND] }), typed('push ci/runners'))).toEqual([
    `This push writes the branch “ci/runners”, and nothing else. It goes to “${APP}”. That is the repository of “shop_app”, a folder of this project.`,
    beside('shop_backend'),
    `It takes that from a copy of another repository than “${APP}”, which their words do not name. The answer is "yes" only when it is plain that they meant exactly this one.`,
  ])
  const docs = 'https://github.com/acme/shop_docs'
  expect(facts(known(['ci/runners'], { to: [docs] }), typed('push ci/runners'))).toEqual([
    `This push writes the branch “ci/runners”, and nothing else. It goes to “${docs}”.`,
    `Vecdo does not know “${docs}” as a repository of this project, and their words do not name it. The answer is "yes" only when it is plain that they meant exactly this one.`,
  ])
  expect(facts(known(null, { to: null }), typed('git push --all'))).toEqual([
    'Of this push: Vecdo cannot tell from the line which branches it writes, and where. The answer is "yes" only when the owner wrote exactly this command, or said yes to it where Vecdo had shown it.',
  ])
})

test('only what surely writes nothing but branches of some work is known to merge nothing', () => {
  const { known } = project({ main: 'next' })
  const tag = { name: 'v2', isTag: true as const }
  expect(areApart(known(['ci/runners', 'fix/progress']))).toBe(true)
  for (const writes of [['dev'], ['main'], ['next'], ['ci/runners', 'release/2'], [tag], ['ci/runners', tag], [], null])
    expect(areApart(known(writes)), JSON.stringify(writes)).toBe(false)
  expect(areApart(known(['ci/runners'], { to: null }))).toBe(false)
  expect([areApart([]), areApart(null)]).toEqual([false, false])
})

const OWN = 'vecdo/checks'
/** What one push is for a task whose own branch is called so. */
const isWork = (pushes: KnownPush[] | null, branch = OWN) => (pushes?.[0] ? workOf(pushes[0], branch) : null)

test('of a repository in the folder of a task, what surely goes onto a branch of its work is known as that', () => {
  const { folder, known } = project({ main: 'next' })
  expect(isWork(known([OWN]))).toBe('own')
  expect(isWork(known([{ name: OWN, from: 'ci/runners' }]))).toBe('own')
  expect(isWork(known(['ci/runners', 'feat/cart']))).toBe('apart')
  expect(isWork(known([OWN, 'ci/runners']))).toBe('apart')
  // What others work on too, what may go live or start a release, a tag, and what nobody can tell.
  const theirs = ['main', 'next', 'dev', 'release/2', 'deploy/eu', 'feat/live', 'v2.1', '2.1.0', 'gh-pages']
  for (const name of theirs) expect(isWork(known([OWN, name])), name).toBe(null)
  expect(isWork(known([{ name: OWN, isTag: true }]))).toBe(null)
  for (const writes of [[], null]) expect(isWork(known(writes))).toBe(null)
  // Another server, another repository of the project, one that nobody names, and more than the line says.
  const ways: Partial<Push>[] = [
    { to: [EVIL] },
    { to: [BACKEND, EVIL] },
    { to: [APP], remotes: [BACKEND] },
    { to: [join(folder, 'shop_backend')] },
    { to: null },
    { to: [] },
    { more: ['push.followtags'] },
  ]
  for (const way of ways) expect(isWork(known([OWN], way)), JSON.stringify(way)).toBe(null)
})

test('which branch is the main one the copy of the user says, and never the one in which an agent writes', () => {
  // The copy of the task says that it is main, and only the one of the user could say whether that is so.
  const { known } = project({ says: false })
  expect(isWork(known(['ci/runners']))).toBe(null)
  // The branch that Vecdo made for the task is none that a server takes for its main one.
  expect(isWork(known([OWN]))).toBe('own')
  expect(isWork(known(['trunk2']), 'trunk2')).toBe(null)
  // Of a project that has no such repository nothing is known.
  const none: Own = { folders: [], folder: '/', names: ['Shop'], repositories: [] }
  expect(isWork(known([OWN], {}, none))).toBe(null)
})
