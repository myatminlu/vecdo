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
  closeBrowsers,
  comeBack,
  computer,
  desk,
  endAll,
  ending,
  follow,
  forget,
  fullAccess,
  GIT,
  GUARD,
  giveCode,
  givesWay,
  hi,
  INSTALLS,
  inGuard,
  inSetup,
  install,
  isOwnGit,
  local,
  log,
  named,
  open,
  openBrowsers,
  others,
  ours,
  over,
  PROJECTS,
  pagesInEdge,
  pagesWithin,
  programs,
  putFakes,
  quit,
  reading,
  START,
  seePriority,
  send,
  setUp,
  setup,
  setupShows,
  shown,
  signIn,
  step,
  uninstall,
  vecdo,
  vecdoShows,
  view,
  WAITS,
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
for (const { program } of AGENTS) if (existsSync(program)) log(`The first window had installed ${program} already`)

await step('first-start', 'The first start', async ({ see, shot }) => {
  see(`The window was there after ${((await open()) / 1_000).toFixed(1)} s`)
  await setupShows()
  see('The setup shows')
  await shot('setup')
})

await step('agents', 'The agents install by themselves', async ({ see, shot }) => {
  await sleep(4_000)
  await shot('installing')
  const all = await follow(see, 15 * 60, ({ rows }) =>
    rows.every(({ says }) => !INSTALLS.test(says) && !/not there|Looking for/.test(says)),
  )
  await shot('installed')
  const agents = await reading((client) => client.request('agent.list', {}))
  for (const { family, path, version, defaultLogin } of agents)
    see(`${family}: ${path ?? 'no program'} ${version ?? ''} ${JSON.stringify(defaultLogin)}`)
  const missing = AGENTS.filter(({ family }) => !agents.find((agent) => agent.family === family)?.version)
  if (!all) throw new Error('Not all were installed within 15 minutes')
  if (missing.length > 0) throw new Error(`Not installed: ${missing.map(({ name }) => name).join(', ')}`)
})

await inGuard('guard', 'The real agents start in the guard of Vecdo')
await openBrowsers('browser-early')
await inGuard('guard-browser', 'The real agents start in the guard while a browser is open', { browser: true })

for (const agent of AGENTS) {
  await step(
    `sign-in-${agent.family}`,
    `The sign-in of ${agent.name}, up to its page in the browser`,
    async ({ see, shot, screen }) => {
      closeBrowsers()
      const page = await signIn(see, agent, new Set(programs().map(({ pid }) => pid)))
      await sleep(4_000)
      screen('browser')
      await shot('waits')
      // The browser comes back and says that the user did not agree, as after "Cancel" on the page.
      await comeBack(see, page, { error: 'access_denied' })
      const all = await follow(see, 60, ({ rows }) => !WAITS.test(rows.find(({ name }) => name === agent.name).says))
      await shot('after-refusal')
      if (!all) throw new Error('60 s after the browser said no, Vecdo still waits for it')
    },
  )
}

await step('sign-in-cancel', 'The browser is closed without a sign-in', async ({ see, shot }) => {
  closeBrowsers()
  const [agent] = AGENTS
  await signIn(see, agent, new Set(programs().map(({ pid }) => pid)))
  await sleep(2_000)
  closeBrowsers()
  see('The user closed the browser')
  await sleep(10_000)
  const { rows, start } = await setUp()
  see(`After 10 s: ${rows[0].says} | Start: ${start}`)
  const buttons = (await view.buttons()).filter(({ disabled }) => !disabled).map(({ text }) => text)
  see(`What can be pressed: ${buttons.join(', ')}`)
  await shot('closed-browser')
  if (start === 'disabled')
    throw new Error('The button that starts Vecdo is dead while the sign-in waits for a browser that is closed')
  await view.click({ text: 'Cancel', near: agent.name, apart: others(agent.name) })
  const cancelled = await follow(see, 15, ({ rows }) => !WAITS.test(rows[0].says))
  await shot('cancelled')
  if (!cancelled) throw new Error('15 s after "Cancel" the sign-in still waits')
})

await step('sign-in-all', 'All sign-ins clicked, one right after the other', async ({ see, shot, screen }) => {
  // Who tried to sign in and opens Vecdo again does not see the setup any more, so this is a new user again.
  await forget()
  await open()
  await setupShows()
  await follow(see, 60, ({ rows }) => rows.every(({ says }) => /Sign in/.test(says)))
  const before = pagesInEdge()
  const opening = pagesWithin(40)
  const wrong = []
  for (const { name } of AGENTS)
    await view.click({ like: '^Sign in$', near: name, apart: others(name) }).catch((error) => wrong.push(error.message))
  see('Pressed all three')
  // Vecdo takes no press on a button that moved a moment before, like when the row above it begins to wait: a user sees
  // that nothing happened, and presses once more.
  await sleep(4_000)
  for (const { name } of AGENTS)
    if (!WAITS.test((await setUp()).rows.find((row) => row.name === name)?.says ?? ''))
      await view.click({ like: '^Sign in$', near: name, apart: others(name) }).then(
        () => see(`Nothing had happened at ${name}, pressed again`),
        () => {},
      )
  const pages = await opening
  for (const { name, url, at } of pages) see(`${name} opened ${url} after ${at} ms`)
  await setUp().then(({ rows, start }) => see(`${rows.map(({ says }) => says).join(' | ')} | Start: ${start}`))
  await shot('all')
  screen('all-screen')
  closeBrowsers()
  see('The user closed the browser')
  await sleep(2_000)
  const kept = [...pagesInEdge()].flatMap(([challenge, url]) => (before.has(challenge) ? [] : [url]))
  for (const url of kept) see(`Edge itself has written down ${url}`)
  for (const { name, page } of AGENTS)
    if (![...pages.map(({ url }) => url), ...kept].some((url) => page.test(url)))
      wrong.push(`The page of ${name} did not open`)
  // Where there is no Cancel, they can only wait until Vecdo gives up.
  for (const { name } of AGENTS)
    await view.click({ text: 'Cancel', near: name, apart: others(name) }, 2).then(
      () => see(`Cancelled that of ${name}`),
      () => see(`The sign-in of ${name} has no Cancel`),
    )
  const all = await follow(see, 7 * 60, ({ rows }) => rows.every(({ says }) => !WAITS.test(says)))
  await shot('all-over')
  if (wrong.length > 0) throw new Error(wrong.join('. '))
  if (!all) throw new Error('After 7 minutes a sign-in still waits')
})

