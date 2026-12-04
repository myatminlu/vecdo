import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { EngineClient } from '@vecdo/client'
import { type Account, type Chat, CONTINUE, Family, percentLeft, type Workspace } from '@vecdo/protocol'
import { parseAnswer } from './answer.ts'
import { editText } from './edit.ts'
import { stopEngine, useEngine } from './engine.ts'
import { bold, dim, follow, printAccounts, printDecision } from './print.ts'

const HELP = `
${bold('vecdo')}: run coding agents on all your accounts

  vecdo accounts                          what is left on every account
  vecdo accounts add claude "Work"        add an account and sign in with the browser
  vecdo accounts add codex "Work"
  vecdo accounts login <account>          sign in again
  vecdo auto-switch on                    at a limit, go on with the account that has the most left
  vecdo auto-switch off

  vecdo new "what to do"                  start a task in the repository you are in
  vecdo tasks                             all tasks
  vecdo say <task> "message"              continue a task
  vecdo continue                          go on with everything that was cut off
  vecdo continue <task>
  vecdo watch <task>                      show a task from the start
  vecdo stop <task>
  vecdo undo <task>                       put the files back to before the last message
  vecdo decisions                         what agents wait for, in all tasks
  vecdo answer <task> <answer>            a number, or your own words

  vecdo edit rules                        what agents have to follow in this repository
  vecdo edit rules --all                  the same for all projects
  vecdo edit style                        how agents talk to you, for all projects
  vecdo edit memory                       what agents have learned about this repository
  vecdo notes                             all that agents know about this repository
  vecdo notes <task>                      what was asked and done in a task

  vecdo quit                              stop the engine and everything that runs

Options
  -a, --account <name>   use this account, like "Work" or "codex/Work"
  -m, --model <name>     use this model
  -p, --project <path>   the repository of a new task, instead of the current folder
      --default          for "accounts add": the login you already have in the terminal
      --home <folder>    for "accounts add": a login folder you already have
      --all              for "edit rules": all projects
`

