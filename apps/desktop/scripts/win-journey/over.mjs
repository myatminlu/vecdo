// The way of a user who is in the middle of the setup of an older Vecdo and opens the installer of a newer one: they come
// out of the setup, what they had is still there, and an agent answers. A sign-in waits in the setup, for which its page
// is open in the browser: with 0.1.7 "Start using Vecdo" is dead then, and nothing cancels it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AGENTS,
  addFolder,
  ask,
  before,
  closeBrowsers,
  computer,
  data,
  follow,
  forget,
  fullAccess,
  GUARD,
  hi,
  inSetup,
  install,
  inVecdo,
  leave,
  named,
  open,
  openBrowsers,
  ours,
  over,
  PROJECTS,
  programs,
  putFakes,
  quit,
  reading,
  START,
  setUp,
  setup,
  setupShows,
  shown,
  signIn,
  step,
  uninstall,
  until,
  vecdo,
  vecdoShows,
  version,
  view,
} from './user.mjs'

const projects = () => reading((client) => client.request('project.list', {}))
const accounts = () => reading((client) => client.request('account.list', {}))
const words = async () =>
  `projects: ${(await projects()).map(({ name }) => name).join(', ') || 'none'}; accounts: ${(await accounts()).map(({ label, info }) => `${label} ${info?.signedIn ? 'signed in' : 'not signed in'}`).join(', ') || 'none'}`
const marker = join(data, 'journey.txt')

await computer()
await ask('git')
await install('install-before', 'The installer of the version before', before)
if (!existsSync(vecdo)) over()
await forget()

let had = []
await step('setup-before', 'The setup before, left while a sign-in waits', async ({ see, shot, screen }) => {
  putFakes()
  await open()
  await setupShows()
  writeFileSync(marker, 'kept')
  await follow(see, 60, ({ rows }) => /Signed in/.test(rows[0].says) && /Signed in/.test(rows[1].says))
  await addFolder(see, PROJECTS[0])
  closeBrowsers()
  // On a Windows with the guard 0.1.7 does not get as far as the page.
  await signIn(see, AGENTS[2], new Set(programs().map(({ pid }) => pid))).catch((error) => see(error.message))
  const { rows, start } = await setUp()
  see(`${rows.map(({ says }) => says).join(' | ')} | Start: ${start}`)
  await shot('waits')
  screen('screen')
  had = await projects()
  see(await words())
  see(`These run: ${named(ours())}`)
})
leave()

await install('install-newer', 'The newer installer over it, while Vecdo runs', setup)

await step('out-of-setup', 'The user comes out of the setup, with what they had', async ({ see, shot }) => {
  see(`These run: ${named(ours())}`)
  // The one that the installer opened has no debugging port. Its engine goes on.
  quit()
  await open()
  await until('The setup or the sidebar', async () => (await inSetup()) || (await inVecdo()), 90)
  see(`${version()} shows ${(await inSetup()) ? 'the setup' : 'the sidebar'}`)
  await shot('opened')
  if (await inSetup()) {
    await follow(see, 60, ({ rows, start }) => start === 'can be pressed' && /Signed in/.test(rows[0].says))
    await shot('setup')
    await view.click({ like: START }, 60)
    await vecdoShows()
  }
  see(`It shows: ${await shown()}`)
  see(await words())
  await shot('in-vecdo')
  const now = await projects()
  const gone = had.filter(({ path }) => !now.some((project) => project.path === path))
  if (gone.length > 0) throw new Error(`Projects are gone: ${gone.map(({ name }) => name).join(', ')}`)
  if (!existsSync(marker) || readFileSync(marker, 'utf8') !== 'kept') throw new Error('The data of Vecdo is gone')
  if (!(await accounts()).some(({ info }) => info?.signedIn))
    throw new Error('Claude Code and Codex were signed in before, and now no agent is')
})

if (!GUARD) await fullAccess([PROJECTS[0]])
await openBrowsers()
for (const agent of AGENTS.slice(0, 2))
  await hi(agent, PROJECTS[0], ' after the newer installer, while a browser is open', 'newer', { browser: true })
closeBrowsers()

await uninstall()
over()