await step('git-install', 'Git, from the setup', async ({ see, shot, screen }) => {
  // Vecdo gets it by itself, or the user has to press "Install".
  await view.click({ text: 'Install', near: GIT, apart: AGENTS.map(({ name }) => name) }, 3).then(
    () => see(`The user pressed "Install" of ${GIT}`),
    () => see('There is nothing to press'),
  )
  await sleep(15_000)
  screen('asks')
  const over = await follow(see, 15 * 60, ({ git }) => !INSTALLS.test(git))
  await shot('git')
  const { path } = await reading((client) => client.request('git.find', {}))
  see(`Git: ${path}`)
  if (path) await noGit(see)
  if (!over || !path) throw new Error('Git is not installed')
})

await step(
  'close-in-the-middle',
  'Vecdo is closed while a sign-in waits',
  async ({ see, shot }) => {
    await view.click({ like: '^(Sign in|Try again|Retry)$', near: 'Claude Code', apart: others('Claude Code') }, 90)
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
    await sleep(5_000)
    const inSetupAgain = await inSetup()
    const { rows, start } = await setUp()
    see(
      inSetupAgain
        ? `Opened again, the setup: ${rows.map(({ says }) => says).join(' | ')} | Start: ${start}`
        : `Opened again, no setup any more: ${await shown()}`,
    )
    await shot('opened-again')
    closeBrowsers()
    if (inSetupAgain && WAITS.test(rows[0].says)) throw new Error('It says "Signing in" after a new start')
  },
  { blocks: false },
)

await step(
  'start-without',
  'Into Vecdo without any sign-in',
  async ({ see, shot }) => {
    await forget()
    await open()
    await setupShows()
    await view.click({ like: START }, 60)
    await vecdoShows()
    await sleep(2_000)
    see(`It shows: ${await shown()}`)
    await shot('no-account')
  },
  { blocks: false },
)

/** The setup of a new user who has the fakes, where the logins of Claude Code and Codex are found. */
const fakesShow = async (see) => {
  await forget()
  await open()
  await setupShows()
  await follow(see, 60, ({ rows }) => /Signed in/.test(rows[0].says) && /Signed in/.test(rows[1].says))
}
await step('fakes', 'The agents of the tests in the place of the real ones, signed in', async ({ see, shot }) => {
  await endAll()
  putFakes()
  await fakesShow(see)
  await shot('signed-in')
  const { rows } = await setUp()
  if (!/Signed in/.test(rows[0].says) || !/Signed in/.test(rows[1].says)) throw new Error('They are not signed in')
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
  const done = await follow(see, 60, ({ rows }) => !WAITS.test(rows[2].says))
  await sleep(2_000)
  await shot('signed-in')
  const { rows } = await setUp()
  if (!done || !/Signed in/.test(rows[2].says)) throw new Error(`Antigravity is not signed in: ${rows[2].says}`)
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

await step(
  'projects',
  'Three folders: with Git, without it, and with a space and Burmese letters',
  async ({ see, shot }) => {
    for (const project of PROJECTS) await addFolder(see, project)
    await shot('projects')
    await view.click({ like: START }, 30)
    await vecdoShows()
    await sleep(2_000)
    await shot('first-screen')
    for (const { name, path, git } of await reading((client) => client.request('project.list', {})))
      see(`${name}: ${path}, git: ${git}`)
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

await step('stop', 'Stop while an agent works, and going on', async ({ see, shot }) => {
  const sent = await send('wait', { project: PROJECTS[0].name, agent: AGENTS[1] })
  const chat = await ending(sent, 60, ({ status }) => status === 'running')
  await sleep(4_000)
  seePriority(see, 'The agent that works', agentPrograms(AGENTS[1]), true)
  const began = Date.now()
  await view.click({ text: 'Stop' })
  const stopped = await ending(sent, 30, ({ status }) => status !== 'running')
  see(`${stopped.status} after ${Date.now() - began} ms`)
  await shot('stopped')
  await view.click({ selector: '[data-composer]' })
  await view.type('HI again')
  await view.click({ text: 'Send' })
  const again = await ending(
    sent,
    60,
    ({ status, lastTurn }) => status !== 'running' && lastTurn?.id !== chat.lastTurn?.id,
  )
  see(`${again.status}: ${again.lastTurn?.result}`)
  await shot('went-on')
  if (again.status !== 'finished')
    throw new Error(`It did not go on: ${again.lastTurn?.failure?.message ?? again.status}`)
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
