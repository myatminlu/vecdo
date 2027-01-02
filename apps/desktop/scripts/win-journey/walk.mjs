// The way of a new user of Vecdo on Windows, from the installer to the first answer of each agent, and until Vecdo is
// removed. Each step says how long it took, what the user saw and whether it worked, and the walk goes on when one
// before it did not, so that one run finds as much as it can.
import { existsSync, renameSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  AGENTS,
  addFolder,
  agentPrograms,
  ask,
  asked,
  closeBrowsers,
  comeBack,
  comes,
  computer,
  connect,
  desk,
  endAll,
  ending,
  follow,
  forget,
  fullAccess,
  GUARD,
  giveCode,
  givesWay,
  hi,
  inGuard,
  install,
  isOwnGit,
  local,
  named,
  open,
  openBrowsers,
  ours,
  over,
  PROJECTS,
  pageOf,
  pagesInEdge,
  pagesWithin,
  programs,
  putFakes,
  quit,
  reading,
  screenNow,
  seePriority,
  send,
  setup,
  setupShows,
  shown,
  signIn,
  step,
  throughSetup,
  uninstall,
  until,
  vecdo,
  vecdoShows,
  view,
  windows,
} from './user.mjs'

/** From here on the user has no Git, wherever it was installed to: neither one of the computer, nor one of Vecdo. */
async function noGit(see) {
  const { path } = await reading((client) => client.request('git.find', {}))
  if (path && isOwnGit(path)) {
    await endAll()
    rmSync(dirname(dirname(dirname(dirname(path)))), { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
    await open()
  } else if (path?.startsWith(local)) renameSync(dirname(dirname(path)), `${dirname(dirname(path))}.again`)
  else if (path) await ask('no-git')
  const { path: left } = await reading((client) => client.request('git.find', {}))
  if (left) throw new Error(`Git is still there: ${left}`)
  see(path ? `Git is gone again: ${path}` : 'There is none yet')
}

await computer()
await install('install', 'The installer, opened with a double click', setup)
if (!existsSync(vecdo)) over()
// The one that the installer opened has no debugging port, so the journey begins again with one that has it.
await forget()

await step('first-start', 'The first start', async ({ see, shot }) => {
  const early = AGENTS.filter(({ program }) => existsSync(program)).map(({ name }) => name)
  see(`The window was there after ${((await open()) / 1_000).toFixed(1)} s`)
  const { says } = await asked('^Which account do you have', 90)
  see(`The setup shows: ${says}`)
  await shot('setup')
  if (early.length > 0) throw new Error(`Before anybody pressed something, this was installed: ${early.join(', ')}`)
})

/** The browser comes back and says that the user did not agree, as after "Cancel" on its page. */
const refuse = async (see, shot, page, { account }) => {
  await comeBack(see, page, { error: 'access_denied' })
  const said = await follow(see, 60, ({ title }) => title === `${account} is not connected`)
  await shot('after-refusal')
  if (!said) throw new Error('60 s after the browser said no, Vecdo does not say so')
}
/** Until the program of an account is installed, which begins with the press that connects it. */
const installed = async (see) => {
  if (!(await follow(see, 15 * 60, (now) => !comes(now)))) throw new Error('It was not installed within 15 minutes')
}

await step(
  'connect-claude',
  'The first account: its agent is installed, and the user goes on meanwhile',
  async ({ see, shot, screen }) => {
    closeBrowsers()
    const [agent] = AGENTS
    const known = new Set(programs().map(({ pid }) => pid))
    const began = Date.now()
    await connect(see, agent)
    await asked(`^Connect ${agent.account}$`)
    await shot('installs')
    await view.click({ text: 'Go on meanwhile' })
    await asked('^How do you want to start')
    await shot('meanwhile')
    await installed(see)
    const page = await pageOf(see, agent, known, began)
    await sleep(4_000)
    screen('browser')
    await shot('waits')
    await view.click({ like: '^1\\. Account' })
    await asked(`^Connect ${agent.account}$`)
    await shot('back-at-the-account')
    await refuse(see, shot, page, agent)
  },
)

for (const agent of AGENTS.slice(1)) {
  await step(
    `connect-${agent.family}`,
    `${agent.account} in its place: its agent is installed, and its page opens`,
    async ({ see, shot, screen }) => {
      closeBrowsers()
      const known = new Set(programs().map(({ pid }) => pid))
      const began = Date.now()
      await connect(see, agent)
      await asked(`^Connect ${agent.account}$`)
      await shot('installs')
      await installed(see)
      const page = await pageOf(see, agent, known, began)
      await sleep(4_000)
      screen('browser')
      await shot('waits')
      await refuse(see, shot, page, agent)
    },
  )
}

await step('agents', 'The agents and Git are there, and nothing else was pressed for it', async ({ see }) => {
  const agents = await reading((client) => client.request('agent.list', {}))
  for (const { family, path, version, defaultLogin } of agents)
    see(`${family}: ${path ?? 'no program'} ${version ?? ''} ${JSON.stringify(defaultLogin)}`)
  const missing = AGENTS.filter(({ family }) => !agents.find((agent) => agent.family === family)?.version)
  // It comes by itself with the first press, which needs it.
  const git = await until(
    'The Git that Vecdo gets by itself',
    async () => (await reading((client) => client.request('git.find', {}))).path,
    15 * 60,
    5_000,
  )
  see(`Git: ${git}`)
  if (missing.length > 0) throw new Error(`Not installed: ${missing.map(({ name }) => name).join(', ')}`)
  if (!isOwnGit(git)) throw new Error('That is no Git of Vecdo')
})

await inGuard('guard', 'The real agents start in the guard of Vecdo')
await openBrowsers('browser-early')
await inGuard('guard-browser', 'The real agents start in the guard while a browser is open', { browser: true })

const CANCELLED = 'Cancelled. Nothing was changed.'
/**
 * Connects an agent and waits until the setup says that the browser is open. The day's update of an agent begins as soon
 * as its sign-in has ended, and whoever presses meanwhile reads "Try again in a moment": the user does that.
 */
const opens = async (see, agent) => {
  for (const last = Date.now() + 120_000; ; await sleep(3_000)) {
    await connect(see, agent)
    const now = await follow(see, 60, ({ says }) => /Your browser is open|Try again in a moment/.test(says))
    if (!now || /Your browser is open/.test(now.says)) return now !== null
    if (Date.now() > last) return false
  }
}
await step('sign-in-cancel', 'The browser is closed without a sign-in', async ({ see, shot }) => {
  closeBrowsers()
  const [agent] = AGENTS
  await signIn(see, agent, new Set(programs().map(({ pid }) => pid)))
  await sleep(2_000)
  closeBrowsers()
  see('The user closed the browser')
  await sleep(10_000)
  see(`After 10 s: ${(await screenNow())?.says}`)
  const buttons = (await view.buttons()).filter(({ disabled }) => !disabled).map(({ text }) => text)
  see(`What can be pressed: ${buttons.join(', ')}`)
  await shot('closed-browser')
  await view.click({ text: 'Cancel' })
  const { says } = await asked('^Which account do you have', 15)
  await shot('cancelled')
  if (!says.includes(CANCELLED)) throw new Error(`It does not say that it is cancelled: ${says}`)
})

await step(
  'sign-in-refused',
  'The page says no to the account, and the next one is taken, while the browser stays open',
  async ({ see, shot, screen }) => {
    const before = pagesInEdge()
    const opening = pagesWithin(240)
    const wrong = []
    for (const agent of AGENTS) {
      if (!(await opens(see, agent))) wrong.push(`The sign-in of ${agent.name} does not say that the browser is open`)
      await sleep(4_000)
      await shot(agent.family)
      if (agent === AGENTS.at(-1)) break
      await view.click({ text: 'It says no to my account' })
      await asked('^Take another account')
      await shot(`${agent.family}-refused`)
    }
    screen('all-screen')
    for (const { name, url, at } of await opening) see(`${name} opened ${url} after ${at} ms`)
    const pages = (await opening).map(({ url }) => url)
    closeBrowsers()
    see('The user closed the browser')
    await sleep(2_000)
    const kept = [...pagesInEdge()].flatMap(([challenge, url]) => (before.has(challenge) ? [] : [url]))
    for (const url of kept) see(`Edge itself has written down ${url}`)
    for (const { name, page } of AGENTS)
      if (![...pages, ...kept].some((url) => page.test(url))) wrong.push(`The page of ${name} did not open`)
    await view.click({ text: 'Cancel' })
    const { says } = await asked('^Which account do you have', 15)
    await shot('cancelled')
    if (!says.includes(CANCELLED)) wrong.push(`It does not say that it is cancelled: ${says}`)
    if (wrong.length > 0) throw new Error(wrong.join('. '))
  },
)

await step(
  'close-in-the-middle',
  'Vecdo is closed while a sign-in waits',
  async ({ see, shot }) => {
    await connect(see, AGENTS[0])
    await sleep(6_000)
    const [window] = windows().filter(({ name, title }) => name === 'Vecdo' && title)
    desk('close', String(window.handle))
    await sleep(3_000)
    see(
      `After the X of the window: ${windows().some(({ name }) => name === 'Vecdo') ? 'it still shows' : 'it is hidden'}, and these run: ${named(ours())}`,
    )
    quit()
    await sleep(5_000)
    see(`After Vecdo ended, these run: ${named(ours())}`)
    await open()
    await setupShows()
    await sleep(5_000)
    const { title, says } = await screenNow()
    see(`Opened again, the setup: ${says}`)
    await shot('opened-again')
    closeBrowsers()
    if (!/^Which account do you have/.test(title)) throw new Error(`After a new start it says "${title}"`)
  },
  { blocks: false },
)

await step(
  'start-without',
  'A look around in Vecdo without any account',
  async ({ see, shot }) => {
    await forget()
    await open()
    await asked('^Which account do you have', 90)
    await view.click({ text: 'I have none of these' })
    await asked('^No account yet')
    await shot('none')
    await view.click({ text: 'Look around without one' })
    await vecdoShows()
    await sleep(2_000)
    see(`It shows: ${await shown()}`)
    await shot('no-account')
  },
  { blocks: false },
)

/** What the setup asks whoever has more than one account: whether others come, before it goes on. */
const CONNECTED = '^Your accounts are connected'
/** The setup of a new user who has the fakes, where the logins of Claude Code and Codex are found. */
const fakesShow = async (see) => {
  await forget()
  await open()
  const { says } = await asked(CONNECTED, 120)
  see(says)
}
await step('fakes', 'The agents of the tests in the place of the real ones, signed in', async ({ see, shot }) => {
  await endAll()
  putFakes()
  await fakesShow(see)
  await shot('signed-in')
})

/**
 * The whole sign-in of Antigravity, the one that Vecdo does itself. `how`: the user closes the browser before it is over,
 * or goes on with a code.
 */
const antigravity = async (see, shot, how = '') => {
  closeBrowsers()
  const known = new Set(programs().map(({ pid }) => pid))
  const page = await signIn(see, AGENTS[2], known)
  await sleep(4_000)
  if (how === 'closed') closeBrowsers()
  if (how === 'code') await giveCode(see, shot, AGENTS[2], known, 'a-code')
  else await comeBack(see, page, { code: 'fake' })
  // Where it can still be added, its row says what it needs, and not what Vecdo calls it.
  const done = await follow(
    see,
    60,
    ({ title, says }) => new RegExp(CONNECTED).test(title) && /calls it Antigravity/.test(says),
  )
  await sleep(2_000)
  await shot('signed-in')
  if (!done) throw new Error(`Antigravity is not signed in: ${(await screenNow())?.says}`)
}
await step(
  'fakes-antigravity-code',
  'The sign-in of Antigravity with a code, as for a browser that cannot come back',
  ({ see, shot }) => antigravity(see, shot, 'code'),
  { blocks: false },
)
let signedIn = false
await step('fakes-antigravity', 'The sign-in of Antigravity, and the browser stays open', async ({ see, shot }) => {
  // With a code it was signed in, so this is a new user again.
  await fakesShow(see)
  await antigravity(see, shot)
  signedIn = true
})
if (!signedIn)
  await step('fakes-antigravity-closed', 'The same once more, with the browser closed', ({ see, shot }) =>
    antigravity(see, shot, 'closed'),
  )
closeBrowsers()

await step('start', 'The other two questions of the setup, and Start', async ({ see, shot }) => {
  await throughSetup(see, shot, PROJECTS[0])
  await sleep(2_000)
  see(`It shows: ${await shown()}`)
  await shot('first-screen')
})
await step(
  'projects',
  'Three folders: with Git, without it, and with a space and Burmese letters',
  async ({ see, shot }) => {
    for (const project of PROJECTS.slice(1)) await addFolder(see, project)
    await shot('projects')
    const all = await reading((client) => client.request('project.list', {}))
    for (const { name, path, git } of all) see(`${name}: ${path}, git: ${git}`)
    const missing = PROJECTS.filter(({ path }) => !all.some((project) => project.path === path))
    if (missing.length > 0) throw new Error(`Not there: ${missing.map(({ name }) => name).join(', ')}`)
  },
)

if (!GUARD) {
  await hi(AGENTS[1], PROJECTS[1], ', on a Windows without the guard', 'no-guard', { told: /Full access/ })
  await fullAccess(PROJECTS)
}
// Every task needs Git, and a new user does not know that.
await step('no-git', 'There is no Git when the first task starts', async ({ see }) => {
  await noGit(see)
  await vecdoShows()
})
await hi(AGENTS[1], PROJECTS[0], ', without Git on the computer', 'no-git', { git: false })
await hi(AGENTS[1], PROJECTS[1], ', without Git on the computer', 'no-git-folder', { git: false })
await step('git', 'Git is installed, and Vecdo is opened again', async ({ see }) => {
  await ask('git')
  await endAll()
  await open()
  await vecdoShows()
  see(`Git: ${JSON.stringify(await reading((client) => client.request('git.find', {})))}`)
})
for (const agent of AGENTS) await hi(agent, PROJECTS[0], '', 'git')
await hi(AGENTS[0], PROJECTS[1], '', 'folder')
await hi(AGENTS[1], PROJECTS[2], '', 'burmese')

await openBrowsers()
for (const agent of AGENTS) await hi(agent, PROJECTS[0], ' while a browser is open', 'browser', { browser: true })
closeBrowsers()

await step('stop', 'Stop while an agent works, a word to it after that, and going on', async ({ see, shot }) => {
  const sent = await send('wait', { project: PROJECTS[0].name, agent: AGENTS[1] })
  const chat = await ending(sent, 60, ({ status }) => status === 'running')
  await sleep(4_000)
  seePriority(see, 'The agent that works', agentPrograms(AGENTS[1]), true)
  const began = Date.now()
  await view.click({ text: 'Stop' })
  const stopped = await ending(sent, 30, ({ status }) => status !== 'running')
  see(`${stopped.status} after ${Date.now() - began} ms`)
  await shot('stopped')
  const after = (turn) =>
    ending(sent, 60, ({ status, lastTurn }) => status !== 'running' && lastTurn?.id !== turn.lastTurn?.id)
  await view.click({ selector: '[data-composer]' })
  await view.type('HI again')
  await view.click({ text: 'Send' })
  // That asks for no work, so it is answered and the task stays stopped, until the user has it go on.
  const again = await after(chat)
  see(`${again.status}: ${again.lastTurn?.result}`)
  await shot('answered')
  if (again.status !== 'paused' || !again.lastTurn?.result?.endsWith('HI again'))
    throw new Error(`It was not answered, or it goes on: ${again.lastTurn?.failure?.message ?? again.status}`)
  await sleep(1_000)
  await view.click({ text: 'Continue' })
  const on = await after(again)
  see(`${on.status}: ${on.lastTurn?.result}`)
  await shot('went-on')
  if (on.status !== 'finished') throw new Error(`It did not go on: ${on.lastTurn?.failure?.message ?? on.status}`)
})

await step('close-while-working', 'Vecdo is closed and opened again while an agent works', async ({ see, shot }) => {
  const sent = await send('wait', { project: PROJECTS[0].name, agent: AGENTS[1] })
  await ending(sent, 60, ({ status }) => status === 'running')
  quit()
  await sleep(3_000)
  see(`After Vecdo ended, these run: ${named(ours())}`)
  const ms = await open()
  await vecdoShows()
  see(`The window was there after ${(ms / 1_000).toFixed(1)} s`)
  const chat = await ending(sent, 30, () => true)
  see(`The task is ${chat.status}`)
  await sleep(2_000)
  await shot('opened-again')
  if (chat.status !== 'running') throw new Error(`The task is ${chat.status}`)
})

await step(
  'session-ends',
  'Windows ends the session while an agent works, and the user comes back',
  async ({ see, shot }) => {
    await endAll()
    await open()
    await vecdoShows()
    await sleep(6_000)
    const chats = await reading((client) => client.request('chat.list', {}))
    see(`The tasks: ${chats.map(({ title, status }) => `${title}: ${status}`).join(', ')}`)
    see(`It shows: ${await shown()}`)
    await shot('after-session')
    const accounts = await reading((client) => client.request('account.list', {}))
    see(
      `The accounts: ${accounts.map(({ label, info }) => `${label}: ${info?.signedIn ? 'signed in' : 'not signed in'}`).join(', ')}`,
    )
    if (accounts.length !== 3) throw new Error('The accounts are gone')
  },
)

await givesWay()
await uninstall()
over()