const OPTIONS = {
  account: { type: 'string', short: 'a' },
  model: { type: 'string', short: 'm' },
  project: { type: 'string', short: 'p' },
  default: { type: 'boolean' },
  home: { type: 'string' },
  all: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const

const { values: options, positionals } = readArguments()

function readArguments() {
  try {
    return parseArgs({ allowPositionals: true, options: OPTIONS })
  } catch (error) {
    console.error((error as Error).message)
    process.exit(1)
  }
}

const commands: Record<string, (client: EngineClient, args: string[]) => Promise<void>> = {
  async accounts(client, [action, ...rest]) {
    if (action === 'add') return addAccount(client, rest)
    if (action === 'login') return signIn(client, pickAccount(await client.request('account.list', {}), rest[0]))
    if (action) throw new Error(`Unknown: accounts ${action}`)
    await showAccounts(client)
  },

  async 'auto-switch'(client, [value]) {
    if (value !== 'on' && value !== 'off') throw new Error('Say "vecdo auto-switch on" or "vecdo auto-switch off".')
    await client.request('settings.set', { autoSwitch: value === 'on' })
    if (value === 'off') return console.log('At a limit, tasks stop and wait for you.')
    console.log('At a limit, tasks go on with the account of the same agent that has the most left.')
    console.log(dim('The terms of OpenAI forbid going around limits, and those of Anthropic are not clear about it.'))
    console.log(dim('An account could be blocked. Turn this off again with: vecdo auto-switch off'))
  },

  async new(client, words) {
    const text = words.join(' ').trim()
    if (!text) throw new Error('Say what to do: vecdo new "Fix the login"')
    const accounts = await client.request('account.list', {})
    const project = await projectHere(client)
    const account = options.account
      ? pickAccount(accounts, options.account)
      : await accountWithMostLeft(client, accounts)
    const model = options.model ?? (await defaultModel(client, account))
    const name = text.split('\n')[0]?.slice(0, 60).trim() ?? text
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    console.log(`Task ${bold(taskName(workspace))} in ${project.name}`)
    await run(client, accounts, chat, workspace, { accountId: account.id, model, text })
  },

  async say(client, [name, ...words]) {
    const text = words.join(' ').trim()
    const { chat, workspace } = await findTask(client, name)
    if (!text) throw new Error(`Say something: vecdo say ${taskName(workspace)} "Also add a test"`)
    const accounts = await client.request('account.list', {})
    await run(client, accounts, chat, workspace, { ...(await sameAgain(client, accounts, chat)), text })
  },

  async continue(client, [name]) {
    const accounts = await client.request('account.list', {})
    if (name) {
      const { chat, workspace } = await findTask(client, name)
      const turn = { ...(await sameAgain(client, accounts, chat)), text: CONTINUE }
      return run(client, accounts, chat, workspace, turn)
    }
    const workspaces = await client.request('workspace.list', {})
    const cutOff = (await client.request('chat.list', {})).flatMap((chat) => {
      const workspace = workspaces.find((w) => w.id === chat.workspaceId)
      return workspace && chat.lastTurn?.status === 'interrupted' ? [{ chat, workspace }] : []
    })
    if (cutOff.length === 0) return console.log('Nothing was cut off. To go on with a task: vecdo continue <task>')
    for (const { chat, workspace } of cutOff) {
      const turn = { ...(await sameAgain(client, accounts, chat)), text: CONTINUE }
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, ...turn })
      console.log(`${bold(taskName(workspace))} goes on. ${dim(`See it: vecdo watch ${taskName(workspace)}`)}`)
    }
  },

  async edit(client, [what = '']) {
    if (!['rules', 'style', 'memory'].includes(what)) throw new Error('You can edit: rules, style, memory')
    const forAll = what === 'style' || (what === 'rules' && options.all)
    const project = forAll ? null : await projectHere(client)
    const scope = project ? { projectId: project.id } : {}
    const name = `${what}.md`
    const before = (await client.request('context.read', scope)).find((file) => file.name === name)?.text ?? ''
    const text = await editText(before, name)
    if (text === before) return console.log('Nothing changed.')
    await client.request('context.write', { ...scope, name, text })
    console.log(`Saved the ${what} for ${project?.name ?? 'all projects'}. Agents get it with the next message.`)
  },

  async notes(client, [name]) {
    const scope = name
      ? { workspaceId: (await findTask(client, name)).workspace.id }
      : { projectId: (await projectHere(client)).id }
    const files = await client.request('context.read', scope)
    for (const { name, text } of files.filter(({ text }) => text.trim())) {
      console.log(`\n${dim(`--- ${name}`)}\n${text.trim()}`)
    }
  },

  async watch(client, [name]) {
    const { chat, workspace } = await findTask(client, name)
    detachOnInterrupt(workspace)
    await follow(client, chat.id, 0, await client.request('account.list', {}), taskName(workspace))
    printPlace(workspace)
  },

  async stop(client, [name]) {
    const { chat, workspace } = await findTask(client, name)
    if (chat.lastTurn?.status !== 'running') return console.log(`${taskName(workspace)} is not running.`)
    await client.request('turn.stop', { id: chat.lastTurn.id })
    console.log(`Stopped ${taskName(workspace)}.`)
  },

  async undo(client, [name]) {
    const { chat, workspace } = await findTask(client, name)
    if (!chat.lastTurn) throw new Error(`Nothing was done in ${taskName(workspace)} yet.`)
    await client.request('turn.undo', { id: chat.lastTurn.id })
    console.log(`The files are as they were before: ${chat.lastTurn.text.split('\n')[0]}`)
  },

  async decisions(client) {
    const [waiting, chats, workspaces] = await Promise.all([
      client.request('decision.list', { status: 'waiting' }),
      client.request('chat.list', {}),
      client.request('workspace.list', {}),
    ])
    if (waiting.length === 0) return console.log('Nobody waits for you.')
    for (const decision of waiting) {
      const chat = chats.find((c) => c.id === decision.chatId)
      const workspace = workspaces.find((w) => w.id === chat?.workspaceId)
      console.log(`\n${dim(workspace ? taskName(workspace) : 'unknown task')}\n${bold(decision.title)}`)
      printDecision(decision)
    }
    console.log(dim('\nAnswer with: vecdo answer <task> <number or your own words>'))
  },

  async answer(client, [name, ...words]) {
    const { chat, workspace } = await findTask(client, name)
    const waiting = await client.request('decision.list', { status: 'waiting' })
    const decision = waiting.find((d) => d.chatId === chat.id)
    if (!decision) throw new Error(`${taskName(workspace)} does not wait for an answer.`)
    if (words.length === 0) {
      console.log(bold(decision.title))
      return printDecision(decision)
    }
    const answer = parseAnswer(decision, words.join(' '))
    await client.request('decision.answer', { id: decision.id, answer })
    console.log(`${decision.title} ${bold(answer)}`)
  },

  async tasks(client) {
    const [projects, workspaces, chats, accounts, waiting] = await Promise.all([
      client.request('project.list', {}),
      client.request('workspace.list', {}),
      client.request('chat.list', {}),
      client.request('account.list', {}),
      client.request('decision.list', { status: 'waiting' }),
    ])
    if (chats.length === 0) return console.log('No tasks yet. Start one: vecdo new "Fix the login"')
    for (const project of projects) {
      const inProject = workspaces.filter((w) => w.projectId === project.id)
      if (inProject.length) console.log(`\n${bold(project.name)} ${dim(project.path)}`)
      const width = Math.max(...inProject.map((w) => taskName(w).length))
      for (const workspace of inProject) {
        const chat = chats.findLast((c) => c.workspaceId === workspace.id)
        const turn = chat?.lastTurn
        const status = waiting.some((d) => d.chatId === chat?.id) ? 'waiting' : (turn?.status ?? 'empty')
        const account = accounts.find((a) => a.id === turn?.accountId)
        const who = account ? `${account.family} ${account.label}` : ''
        console.log(`  ${taskName(workspace).padEnd(width)}  ${status.padEnd(11)}  ${dim(who)}`)
      }
    }
    if (chats.some((chat) => chat.lastTurn?.status === 'interrupted')) {
      console.log(dim('\nGo on with what was interrupted: vecdo continue'))
    }
  },
}

async function showAccounts(client: EngineClient): Promise<void> {
  const accounts = await client.request('account.list', {})
  if (accounts.length === 0) {
    console.log('No accounts yet. Add the login you already use in the terminal:\n')
    console.log('  vecdo accounts add claude "Main" --default\n  vecdo accounts add codex "Main" --default')
    return
  }
  const notes = new Map<string, string>()
  const checked = await Promise.all(
    accounts.map((account) =>
      client.request('account.check', { id: account.id }).catch((error: Error) => {
        notes.set(account.id, error.message)
        return account
      }),
    ),
  )
  printAccounts(checked, notes)
  const { autoSwitch } = await client.request('settings.get', {})
  console.log(dim(`\nSwitching by itself at a limit is ${autoSwitch ? 'on' : 'off'}.`))
}

async function addAccount(client: EngineClient, [agent, label]: string[]): Promise<void> {
  const family = Family.safeParse(agent)
  if (!family.success || !label) throw new Error('Say which agent and a name: vecdo accounts add claude "Work"')
  const home = options.default ? { home: null } : options.home ? { home: resolve(options.home) } : {}
  const account = await client.request('account.add', { id: randomUUID(), family: family.data, label, ...home })
  const { info } = await client.request('account.check', { id: account.id })
  if (info?.signedIn) console.log(`Added ${account.family} ${label}, signed in as ${info.email ?? 'unknown'}.`)
  else await signIn(client, account)
}

async function signIn(client: EngineClient, account: Account): Promise<void> {
  console.log(`Your browser opens the sign-in page for ${bold(`${account.family} ${account.label}`)}.`)
  console.log(dim('Sign in there with the right account. If another one is open, sign out of the website first.'))
  const { info } = await client.request('account.login', { id: account.id })
  console.log(`Signed in as ${info?.email ?? 'unknown'}.`)
}

function pickAccount(accounts: Account[], wanted = ''): Account {
  const [family, label] = wanted.includes('/') ? wanted.split('/', 2) : [null, wanted]
  const same = (a: string, b = '') => a.toLowerCase() === b.toLowerCase()
  const matches = accounts.filter((a) => same(a.label, label) && (family === null || same(a.family, family)))
  if (matches.length === 1 && matches[0]) return matches[0]
  const names = (matches.length ? matches : accounts).map((a) => `${a.family}/${a.label}`).join(', ')
  if (matches.length) throw new Error(`Which one do you mean: ${names}?`)
  throw new Error(`There is no account "${wanted}". You have: ${names || 'none yet'}`)
}

/** Stays with the agent of the first account, because agents differ more than accounts. */
async function accountWithMostLeft(client: EngineClient, accounts: Account[]): Promise<Account> {
  const family = accounts[0]?.family
  const same = accounts.filter((a) => a.family === family)
  const checked = await Promise.all(same.map((a) => client.request('account.check', { id: a.id }).catch(() => a)))
  const left = (a: Account) => percentLeft(a.info?.limits ?? [], a.info?.models.find((m) => m.isDefault)?.id ?? null)
  const [best] = checked.filter((a) => a.info?.signedIn).sort((a, b) => left(b) - left(a))
  if (!best) throw new Error('No account is signed in. See: vecdo accounts')
  return best
}

async function defaultModel(client: EngineClient, account: Account): Promise<string> {
  const { info } = account.info ? account : await client.request('account.check', { id: account.id })
  const model = info?.models.find((m) => m.isDefault)?.id
  if (!model) throw new Error(`${account.label} is not signed in. Use: vecdo accounts login "${account.label}"`)
  return model
}

/** The account and the model of the last message, or those of the options. */
async function sameAgain(client: EngineClient, accounts: Account[], { lastTurn }: Chat) {
  const account = options.account
    ? pickAccount(accounts, options.account)
    : (accounts.find((a) => a.id === lastTurn?.accountId) ?? (await accountWithMostLeft(client, accounts)))
  const model = options.model ?? lastTurn?.model ?? (await defaultModel(client, account))
  return { accountId: account.id, model }
}

/** The repository in the current folder. Adding it again changes nothing. */
const projectHere = (client: EngineClient) =>
  client.request('project.add', { id: randomUUID(), path: resolve(options.project ?? '.') })

async function run(
  client: EngineClient,
  accounts: Account[],
  chat: Chat,
  workspace: Workspace,
  turn: { accountId: string; model: string; text: string },
): Promise<void> {
  detachOnInterrupt(workspace)
  const { lastSeq } = chat
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, ...turn })
  if (!(await follow(client, chat.id, lastSeq, accounts, taskName(workspace)))) process.exitCode = 1
  printPlace(workspace)
}

/** Control-C leaves the task running. */
function detachOnInterrupt(workspace: Workspace): void {
  const name = taskName(workspace)
  process.once('SIGINT', () => {
    console.log(dim(`\nThe task keeps running. See it: vecdo watch ${name}   Stop it: vecdo stop ${name}`))
    process.exit(0)
  })
}

const taskName = (workspace: Workspace) => workspace.branch.replace(/^vecdo\//, '')

const printPlace = (workspace: Workspace) =>
  console.log(
    dim(`Folder ${workspace.path}\nBranch ${workspace.branch}   Go on: vecdo say ${taskName(workspace)} "..."`),
  )

async function findTask(client: EngineClient, name?: string): Promise<{ chat: Chat; workspace: Workspace }> {
  if (!name) throw new Error('Which task? See: vecdo tasks')
  const [projects, workspaces] = await Promise.all([
    client.request('project.list', {}),
    client.request('workspace.list', {}),
  ])
  const full = (w: Workspace) => `${projects.find((p) => p.id === w.projectId)?.name}/${taskName(w)}`
  const matches = workspaces.filter((w) => taskName(w) === name || full(w) === name)
  const [workspace] = matches
  if (!workspace) throw new Error(`There is no task "${name}". See: vecdo tasks`)
  if (matches.length > 1) throw new Error(`Which one do you mean: ${matches.map(full).join(', ')}?`)
  const chat = (await client.request('chat.list', { workspaceId: workspace.id })).at(-1)
  if (!chat) throw new Error(`The task "${name}" was not started completely. Start it again: vecdo new "..."`)
  return { chat, workspace }
}

async function main([name, ...args]: string[]): Promise<void> {
  if (options.help || name === undefined) return console.log(HELP)
  if (name === 'quit') {
    return console.log((await stopEngine()) ? 'The engine is stopped.' : 'The engine was not running.')
  }
  const command = Object.hasOwn(commands, name) ? commands[name] : undefined
  if (!command) throw new Error(`Unknown command "${name}". See: vecdo --help`)
  const client = await useEngine()
  try {
    await command(client, args)
  } finally {
    client.close()
  }
}

try {
  await main(positionals)
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
