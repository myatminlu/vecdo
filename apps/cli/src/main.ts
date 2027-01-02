// First of all: no signal opens a debugger in `vecdo`, which holds the key of the engine.
import '@vecdo/engine/no-debugger-signal'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { EngineClient } from '@vecdo/client'
import { openEngine, stopEngine } from '@vecdo/engine/launch'
import {
  type Account,
  AT_ONCE,
  type Automation,
  atTime,
  type Chat,
  CONTINUE,
  type DeciderSettings,
  type Decision,
  DocsAnswer,
  type DocsOffer,
  DocsSetting,
  Effort,
  FAMILY_NAMES,
  Family,
  type FoundProject,
  FULL_PERMISSION,
  hasFullPermission,
  isLookedFirst,
  isOutOfSight,
  linedWords,
  newTaskModel,
  type Passed,
  PERMISSION,
  SecretName,
  STATE_NAMES,
  turningOn,
  type Workspace,
} from '@vecdo/protocol'
import { parseAnswer, readSecret } from './answer.ts'
import { asideNote, describeAside, describeAsides, describeLeftOut, findAside, leftOutNote } from './aside.ts'
import { beginPermission } from './begin.ts'
import { answeredDocs, describeDocs, describeOffer, offeredDocs } from './docs.ts'
import { editText } from './edit.ts'
import { describeLog, LOG_ROWS, logAsJson } from './log.ts'
import { describePausing, pauseFrom } from './pause-time.ts'
import {
  askDone,
  bold,
  describeAgents,
  describeApplied,
  describeAsking,
  describeAutomations,
  describeBranches,
  describeBudget,
  describeChecks,
  describeCi,
  describeDecider,
  describeDeciderLog,
  describeFound,
  describeFoundChats,
  describeNonstop,
  describeReview,
  describeRisk,
  describeServers,
  describeSkills,
  describeSync,
  describeTakenOut,
  describeTelemetry,
  dim,
  follow,
  home,
  printAccounts,
  printDecision,
} from './print.ts'
import { copySecret } from './secret.ts'
import {
  accountWithMostLeft,
  createTask,
  cutOffTasks,
  defaultModel,
  endTask,
  findTask,
  goOnAsAsked,
  inSight,
  leftStopped,
  listTasks,
  needsOf,
  pauseTasks,
  projectAt,
  resumeTasks,
  STOPPED_ASKS,
  standsNow,
  startingChoice,
  taskName,
} from './tasks.ts'
import { openApp } from './ui/app.ts'

const HELP = `
${bold('vecdo')}: run coding agents on all your accounts

  vecdo                                   open the interactive screen

  vecdo accounts                          what is left on every account
  vecdo accounts add claude "Work"        add an account and sign in with the browser
  vecdo accounts add codex "Work"
  vecdo accounts add antigravity "Google" there is one account for this computer
  vecdo accounts add claude "Key" --key --budget 20
                                          an API key, with its budget in US dollars a month. Used only where you choose
                                          it. As far as its budget nobody is asked, and at the end of it its tasks stop
  vecdo accounts budget <account> 30      change the monthly budget of an API key
  vecdo accounts key <account>            replace the API key
  vecdo accounts login <account>          sign in again
  vecdo accounts rename <account> "New"   give it another name
  vecdo accounts pause <account>          Vecdo does not choose it by itself any more. You can still choose it yourself.
                                          What works on it finishes, with --stop it stops and goes on elsewhere
  vecdo accounts pause <account> week     15 minutes before its week starts again, or at a time: "2026-12-23 08:45".
                                          What works on it then stops, and goes on with another account when
                                          auto-switch is on, else it waits for: vecdo resume
  vecdo accounts resume <account>         Vecdo may choose it again. Also takes a pause back that is still to come
  vecdo accounts separate <account>       give the account of your terminal a folder of its own (sign in once more)
  vecdo accounts remove <account>         remove it from Vecdo. Old chats keep its name, its folder stays
  vecdo auto-switch on                    at a limit, go on with the account that has the most left
  vecdo auto-switch off

  vecdo agents                            the CLIs on this computer, and whether they are signed in
  vecdo models                            the models of each agent, and the one new tasks start with
  vecdo models <agent> <model> [effort]   start new tasks with this model, like: vecdo models claude opus high
  vecdo models <agent> auto               start them with the default model of the CLI again
  vecdo agents use <agent> <program>      use this program for an agent, like: vecdo agents use claude ~/bin/claude
  vecdo agents use <agent> auto           let Vecdo find it again
  vecdo agents telemetry off              Claude Code sends Anthropic no usage metrics and error reports. It then also
                                          loses older models and some commands, like /ultrareview. On: it sends them
  vecdo import                            the repositories that have chats of Claude Code and Codex
  vecdo import <name> ...                 add them, also with --all
  vecdo chats                             the chats of Claude Code and Codex in this repository, numbered
  vecdo chats open <number>               go on with one of them as a task. The chat itself stays where it is

  vecdo new "what to do"                  start a task in the repository you are in, on a new branch
  vecdo new "what to do" --from <branch>  the new branch starts from this one, not from the current one
  vecdo new "what to do" --branch <name>  go on with a branch that is there already, without a new one
  vecdo new "what to do" --also <folder>  it may change this other repository of the project too, on a branch of its own
  vecdo also <task> <folder>              let a task change another repository of its project too, from its next message
  vecdo branches                          the branches of the repository, newest first, who has them, and how far
                                          each is from origin, like GitHub: ↓ behind, ↑ not pushed
  vecdo branches sync                     get what is new on origin, and bring forward the branches that are only behind
  vecdo tasks                             all tasks but what you hid or archived in the app. With --hidden or
                                          --archived only those. A message to a hidden one shows it again
  vecdo say <task> "message"              continue a task
  vecdo continue                          go on with everything that was cut off
  vecdo continue <task>
  vecdo watch <task>                      show a task from the start
  vecdo diff <task> [file]                what the task has changed, also what is not committed
  vecdo stop <task>
  vecdo enough <task>                     mark it as done as it is: its checks, review and fixes end, and nothing goes on
                                          there by itself until you write there. It asks first where something runs.
                                          Take it back: vecdo enough <task> undo
  vecdo docs                              whether finished work asks once to bring documents of this project up to date, like
                                          the README, and which tasks ask now. Change it: vecdo docs ask, always or never
  vecdo docs <task> yes                   its agent does that on the branch of the task. Or: no, or always in this project
  vecdo pause                             pause everything that works, at a safe point: each agent ends its step first.
                                          Questions are kept, and follow-ups and automations are held until you resume
  vecdo pause <task> [task...]            pause only these. With --anyway: also one with a command in the background
  vecdo resume                            go on with everything, but not with what you paused by its name. With --key:
                                          also what works with an API key without a budget. With --anyway: also when the
                                          internet is not there
  vecdo resume <task> [task...]
  vecdo undo <task>                       put the files back to before the last message
  vecdo apply <task>                      put the changes of a task into its folder without git
  vecdo apply <task> --undo               take what it put into the folder out again
  vecdo git connect                       give the folder without git you are in a git of its own
  vecdo decisions                         what agents wait for, in all tasks
  vecdo answer <task> <answer>            a number, or your own words
  vecdo aside                             what is set aside for you, and what was left out: no agent waits for it
  vecdo aside <id>                        one of them with its whole command. Your no: vecdo aside drop <id>
  vecdo aside do <id>                     its task does exactly that, once. Only where there is no app, which does it else
  vecdo ask                               when agents ask you first
  vecdo ask full on                       full permission: agents never stop for a permission. What cannot be undone is
                                          left out, unless you asked for it in your own words. vecdo log says what they
                                          did. It tells the risk first
  vecdo ask full off                      they ask you first again. One project alone: vecdo ask full off --project <path>,
                                          and "settings" instead of "off" makes it as all the others again
  vecdo ask push off                      let them push other branches, merge and deploy without asking. On: vecdo ask push on
  vecdo ask publish off                   let them publish without asking
  vecdo ask branch on                     ask also before they push their own branch or open its pull request
  vecdo ask kept on                       ask also before they delete git history that Vecdo kept first, for Undo
  vecdo ask unread on                     ask every time before a script that Vecdo cannot read first
  vecdo ask after 15                      a question waits 15 minutes, then goes on with what the agent recommends. Or: never
  vecdo allowed                           the commands that are always allowed in this repository
  vecdo allowed remove <number>           ask about one of them again
  vecdo log                               what agents did without asking you, the newest last
  vecdo log <task> [words]                only of this task, and only what has these words. Or only words: vecdo log deploy

  vecdo edit rules                        what agents have to follow in this repository
  vecdo edit rules --all                  the same for all projects
  vecdo edit style                        how agents talk to you, for all projects
  vecdo edit memory                       what agents have learned about this repository
  vecdo notes                             all that agents know about this repository
  vecdo notes <task>                      what was asked and done in a task
  vecdo secret <task>                     the passwords and keys of a task, without their values
  vecdo secret reveal <task> <name>       show one, after your yes in the app, like copy and rm
  vecdo secret copy <task> <name>         copy one. On a Mac the clipboard is cleared after 60 seconds
  vecdo secret rm <task> <name>           remove one that is no longer needed. Its agent can no longer read it

  vecdo review                            who reviews a change in a clean session, after the checks
  vecdo review on                         review every change that is more than documentation (the default)
  vecdo review off
  vecdo review by <account> [model]       another agent reviews, which finds more, like: vecdo review by codex/Work
  vecdo review by same                    the agent that did the work reviews

  vecdo nonstop                           what goes on while you are away: after a limit, after a restart, and awake
  vecdo nonstop reset off                 a task that a limit stopped waits for you. On: it goes on when the limit resets
  vecdo nonstop restart off               a task that a shutdown cut off waits for you. On: it goes on when Vecdo runs again
  vecdo nonstop tell off                  a chat is not told about the tasks it split off. On: Vecdo wakes it when one finishes, asks or fails
  vecdo nonstop awake off                 the computer may sleep while agents work or wait. On: it stays awake
  vecdo nonstop docker off                Docker that is closed stays closed. On: Vecdo opens it when work needs it, and
                                          starts what the project uses in it. Close: it also closes it again after the work
  vecdo nonstop servers off               what tasks leave running, like a server, goes on until somebody ends it. On: Vecdo
                                          ends it once nobody has used it for a while
  vecdo nonstop login on                  Vecdo starts with your computer, and again after a crash. Off: when you use it
  vecdo automations                       the tasks that Vecdo starts by itself at the times you set. Made in the app
  vecdo automations run <name>            start one now, also while it is off. Its next time stays
  vecdo automations off <name>            its times start nothing. On: they do again, counting from now
  vecdo decider                           whether the Decider answers the questions of agents the way you would
  vecdo decider learn                     it answers only for itself, and shows its answer after yours
  vecdo decider on                        it answers the way you would when sure enough, and advises you on the rest
  vecdo decider off                       you answer everything (the default)
  vecdo decider by <account> [model]      who thinks, best another agent than the one of the task. Or: by task
  vecdo decider second <account> [model]  who gives the second opinion in big decisions. Or: second same, second others
  vecdo decider depth adaptive            quick: alone; adaptive: a council for big answers (the default); deep: always
  vecdo decider sure 80                   less sure than this, in percent, it leaves the question to you
  vecdo decider limit 100                 at most this many decisions a day. Or: unlimited
  vecdo decider merge on                  it may merge the pull request of a task into main when everything is green. Off: never (the default)
  vecdo decider log                       what it thought, and what you answered

  vecdo repos                             the other repositories of this project's product, which its agents read
  vecdo repos add <folder>                like the backend of an app: its agents are told where it is. Or: remove
  vecdo checks                            the checks Vecdo runs itself after an agent has changed something
  vecdo checks set "<command>" ...        your own checks for this repository, like: vecdo checks set "pnpm check"
  vecdo checks auto                       find them in the repository again
  vecdo checks off                        run none
  vecdo ci                                the CI on this computer, for a merge of the Decider when GitHub could not run its own
  vecdo ci set "<command>" ...            like: vecdo ci set "pnpm check" --container "pnpm install && pnpm check" --image node:26
  vecdo ci auto                           the checks of this repository count as its CI here (the default)

  vecdo skills                            the skills every agent sees: Vecdo's, your other agents', ~/.agents/skills and the repository's
  vecdo skills off <name>                 agents do not get this skill. On: they do again
  vecdo skills add <source> [name...]     add skills from owner/repo of GitHub, a git address, a folder or a .skill file,
                                          into ~/.agents/skills. --local for this repository only, --copy for a folder
  vecdo skills update <name>, remove <name>  the newest version from its repository, or take it away
  vecdo mcp                               the MCP servers whose tools every agent gets
  vecdo mcp add <name> -- <command>       a server that is a program, like: vecdo mcp add browser -- npx -y chrome-devtools-mcp@latest
  vecdo mcp add <name> --url <address>    a server elsewhere. With --header "Name: value" for a key, kept in the keychain
  vecdo mcp import [name...]              bring in the servers of Claude Code, Codex and Antigravity. Without names those for all projects
  vecdo mcp login <name>                  sign in to a server in the browser, once for all agents and accounts. Figma: each account that has not
  vecdo mcp trust <name> [off]            believe what it says about its tools: those it marks as reading run without asking
  vecdo mcp folders <name> [folder...]    where a program may change files besides its own folder. None: nowhere else
  vecdo mcp remove <name>

  vecdo quit                              stop the engine and everything that runs

Options
  -a, --account <name>   use this account, like "Work" or "codex/Work"
  -m, --model <name>     use this model
  -e, --effort <level>   low, medium, high, xhigh or max. Without it the CLI decides
  -p, --project <path>   the repository of a new task, instead of the current folder. In your home folder: This computer,
                         for anything and the computer itself, without a folder
      --default          for "accounts add": the account you already use in the terminal
      --home <folder>    for "accounts add": the folder of an account you already have
      --key              for "accounts add": use an API key instead of signing in
      --budget <dollars> for "accounts add --key": its monthly budget, as far as which nobody is asked for money
      --from <branch>    for "new": the branch a new task starts from, instead of the current one
      --branch <name>    for "new": go on with this branch, instead of making a new one
      --also <folder>    for "new": another repository of the project that the task may change too (more than once for several)
      --all              for "edit rules": all projects. For "import": all repositories. For "log": from the beginning
      --hidden           for "tasks": those that you hid. --archived: those that were archived, with when
      --json             for "log": one line of JSON for each, for programs like jq
      --url <address>    for "mcp add": the address of the server
      --header <header>  for "mcp add": like "Authorization: Bearer ..." (more than once for several)
      --keep <version>   for "apply": task or folder, for the files that were changed in the folder as well.
                         With --undo: before or folder
      --undo             for "apply": take the changes of the task out of the folder again
      --anyway           for "git connect": also when tasks have changes that are not in the folder yet.
                         For "ask full on": you have read the risk. For "enough": what runs there ends, without a
                         question, and the tasks that it split off go on
      --container <command>  for "ci set": a command that Vecdo runs in a Linux container with a copy of the commit (more than once for several)
      --image <image>    for "ci set --container": the image of that container, like node:26
`

const OPTIONS = {
  account: { type: 'string', short: 'a' },
  model: { type: 'string', short: 'm' },
  effort: { type: 'string', short: 'e' },
  project: { type: 'string', short: 'p' },
  default: { type: 'boolean' },
  home: { type: 'string' },
  all: { type: 'boolean' },
  json: { type: 'boolean' },
  key: { type: 'boolean' },
  budget: { type: 'string' },
  url: { type: 'string' },
  header: { type: 'string', multiple: true },
  keep: { type: 'string' },
  from: { type: 'string' },
  branch: { type: 'string' },
  also: { type: 'string', multiple: true },
  undo: { type: 'boolean' },
  anyway: { type: 'boolean' },
  local: { type: 'boolean' },
  copy: { type: 'boolean' },
  hidden: { type: 'boolean' },
  archived: { type: 'boolean' },
  container: { type: 'string', multiple: true },
  image: { type: 'string' },
  stop: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const

const { values: options, positionals } = readArguments()

/** A person is there to read what stands on the screen, and to answer it. */
const isInteractive = process.stdin.isTTY && process.stdout.isTTY

/** Takes what a task put into its folder out again. A file that was changed in the folder since needs --keep. */
async function unapply(client: EngineClient, workspace: Workspace): Promise<void> {
  const keep = options.keep
  if (keep !== undefined && keep !== 'before' && keep !== 'folder')
    throw new Error('Say "--keep before" or "--keep folder".')
  const first = await client.request('workspace.unapply', { id: workspace.id })
  const result =
    first.conflicts.length > 0 && keep
      ? await client.request('workspace.unapply', {
          id: workspace.id,
          keep: Object.fromEntries(first.conflicts.map((path) => [path, keep])),
        })
      : first
  if (result.conflicts.length > 0) {
    console.log(
      `Changed in the folder after they were put in, so nothing was taken out yet: ${result.conflicts.join(', ')}`,
    )
    return console.log(dim(`Choose: vecdo apply ${taskName(workspace)} --undo --keep before, or --keep folder`))
  }
  const project = (await client.request('project.list', {})).find(({ id }) => id === workspace.projectId)
  console.log(describeTakenOut(result, home(project?.path ?? '')))
}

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
    const pick = async () => pickAccount(await client.request('account.list', {}), rest[0])
    if (action === 'login') return signIn(client, await pick())
    if (action === 'budget') {
      const { id } = await pick()
      const changed = await client.request('account.change', { id, budget: readBudget(rest[1]) })
      return console.log(`${changed.label}: ${describeBudget(changed).text}.`)
    }
    if (action === 'key') {
      const { id, label } = await pick()
      await client.request('account.change', { id, secret: await readSecret(`New API key for ${label}: `) })
      return console.log(`Saved the new key of ${label} in the keychain.`)
    }
    if (action === 'rename') {
      const { id, label } = await pick()
      const name = rest[1]?.trim()
      if (!name) throw new Error(`Say the new name: vecdo accounts rename ${label} "New name"`)
      const renamed = await client.request('account.rename', { id, label: name })
      return console.log(`${label} is called ${renamed.label} now.`)
    }
    if (action === 'pause') {
      const account = await pick()
      const words = rest.slice(1)
      // Its CLI says when its week starts again.
      const asked = words[0] === 'week' ? client.request('account.check', { id: account.id }) : null
      const pause = pauseFrom((await asked?.catch(() => null)) ?? account, words, options.stop ?? false)
      const { autoSwitch } = await client.request('settings.get', {})
      await client.request('account.pause', { id: account.id, pause })
      return console.log(describePausing(account.label, pause, autoSwitch))
    }
    if (action === 'resume') {
      const { id, label } = await pick()
      await client.request('account.pause', { id, pause: null })
      return console.log(`${label} is used again.`)
    }
    if (action === 'separate') {
      const { id, label } = await pick()
      console.log(`Sign in to ${label} once more, in the browser. It then has a folder of its own.`)
      const separated = await client.request('account.separate', { id })
      return console.log(`${label} works in ${separated.home} now, apart from the settings of your own CLI.`)
    }
    if (action === 'remove') {
      const account = await pick()
      await client.request('account.remove', { id: account.id })
      console.log(`Removed ${account.family} ${account.label} from Vecdo. Its old chats still name it.`)
      if (account.kind === 'key') return console.log(dim('Its key was removed from the keychain of this computer.'))
      const folder = account.home ?? `the folder of ${account.family} itself`
      return console.log(dim(`Its sign-in stays in ${folder}, so its chats can go on with another account.`))
    }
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
    const project = await projectAt(client, options.project ?? '.')
    // Without a choice, what the user set for new tasks, else the login, model and effort of the last message again.
    const start = options.account
      ? { account: pickAccount(accounts, options.account), model: null, effort: null }
      : await startingChoice(client, accounts)
    const { account } = start
    const choice = start.model ? { model: start.model, effort: start.effort } : await defaultModel(client, account)
    const model = options.model ?? choice.model
    const effort = options.effort ? readEffort() : model === choice.model ? choice.effort : null
    const repositories = (options.also ?? []).map((folder) => resolve(folder))
    const place = { from: options.from ?? null, branch: options.branch ?? null, repositories }
    const { chat, workspace } = await createTask(client, project, text, place)
    console.log(`Task ${bold(taskName(workspace))} in ${project.name}`)
    await run(client, accounts, chat, workspace, { accountId: account.id, model, effort, text })
  },

  async branches(client, [action]) {
    if (action && action !== 'sync') throw new Error('Say "vecdo branches", or "vecdo branches sync".')
    const project = await projectAt(client, options.project ?? '.')
    if (!project.git) return console.log(`${project.name} has no git, so it has no branches.`)
    const projectId = project.id
    // Like the menu of branches: what is new on the server first, and with sync what is only behind brought forward.
    const outcome = action === 'sync' ? await client.request('branch.sync', { projectId }) : null
    const [list, workspaces] = await Promise.all([
      outcome ?? client.request('branch.fetch', { projectId }),
      client.request('workspace.list', { projectId }),
    ])
    for (const line of [...describeSync(list, outcome), ...describeBranches(list.branches, workspaces)])
      console.log(line)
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
      const asked = await goOnAsAsked(client, { chat, workspace })
      if (asked) return console.log(asked)
      // A paused task goes on with what it waited for, like with "vecdo resume".
      if (chat.status === 'paused') {
        const how = { anyway: options.anyway === true, keys: options.key === true }
        for (const line of await resumeTasks(client, [{ chat, workspace }], how)) console.log(line)
        return
      }
      const turn = { ...(await sameAgain(client, accounts, chat)), text: CONTINUE }
      return run(client, accounts, chat, workspace, turn)
    }
    // Not those that go on by themselves, one after the other: all of them at once would slow the computer down.
    const { cutOff, soon, stopped } = cutOffTasks(await listTasks(client))
    const left = leftStopped(stopped)
    if (left) console.log(left)
    if (cutOff.length === 0) {
      const what = soon > 0 ? 'What was cut off goes on by itself.' : 'Nothing was cut off.'
      return left && soon === 0 ? undefined : console.log(`${what} To go on with a task now: vecdo continue <task>`)
    }
    for (const { chat, workspace } of cutOff) {
      const turn = { ...(await sameAgain(client, accounts, chat)), text: CONTINUE }
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, ...turn })
      console.log(`${bold(taskName(workspace))} goes on. ${dim(`See it: vecdo watch ${taskName(workspace)}`)}`)
    }
  },

  async edit(client, [what = '']) {
    if (!['rules', 'style', 'memory'].includes(what)) throw new Error('You can edit: rules, style, memory')
    const forAll = what === 'style' || (what === 'rules' && options.all)
    const project = forAll ? null : await projectAt(client, options.project ?? '.')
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
      : { projectId: (await projectAt(client, options.project ?? '.')).id }
    const files = await client.request('context.read', scope)
    for (const { name, text } of files.filter(({ text }) => text.trim())) {
      console.log(`\n${dim(`--- ${name}`)}\n${text.trim()}`)
    }
  },

  async secret(client, [what = '', task = '', name = '']) {
    if (what !== 'reveal' && what !== 'copy' && what !== 'rm') {
      const { chat, workspace } = await findTask(client, what)
      const secrets = await client.request('secret.list', { chatId: chat.id })
      if (secrets.length === 0) return console.log(`${taskName(workspace)} has no secrets.`)
      for (const secret of secrets) {
        const by = secret.by === 'user' ? 'from you' : 'from its agent'
        console.log(`🔑 ${bold(secret.name)} (hidden)${dim(`${secret.note ? ` · ${secret.note}` : ''} · ${by}`)}`)
      }
      const how = `Show one: vecdo secret reveal ${taskName(workspace)} <name>`
      return console.log(dim(`${how}. Copy it: vecdo secret copy. Remove it: vecdo secret rm`))
    }
    const { chat, workspace } = await findTask(client, task)
    const its = taskName(workspace)
    if (!name) throw new Error(`Which one: vecdo secret ${what} ${its} <name>`)
    const none = new Error(`${its} has no secret "${name}". Its secrets: vecdo secret ${its}`)
    // Words that are no name of a secret, like with a space, are the name of none.
    if (!SecretName.safeParse(name).success) throw none
    // Known before the app asks the user for a yes, see `CONFIRM_IN_APP`.
    const secrets = await client.request('secret.list', { chatId: chat.id })
    if (!secrets.some((secret) => secret.name === name)) throw none
    if (what === 'rm') {
      // Asked for by its name, like `rm`: the file of the value goes, and the chat keeps the name it was shown by.
      const { removed } = await client.request('secret.remove', { chatId: chat.id, name })
      if (!removed) throw none
      return console.log(`Removed ${name}. The agent of ${its} can no longer read it.`)
    }
    const { value } = await client.request('secret.reveal', { chatId: chat.id, name })
    if (what === 'reveal') return console.log(value)
    console.log(`Copied ${name}. ${await copySecret(value)}`)
  },

  async models(client, [agent, model, effort]) {
    const [settings, accounts] = await Promise.all([
      client.request('settings.get', {}),
      client.request('account.list', {}),
    ])
    // What a login of each agent offers. A key may offer other models, but it is never used without a choice.
    const offers = async (family: Family) => {
      const login = accounts.find((a) => a.family === family && a.kind === 'login')
      if (!login) return null
      return login.info ? login : await client.request('account.check', { id: login.id }).catch(() => login)
    }
    if (!agent) {
      const families = [...new Set(accounts.filter((a) => a.kind === 'login').map(({ family }) => family))]
      if (families.length === 0) return console.log('No accounts that you sign in to yet. See: vecdo accounts')
      for (const family of families) {
        const account = await offers(family)
        const choice = account && newTaskModel(account, settings.defaults)
        const models = account?.info?.models ?? []
        const own = settings.defaults[family] ? ', set by you' : ''
        console.log(bold(FAMILY_NAMES[family]))
        for (const { id, name } of models) {
          const mark = choice?.model === id ? `  ← new tasks${choice.effort ? `, ${choice.effort}` : ''}${own}` : ''
          console.log(`  ${name} ${dim(id)}${mark}`)
        }
      }
      return console.log(dim('\nChoose the model for new tasks: vecdo models <agent> <model> [effort]'))
    }
    const family = Family.safeParse(agent)
    if (!family.success || !model) throw new Error('Say which agent and model: vecdo models claude opus, or auto')
    const name = FAMILY_NAMES[family.data]
    const { [family.data]: _before, ...others } = settings.defaults
    if (model === 'auto') {
      await client.request('settings.set', { defaults: others })
      return console.log(`New tasks of ${name} start with the default model of its CLI.`)
    }
    const level = effort === undefined ? null : Effort.safeParse(effort.toLowerCase())
    if (level && !level.success) throw new Error(`The effort is one of: ${Effort.options.join(', ')}`)
    const account = await offers(family.data)
    const known = account?.info?.models ?? []
    if (known.length > 0 && !known.some((m) => m.id === model)) {
      throw new Error(`${name} has no model "${model}". It has: ${known.map(({ id }) => id).join(', ')}`)
    }
    const chosen = { model, effort: level?.data ?? null }
    await client.request('settings.set', { defaults: { ...others, [family.data]: chosen } })
    console.log(`New tasks of ${name} start with ${model}${chosen.effort ? `, effort ${chosen.effort}` : ''}.`)
  },

  async agents(client, [action, agent, program]) {
    if (action === 'use') return useProgram(client, agent, program)
    if (action === 'telemetry') return setTelemetry(client, agent)
    if (action) throw new Error(`Unknown: agents ${action}`)
    const [agents, { cliPaths, claudeTelemetry }] = await Promise.all([
      client.request('agent.list', {}),
      client.request('settings.get', {}),
    ])
    for (const line of describeAgents(agents, cliPaths)) console.log(line)
    for (const line of describeTelemetry(claudeTelemetry, agents)) console.log(line)
    console.log(dim('Add an account that is signed in already: vecdo accounts add <agent> "Main" --default'))
  },

  async import(client, names) {
    const found = await client.request('import.scan', {})
    if (!options.all && names.length === 0) {
      for (const line of describeFound(found)) console.log(line)
      if (found.some(({ projectId }) => !projectId))
        console.log(dim('\nAdd them: vecdo import <name> ..., or all: vecdo import --all'))
      return
    }
    const wanted = options.all
      ? found.filter(({ projectId }) => !projectId)
      : names.map((name) => pickFound(found, name))
    for (const { name, path, chats } of wanted) {
      await client.request('project.add', { id: randomUUID(), path })
      console.log(
        `Added ${bold(name)}, ${chats} ${chats === 1 ? 'chat' : 'chats'}. ${dim(`See them: vecdo chats -p ${path}`)}`,
      )
    }
  },

  async chats(client, [action, which]) {
    const project = await projectAt(client, options.project ?? '.')
    const chats = await client.request('import.chats', { projectId: project.id })
    if (!action) {
      for (const line of describeFoundChats(chats)) console.log(line)
      if (chats.length > 0) console.log(dim('\nGo on with one as a task: vecdo chats open <number>'))
      return
    }
    if (action !== 'open') throw new Error(`Unknown: chats ${action}`)
    const chat = chats[Number(which) - 1] ?? chats.find(({ sessionId }) => which && sessionId.startsWith(which))
    if (!chat) throw new Error(`There is no chat "${which ?? ''}". See them: vecdo chats`)
    const ids = { chatId: randomUUID(), workspaceId: randomUUID(), projectId: project.id }
    const { workspace } = await client.request('import.open', {
      ...ids,
      family: chat.family,
      sessionId: chat.sessionId,
    })
    console.log(`Task ${bold(taskName(workspace))} goes on with "${chat.title}".`)
    console.log(dim(`Its own folder: ${workspace.path}\nGo on: vecdo say ${taskName(workspace)} "..."`))
  },

  async review(client, [action, name, model]) {
    if (action === 'on' || action === 'off') await client.request('settings.set', { review: action === 'on' })
    else if (action === 'by' && name === 'same') await client.request('settings.set', { reviewer: null })
    else if (action === 'by') {
      const accounts = await client.request('account.list', {})
      const account = pickAccount(accounts, name)
      const reviewer = { accountId: account.id, model: model ?? (await defaultModel(client, account)).model }
      await client.request('settings.set', { reviewer })
    } else if (action) throw new Error('Say "vecdo review on", "off", "by <account> [model]" or "by same".')
    const settings = await client.request('settings.get', {})
    console.log(describeReview(settings, await client.request('account.list', {})))
  },

  async nonstop(client, [what, value = '']) {
    const keys = { reset: 'goOnAtReset', restart: 'goOnAfterRestart', awake: 'keepAwake', tell: 'wakeLeads' } as const
    const docker = {
      on: { opens: true, closes: false },
      off: { opens: false, closes: false },
      close: { opens: true, closes: true },
    }
    if (what === 'docker' && Object.hasOwn(docker, value)) {
      await client.request('settings.set', { docker: docker[value as keyof typeof docker] })
    } else if (what === 'servers' && (value === 'on' || value === 'off')) {
      await client.request('settings.set', { leftRunning: { ends: value === 'on' } })
    } else if (what) {
      if (!(Object.hasOwn(keys, what) || what === 'login') || (value !== 'on' && value !== 'off'))
        throw new Error(
          'Say "vecdo nonstop reset off", "restart off", "awake off", "tell off", "docker off", "servers off" or "login on", or the other.',
        )
      if (what === 'login') await client.request('service.set', { on: value === 'on' })
      else await client.request('settings.set', { [keys[what as keyof typeof keys]]: value === 'on' })
    }
    const [settings, service] = await Promise.all([
      client.request('settings.get', {}),
      client.request('service.get', {}),
    ])
    for (const line of describeNonstop(settings, service)) console.log(line)
  },

  async decider(client, [action, value, model]) {
    if (action === 'log') {
      const limit = value === undefined ? 20 : Number(value)
      if (!(Number.isInteger(limit) && limit >= 1 && limit <= 500)) throw new Error('Say "vecdo decider log 20".')
      const [runs, decisions] = await Promise.all([
        client.request('decider.list', { limit }),
        client.request('decision.list', {}),
      ])
      return console.log(describeDeciderLog(runs, decisions))
    }
    const set = (changes: Partial<DeciderSettings>) => client.request('settings.set', { decider: changes })
    /** An account and one of its models, like "codex/Work gpt-6.2". */
    const agent = async () => {
      const account = pickAccount(await client.request('account.list', {}), value)
      return { accountId: account.id, model: model ?? (await defaultModel(client, account)).model }
    }
    if (action === 'off' || action === 'learn' || action === 'on') await set({ mode: action })
    else if (action === 'limit') {
      const dailyMax = value === 'unlimited' ? null : Number(value)
      if (dailyMax !== null && !(Number.isInteger(dailyMax) && dailyMax >= 1 && dailyMax <= 10_000))
        throw new Error('Say "vecdo decider limit 100", or "vecdo decider limit unlimited".')
      await set({ dailyMax })
    } else if (action === 'by' && value) await set({ thinker: value === 'task' ? null : await agent() })
    else if (action === 'second' && (value === 'same' || value === 'others'))
      await set({ second: null, otherAgents: value === 'others' })
    else if (action === 'second' && value) await set({ second: await agent() })
    else if (action === 'depth' && (value === 'quick' || value === 'adaptive' || value === 'deep'))
      await set({ depth: value })
    else if (action === 'sure') {
      const sure = Number(value)
      if (!(Number.isInteger(sure) && sure >= 50 && sure <= 99))
        throw new Error('Say "vecdo decider sure 80", from 50 to 99.')
      await set({ sure })
    } else if (action === 'merge' && (value === 'on' || value === 'off')) await set({ merge: value === 'on' })
    else if (action)
      throw new Error(
        'Say "vecdo decider learn", "on", "off", "by <account>", "second <account>", "depth deep", "sure 80", "limit 100", "merge on" or "log".',
      )
    const [settings, accounts] = await Promise.all([
      client.request('settings.get', {}),
      client.request('account.list', { removed: true }),
    ])
    console.log(describeDecider(settings.decider, accounts))
  },

  async repos(client, [action, folder]) {
    const project = await projectAt(client, options.project ?? '.')
    let paths = project.repositories
    if (action === 'add' || action === 'remove') {
      if (!folder) throw new Error(`Say which folder: vecdo repos ${action} ../backend`)
      const path = resolve(folder)
      const wanted = action === 'add' ? [...paths, path] : paths.filter((other) => other !== path)
      paths = (await client.request('project.repositories', { projectId: project.id, paths: wanted })).repositories
    } else if (action)
      throw new Error('Say "vecdo repos", "vecdo repos add <folder>" or "vecdo repos remove <folder>".')
    if (paths.length === 0)
      return console.log(`${project.name} has no other repositories. Add one, like: vecdo repos add ../backend`)
    console.log(
      `${bold(project.name)} is one part of a product. Its agents read the others when the work touches them:`,
    )
    for (const path of paths) console.log(`  ${home(path)}`)
  },

  async checks(client, [action, ...commands]) {
    const { id: projectId } = await projectAt(client, options.project ?? '.')
    if (action === 'set' && commands.length === 0) throw new Error('Say what to run: vecdo checks set "npm test"')
    const checks = { set: commands.map((command) => ({ name: command, command })), auto: null, off: [] }
    if (action && !Object.hasOwn(checks, action)) throw new Error(`Unknown: checks ${action}`)
    const result = action
      ? await client.request('checks.set', { projectId, checks: checks[action as keyof typeof checks] })
      : await client.request('checks.get', { projectId })
    for (const line of describeChecks(result)) console.log(line)
  },

  async ci(client, [action, ...commands]) {
    const { id: projectId } = await projectAt(client, options.project ?? '.')
    const containers = options.container ?? []
    if (action === 'set' && commands.length + containers.length === 0)
      throw new Error(
        'Say what to run: vecdo ci set "pnpm check" --container "pnpm install && pnpm check" --image node:26',
      )
    if (containers.length > 0 && !options.image)
      throw new Error('Say the image of the container, like: --image node:26')
    if (action && action !== 'set' && action !== 'auto') throw new Error(`Unknown: ci ${action}`)
    const set = [
      ...commands.map((command) => ({ name: command, command, container: false, image: null })),
      ...containers.map((command) => ({ name: command, command, container: true, image: options.image ?? null })),
    ]
    const result = action
      ? await client.request('ci.set', { projectId, commands: action === 'set' ? set : null })
      : await client.request('ci.get', { projectId })
    for (const line of describeCi(result)) console.log(line)
  },

  async skills(client, [action, name, ...rest]) {
    // In a folder that is not a repository, only those for all projects.
    const project = await projectAt(client, options.project ?? '.').catch(() => null)
    const skills = await client.request('skill.list', project ? { projectId: project.id } : {})
    let { skillsOff } = await client.request('settings.get', {})
    if (action === 'add') return addSkills(client, name, rest, options.local ? project?.id : undefined)
    if (action === 'update' || action === 'remove') {
      const skill = skills.find((each) => each.name === name && (each.scope === 'user' || each.scope === 'project'))
      if (!skill) throw new Error(`There is no skill "${name ?? ''}" of yours or of this project`)
      if (action === 'remove') {
        await client.request('skill.remove', { path: skill.path })
        return console.log(`${name} is taken away.`)
      }
      const { updated } = await client.request('skill.update', { path: skill.path })
      return console.log(updated ? `${name} is updated to the newest version.` : `${name} is up to date.`)
    }
    if (action === 'off' || action === 'on') {
      if (!skills.some((skill) => skill.name === name))
        throw new Error(`There is no skill "${name ?? ''}". There are: ${skills.map((s) => s.name).join(', ')}`)
      const others = skillsOff.filter((other) => other !== name)
      skillsOff = (
        await client.request('settings.set', { skillsOff: action === 'off' ? [...others, name as string] : others })
      ).skillsOff
    } else if (action)
      throw new Error(
        'Say "vecdo skills", "vecdo skills off <name>", "on <name>", "add <source>", "update <name>" or "remove <name>".',
      )
    for (const line of describeSkills(skills, skillsOff)) console.log(line)
  },

  async mcp(client, [action, name, ...command]) {
    if (!action) {
      const [servers, accounts, settings] = await Promise.all([
        client.request('mcp.list', {}),
        client.request('account.list', {}),
        client.request('settings.get', {}),
      ])
      for (const line of describeServers(servers, accounts)) console.log(line)
      if (servers.length > 0 && settings.fullPermission)
        console.log(dim('With full permission none of them asks. What deletes, publishes, pays or sends is left out.'))
      return
    }
    if (action === 'add') return addServer(client, name, command)
    if (action === 'import')
      return importServers(
        client,
        [name, ...command].filter((word) => word !== undefined),
      )
    const servers = await client.request('mcp.list', {})
    const server = servers.find((s) => s.name === name)
    if (!server) {
      const names = servers.map((s) => s.name).join(', ')
      throw new Error(`There is no MCP server "${name ?? ''}". You have: ${names || 'none yet'}`)
    }
    if (action === 'remove') {
      await client.request('mcp.remove', { id: server.id })
      return console.log(`Removed ${name}. Agents do not get its tools any more.`)
    }
    if (action === 'trust') {
      const trusted = command[0] !== 'off'
      const changed = await client.request('mcp.trust', { id: server.id, trusted })
      for (const line of describeServers([changed])) console.log(line)
      return console.log(
        trusted
          ? `Agents use the tools ${name} marks as only reading without asking.`
          : `Agents ask before every tool of ${name}.`,
      )
    }
    if (action === 'folders') {
      const folders = command.map((folder) => resolve(folder))
      const changed = await client.request('mcp.folders', { id: server.id, folders })
      for (const line of describeServers([changed])) console.log(line)
      return console.log(
        folders.length > 0
          ? `Besides its own folder, caches and temporary folders, ${name} may change files in ${folders.map(home).join(', ')}.`
          : `${name} may change files only in its own folder, caches and temporary folders.`,
      )
    }
    if (action === 'login') {
      const accounts = await client.request('account.list', {})
      console.log(
        server.status === 'direct'
          ? `Your browser opens ${bold(server.name)} for each account that has not signed in to it yet, one after the other. Each signs in by itself.`
          : `Your browser opens the sign-in page of ${bold(server.name)}.`,
      )
      const signedIn = await client.request('mcp.login', { id: server.id })
      for (const line of describeServers([signedIn], accounts)) console.log(line)
      return
    }
    throw new Error(`Unknown: mcp ${action}`)
  },

  async diff(client, [name, file]) {
    const { workspace } = await findTask(client, name)
    // A file is one of the task's own folder. Without one, also what it has changed in other repositories.
    const others = file ? [] : workspace.repositories
    let changed = false
    for (const folder of [null, ...others]) {
      const where = folder ? { repository: folder.repository } : {}
      const { files } = await client.request('workspace.changes', { id: workspace.id, ...where })
      if (files.length === 0) continue
      const { patch, isCut } = await client.request('workspace.diff', {
        ...{ id: workspace.id, ...where },
        ...(file ? { path: file } : {}),
      })
      if (folder) console.log(bold(`\nIn ${basename(folder.repository)}, ${home(folder.path)}`))
      console.log(patch)
      const [path, base] = folder ? [folder.path, folder.base] : [workspace.path, workspace.base ?? '']
      if (isCut) console.log(dim(`\nCut. The rest: git -C ${path} diff ${base}`))
      changed = true
    }
    if (!changed) console.log('Nothing has changed yet.')
  },

  async also(client, [name, folder]) {
    if (!name || !folder) throw new Error('Say the task and the repository: vecdo also <task> ../backend')
    const { workspace } = await findTask(client, name)
    const changed = await client.request('workspace.addRepository', { id: workspace.id, repository: resolve(folder) })
    const added = changed.repositories.find(({ repository }) => repository === resolve(folder))
    if (!added) throw new Error(`${taskName(workspace)} cannot change ${folder}.`)
    console.log(`${taskName(workspace)} may change ${basename(added.repository)} too, from its next message on.`)
    console.log(dim(`Folder ${added.path}\nBranch ${added.branch}`))
  },

  async watch(client, [name]) {
    const { chat, workspace } = await findTask(client, name)
    detachOnInterrupt(workspace)
    // Also the names of accounts that were removed since.
    await follow(client, chat.id, 0, await client.request('account.list', { removed: true }), taskName(workspace))
    if (chat.lined) console.log(dim(linedWords(chat.lined, chat.status === 'running')))
    await printOffered(client, chat, workspace)
    printPlace(workspace)
  },

  async stop(client, [name]) {
    const { chat, workspace } = await findTask(client, name)
    if (!chat.lastTurn || (chat.lastTurn.status !== 'running' && !chat.lined))
      return console.log(`${taskName(workspace)} is not running.`)
    await client.request('turn.stop', { id: chat.lastTurn.id })
    console.log(`Stopped ${taskName(workspace)}.`)
  },

  async enough(client, [name, back]) {
    if (back !== undefined && back !== 'undo') throw new Error('Say "vecdo enough <task>", or with "undo" after it.')
    const how = { on: back !== 'undo', anyway: options.anyway === true, ...(isInteractive ? { ask: askDone } : {}) }
    console.log(await endTask(client, await findTask(client, name), how))
  },

  /** The documents that finished work leaves behind: the setting of the project, what is offered, and the answer to it. */
  async docs(client, [name, word]) {
    const setting = DocsSetting.safeParse(name)
    if (name === undefined || (word === undefined && setting.success)) {
      const project = await projectAt(client, options.project ?? '.')
      if (project.computer) return console.log('This computer is no project, so nothing is asked about documents here.')
      const now = setting.success
        ? await client.request('project.docs', { id: project.id, docs: setting.data })
        : project
      for (const line of describeDocs(now)) console.log(line)
      const tasks = (await listTasks(client)).filter(({ workspace }) => workspace.projectId === project.id)
      for (const { chat, workspace } of tasks) if (chat.docs) printOffer(chat.docs, taskName(workspace))
      return
    }
    const { chat, workspace } = await findTask(client, name)
    const its = taskName(workspace)
    const answer = DocsAnswer.safeParse(word)
    if (word !== undefined && !answer.success) throw new Error(`Say "vecdo docs ${its} yes", "no" or "always".`)
    if (!chat.docs) return console.log(`${its} asks about no documents now.`)
    if (!answer.success) return printOffer(chat.docs, its)
    if (answer.data !== 'no') detachOnInterrupt(workspace)
    await client.request('chat.docs', { id: chat.id, answer: answer.data, asked: chat.docs.at })
    const said = answeredDocs(answer.data)
    if (said) console.log(said)
    if (answer.data === 'no') return
    // Its agent has begun with it, like after a message.
    const accounts = await client.request('account.list', {})
    if (!(await follow(client, chat.id, chat.lastSeq, accounts, its))) process.exitCode = 1
    printPlace(workspace)
  },

  async pause(client, names) {
    const chosen = names.length > 0 ? await Promise.all(names.map((name) => findTask(client, name))) : null
    for (const line of await pauseTasks(client, chosen, { anyway: options.anyway === true })) console.log(line)
  },

  async resume(client, names) {
    const chosen = names.length > 0 ? await Promise.all(names.map((name) => findTask(client, name))) : null
    const how = { anyway: options.anyway === true, keys: options.key === true }
    for (const line of await resumeTasks(client, chosen, how)) console.log(line)
  },

  async undo(client, [name]) {
    const { chat, workspace } = await findTask(client, name)
    if (!chat.lastTurn) throw new Error(`Nothing was done in ${taskName(workspace)} yet.`)
    await client.request('turn.undo', { id: chat.lastTurn.id })
    console.log(`The files are as they were before: ${chat.lastTurn.text.split('\n')[0]}`)
  },

  async apply(client, [name]) {
    const { workspace } = await findTask(client, name)
    if (options.undo) return unapply(client, workspace)
    const keep = options.keep
    if (keep !== undefined && keep !== 'task' && keep !== 'folder')
      throw new Error('Say "--keep task" or "--keep folder".')
    const first = await client.request('workspace.apply', { id: workspace.id })
    const result =
      first.conflicts.length > 0 && keep
        ? await client.request('workspace.apply', {
            id: workspace.id,
            keep: Object.fromEntries(first.conflicts.map((path) => [path, keep])),
          })
        : first
    if (result.conflicts.length > 0) {
      console.log(`Changed in the folder as well, so nothing was put into it yet: ${result.conflicts.join(', ')}`)
      return console.log(dim(`Choose: vecdo apply ${taskName(workspace)} --keep task, or --keep folder`))
    }
    const project = (await client.request('project.list', {})).find(({ id }) => id === workspace.projectId)
    console.log(describeApplied(result, home(project?.path ?? '')))
  },

  async git(client, [action]) {
    if (action !== 'connect') throw new Error('Say what to do: vecdo git connect')
    const project = await projectAt(client, options.project ?? '.')
    const where = home(project.path)
    if (project.git) return console.log(`${where} has git already.`)
    const anyway = options.anyway ?? false
    const { project: now, left, needsAuthor } = await client.request('project.connectGit', { id: project.id, anyway })
    if (needsAuthor) {
      console.log('Git writes a name and an email into each commit, and it does not know yours yet. Tell it once:')
      console.log('  git config --global user.name "Your name"')
      console.log('  git config --global user.email "you@example.com"')
      return console.log(dim('Then connect it again: vecdo git connect'))
    }
    if (!now.git) {
      const workspaces = await client.request('workspace.list', { projectId: project.id })
      console.log(`These tasks have changes that are not in ${where} yet, so it has no git yet:`)
      for (const { workspaceId, files } of left) {
        const workspace = workspaces.find(({ id }) => id === workspaceId)
        console.log(`  ${workspace ? taskName(workspace) : workspaceId}: ${files.join(', ')}`)
      }
      return console.log(
        dim('Put them in first with vecdo apply <task>, or connect anyway: vecdo git connect --anyway'),
      )
    }
    console.log(
      `${where} has git now, on the branch ${now.branch ?? 'that git chose'}, with a first commit of its files.`,
    )
    console.log(
      dim('New tasks get a branch of their own. Tasks of before still work in copies: vecdo apply puts them in.'),
    )
  },

  async decisions(client) {
    const [all, chats, workspaces, tasks] = await Promise.all([
      client.request('decision.list', { status: 'waiting' }),
      client.request('chat.list', {}),
      client.request('workspace.list', {}),
      listTasks(client),
    ])
    const seen = inSight(tasks)
    const needs = needsOf(seen)
    // What they hid while it waited for them already, so that they did not have it before their eyes.
    const away = new Set(tasks.filter((task) => !seen.includes(task)).map(({ chat }) => chat.id))
    const waiting = all.filter(({ chatId }) => !away.has(chatId))
    const theirs = waiting.filter((decision) => !isLookedFirst(decision))
    const inHidden = all.length - waiting.length + needsOf(tasks).length - needs.length
    const { aside, leftOut } = await listAside(client).catch(() => ({ aside: [], leftOut: [] }))
    if (theirs.length + needs.length === 0) console.log('Nobody waits for you.')
    const show = (decision: Decision) => {
      const chat = chats.find((c) => c.id === decision.chatId)
      const workspace = workspaces.find((w) => w.id === chat?.workspaceId)
      console.log(`\n${dim(workspace ? taskName(workspace) : 'unknown task')}\n${bold(decision.title)}`)
      printDecision(decision)
    }
    for (const decision of theirs) show(decision)
    for (const { task, text, about } of needs) {
      console.log(`\n${dim(taskName(task.workspace))}\n${bold(text)}`)
      if (about) console.log(dim(about))
    }
    // What somebody looks at first says so, and comes last: they may answer it too, but nothing of it waits for them yet.
    for (const decision of waiting.filter(isLookedFirst)) show(decision)
    if (waiting.length > 0) console.log(dim('\nAnswer with: vecdo answer <task> <number or your own words>'))
    if (needs.some(({ task: { chat } }) => chat.goOn)) console.log(dim(`\n${STOPPED_ASKS}`))
    if (needs.some(({ task: { chat } }) => chat.status === 'finished' && !chat.goOn))
      console.log(dim('\nAnswer what a task asked at the end of its answer with: vecdo say <task> "..."'))
    if (inHidden > 0) console.log(dim(`\n${inHidden} more in tasks that you hid. See them: vecdo tasks --hidden`))
    if (aside.length > 0) console.log(dim(asideNote(aside.length)))
    if (leftOut.length > 0) console.log(dim(leftOutNote(leftOut.length)))
  },

  /** What only the user decides, which was set aside while their agents went on with the rest. */
  async aside(client, [action, id]) {
    const { aside: list, leftOut } = await listAside(client)
    if (action === undefined) {
      const left = describeLeftOut(leftOut, client.standsIn)
      const parts = list.length > 0 || left.length === 0 ? [describeAsides(list, client.standsIn), left] : [left]
      return console.log(parts.flatMap((lines) => (lines.length > 0 ? [lines.join('\n')] : [])).join('\n\n'))
    }
    const says = action === 'do' ? PERMISSION.once : action === 'drop' ? PERMISSION.no : null
    if (says && !id) throw new Error(`Say which, like "vecdo aside ${action} 3f9a". See them: vecdo aside`)
    const one = findAside(list, (says ? id : action) ?? '')
    // All of its command, which the list may have only the beginning of.
    const decisions = await client.request('decision.list', { chatId: one.chatId })
    const decision = decisions.find((each) => each.id === one.decisionId) ?? null
    console.log(describeAside(one, decision).join('\n'))
    if (!says) return
    if (says === PERMISSION.once && !client.standsIn)
      throw new Error('Only the app lets its task do this: Decision Box › Set aside.')
    const { aside } = await client.request('decision.answer', { id: one.decisionId, answer: says })
    if (aside?.state === 'dropped') console.log('Dropped. Its task does not do it.')
    else console.log(one.asks ? 'You are asked when its task comes to it.' : 'You let its task do it, once.')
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
    const answered = await client.request('decision.answer', { id: decision.id, answer })
    console.log(`${decision.title} ${bold(answered.answer ?? answer)}`)
    if (answered.fromTerminal && answered.answer !== answer) console.log(dim(COUNTED_ONCE))
  },

  async ask(client, [what, value]) {
    const [settings, projects] = await Promise.all([
      client.request('settings.get', {}),
      client.request('project.list', {}),
    ])
    if (what === undefined) return console.log(describeAsking(settings, projects))
    if (what === 'full') return askFull(client, value)
    if (what === 'after') {
      const minutes = value === 'never' ? null : Number(value)
      if (minutes !== null && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440))
        throw new Error('Say "vecdo ask after 15", in minutes, or "vecdo ask after never".')
      return console.log(describeAsking(await client.request('settings.set', { answerAfter: minutes }), projects))
    }
    const names = { push: 'push', publish: 'publish', branch: 'branch', kept: 'backedUp', unread: 'unread' } as const
    const name = Object.hasOwn(names, what) ? names[what as keyof typeof names] : null
    if (!name || (value !== 'on' && value !== 'off'))
      throw new Error(
        'Say "vecdo ask push off", "vecdo ask branch on", "vecdo ask kept on", "vecdo ask after 15" or "vecdo ask full on".',
      )
    const askBefore = { ...settings.askBefore, [name]: value === 'on' }
    console.log(describeAsking(await client.request('settings.set', { askBefore }), projects))
  },

  /** What agents did without asking, as the owner asked on 2026-12-25: so that they can follow afterwards what was done. */
  async log(client, words) {
    // The name of a task first, like "vecdo log vecdo/fix-login". Everything else is words to look for.
    const task = words[0] ? await findTask(client, words[0]).catch(() => null) : null
    const search = words.slice(task ? 1 : 0).join(' ')
    const project = options.project ? await projectAt(client, options.project) : null
    const only = {
      ...(project ? { projectId: project.id } : {}),
      ...(task ? { chatId: task.chat.id } : {}),
      ...(search ? { search } : {}),
    }
    const passed: Passed[] = []
    let more = true
    while (more && (options.all || passed.length === 0)) {
      const before = passed.at(-1)?.at
      const page = await client.request('passed.list', {
        ...only,
        ...(before === undefined ? {} : { before }),
        limit: options.all ? 500 : LOG_ROWS,
      })
      passed.push(...page.passed)
      more = page.more && page.passed.length > 0
    }
    const [projects, workspaces] = await Promise.all([
      client.request('project.list', {}),
      client.request('workspace.list', {}),
    ])
    const names = { projects, workspaces }
    if (options.json) return console.log(logAsJson(passed, names).join('\n'))
    if (passed.length === 0)
      return console.log(
        search ? `Nothing that was done without asking has "${search}".` : 'Nothing was done without asking yet.',
      )
    for (const line of describeLog(passed, names)) console.log(line)
    if (more) console.log(dim('\nFrom the beginning: vecdo log --all'))
  },

  async allowed(client, [action, which]) {
    const project = await projectAt(client, options.project ?? '.')
    const all = await client.request('allowed.list', { projectId: project.id })
    if (action === 'remove') {
      const chosen = all[Number(which) - 1]
      if (!chosen) throw new Error(`Say the number of one: vecdo allowed remove 1`)
      await client.request('allowed.remove', { id: chosen.id })
      return console.log(`${chosen.detail ?? chosen.title} is asked again from now on.`)
    }
    if (action) throw new Error(`Unknown: allowed ${action}`)
    if (all.length === 0) {
      console.log(`Nothing is always allowed in ${project.name}.`)
      return console.log(dim(`Answer "${PERMISSION.always}" to a question, and that one command is.`))
    }
    console.log(`Always allowed in ${project.name}, only exactly like this:`)
    for (const [n, { title, detail }] of all.entries()) console.log(`  ${n + 1}. ${detail ?? title}  ${dim(title)}`)
    console.log(dim('Ask about one again: vecdo allowed remove <number>'))
  },

  async automations(client, [action, ...words]) {
    const [all, projects, accounts] = await Promise.all([
      client.request('automation.list', {}),
      client.request('project.list', {}),
      client.request('account.list', { removed: true }),
    ])
    if (!action) {
      for (const line of describeAutomations(all, projects, accounts)) console.log(line)
      if (all.length > 0)
        console.log(dim('Start one now: vecdo automations run <name or number>. Off: vecdo automations off <name>'))
      return
    }
    if (action !== 'run' && action !== 'on' && action !== 'off')
      throw new Error('Say "vecdo automations", "vecdo automations run <name>", or "on" or "off" with its name.')
    const automation = pickAutomation(all, words.join(' '))
    if (action === 'run') {
      const run = await client.request('automation.run', { id: automation.id, runId: randomUUID() })
      if (run.status !== 'started') throw new Error(`${automation.name} could not start: ${run.reason ?? run.status}`)
      const workspace = (await client.request('workspace.list', {})).find(({ id }) => id === run.workspaceId)
      return console.log(`${automation.name} runs now${workspace ? `: vecdo watch ${taskName(workspace)}` : '.'}`)
    }
    const changed = await client.request('automation.switch', { id: automation.id, on: action === 'on' })
    console.log(changed.on ? `${changed.name} runs at its times again, from now.` : `${changed.name} is off.`)
  },

  async tasks(client) {
    const [projects, all, chats, accounts] = await Promise.all([
      client.request('project.list', {}),
      client.request('workspace.list', {}),
      client.request('chat.list', {}),
      client.request('account.list', {}),
    ])
    if (chats.length === 0) return console.log('No tasks yet. Start one: vecdo new "Fix the login"')
    const chatOf = ({ id }: Workspace) => chats.findLast((c) => c.workspaceId === id)
    const archived = all.filter(({ archivedAt }) => archivedAt !== null)
    const hidden = all.filter(({ archivedAt, hiddenAt }) => archivedAt === null && hiddenAt)
    const isAway = (workspace: Workspace) => {
      const chat = chatOf(workspace)
      return chat ? isOutOfSight(workspace, chat) : Boolean(workspace.hiddenAt)
    }
    const workspaces = options.archived
      ? archived
      : options.hidden
        ? hidden
        : all.filter((workspace) => workspace.archivedAt === null && !isAway(workspace))
    if (workspaces.length === 0 && options.archived) return console.log('Nothing is archived.')
    if (workspaces.length === 0 && options.hidden) return console.log('Nothing is hidden.')
    for (const project of projects) {
      const inProject = workspaces.filter((w) => w.projectId === project.id)
      if (inProject.length)
        console.log(`\n${bold(project.name)} ${dim(`${project.path}${project.git ? '' : ', no git'}`)}`)
      const rows = inProject.map((workspace) => {
        const chat = chatOf(workspace)
        const account = accounts.find((a) => a.id === chat?.lastTurn?.accountId)
        const now = chat ? standsNow(chat) : { is: STATE_NAMES.new.toLowerCase(), left: null }
        const { archivedAt, hiddenAt } = workspace
        const is = archivedAt === null ? now.is : 'archived'
        // One that they hid is in the list of all tasks once it needs them for something new.
        const hidden = hiddenAt && !options.hidden ? 'hidden' : ''
        const left = archivedAt === null ? [hidden, now.left].filter(Boolean).join(' · ') : atTime(archivedAt)
        return { name: taskName(workspace), is, who: account ? `${account.family} ${account.label}` : '', left }
      })
      const width = (of: 'name' | 'is' | 'who') => Math.max(...rows.map((row) => row[of].length))
      const [names, states, accountsWide] = [width('name'), width('is'), width('who')]
      for (const { name, is, who, left } of rows)
        console.log(
          `  ${name.padEnd(names)}  ${is.padEnd(states)}  ${dim(left ? `${who.padEnd(accountsWide)}  ${left}` : who)}`,
        )
    }
    if (options.archived)
      return console.log(dim('\nRead one: vecdo watch <task>. The app restores it: Hidden and archived.'))
    if (options.hidden) console.log(dim('\nA message shows one again: vecdo say <task> "..."'))
    const listed = workspaces.flatMap((workspace) => {
      const chat = chatOf(workspace)
      return chat ? [{ workspace, chat }] : []
    })
    const shown = listed.map(({ chat }) => chat)
    const soon = shown.filter(({ lined }) => lined).length
    if (soon > 0)
      console.log(
        dim(
          `\n${soon} ${soon === 1 ? 'goes' : 'go'} on by ${soon === 1 ? 'itself' : 'themselves'}, one after the other.`,
        ),
      )
    if (cutOffTasks(listed).cutOff.length > 0) {
      console.log(dim('\nGo on with what was interrupted: vecdo continue'))
    }
    if (shown.some((chat) => chat.status === 'paused')) {
      // After "vecdo pause" all of it goes on at once, and what was paused by its name goes on by that.
      const { all } = await client.request('pause.get', {})
      console.log(dim(`\nGo on with what is paused: vecdo resume${all === null ? ' <task>' : ''}`))
    }
    if (shown.some((chat) => chat.goOn)) console.log(dim(`\n${STOPPED_ASKS}`))
    if (options.hidden) return
    const away = hidden.filter(isAway).length
    if (away > 0) console.log(dim(`\n${away} more that you hid: vecdo tasks --hidden`))
    if (archived.length > 0) console.log(dim(`\n${archived.length} archived: vecdo tasks --archived`))
  },
}

/** What is set aside for the user, and what was left out with full permission, the newest first. */
const listAside = async (client: EngineClient) => {
  const { board } = await client.request('bot.get', {})
  return { aside: board?.aside ?? [], leftOut: board?.leftOut ?? [] }
}

/**
 * Full permission for every project, or with --project for one alone, as the owner decided on 2026-12-25. The risk is
 * told before it takes effect: by the app, which has to say yes to it, and here where the terminal stands in for the app.
 */
async function askFull(client: EngineClient, value: string | undefined): Promise<void> {
  const project = options.project ? await projectAt(client, options.project) : null
  // As the others, only for one project: This computer is never as the others, only its own word counts there.
  const says = value === 'on' ? true : value === 'off' ? false : value === 'settings' && project ? null : undefined
  if (says === undefined || (says === null && project?.computer))
    throw new Error(
      project?.computer
        ? 'Say "vecdo ask full on" or "vecdo ask full off". This computer is never as in the settings.'
        : 'Say "vecdo ask full on" or "vecdo ask full off". For one project alone: vecdo ask full on, off or settings --project <path>.',
    )
  const settings = await client.request('settings.get', {})
  const before = project ? hasFullPermission(settings, project) : settings.fullPermission === true
  const after = project ? hasFullPermission(settings, { ...project, fullPermission: says }) : says === true
  const projects = project ? [project] : await client.request('project.list', {})
  if (after && !before && client.standsIn && !options.anyway) {
    for (const line of [...describeRisk(settings, projects), AT_ONCE]) console.log(line)
    const where = options.project ? ` --project ${options.project}` : ''
    return console.log(dim(`Nothing has changed yet. Turn it on: vecdo ask full ${value}${where} --anyway`))
  }
  if (!project) {
    const now = await client.request('settings.set', after ? turningOn(settings) : { fullPermission: false })
    return console.log(describeAsking(now, projects))
  }
  await client.request('project.fullPermission', { project: project.id, on: says })
  const as = says === null ? ', as in the settings' : ''
  console.log(`${FULL_PERMISSION} is ${after ? 'on' : 'off'} in ${project.name}${as}.`)
  if (after) console.log(dim('What its agents did without asking: vecdo log --project <path>'))
}

/** A repository by its name, or by its folder when two have the same name. */
function pickFound(found: FoundProject[], name: string): FoundProject {
  const matches = found.filter((project) => project.name === name || project.path === resolve(name))
  if (matches.length === 1 && matches[0]) return matches[0]
  if (matches.length > 1)
    throw new Error(`Several are called ${name}. Say the folder: ${matches.map(({ path }) => path).join(', ')}`)
  throw new Error(`No repository with chats is called "${name}". See them: vecdo import`)
}

/**
 * Brings in the servers the user has set up in their CLIs: the named ones, or else those for all projects that are no
 * part of another app. Says what else was found.
 */
async function importServers(client: EngineClient, names: string[]) {
  const found = await client.request('mcp.found', {})
  if (found.length === 0) return console.log('Your other agents have no MCP servers that Vecdo does not have.')
  const unknown = names.filter((name) => !found.some((server) => server.name === name))
  if (unknown.length > 0)
    throw new Error(`Not found: ${unknown.join(', ')}. Found: ${found.map(({ name }) => name).join(', ')}`)
  const chosen = names.length > 0 ? found.filter(({ name }) => names.includes(name)) : found.filter((s) => s.suggested)
  if (chosen.length > 0) {
    const added = await client.request('mcp.import', {
      servers: chosen.map(({ key }) => ({ key, id: randomUUID() })),
    })
    console.log(`Added ${added.map(({ name }) => bold(name)).join(', ')}. They connect now; see them with: vecdo mcp`)
    for (const { name, note } of chosen) if (note) console.log(`${bold(name)}: ${note}`)
  }
  const rest = found.filter((server) => !chosen.includes(server))
  if (rest.length > 0)
    console.log(
      dim(`Also found, for one project or a part of another app: ${rest.map(({ name }) => name).join(', ')}.`),
      dim('Add one with: vecdo mcp import <name>'),
    )
}

/**
 * Adds skills from owner/repo of GitHub, the address of a repository, a folder or a .skill or .zip file: all it has, or
 * those named. A folder is linked unless --copy.
 */
async function addSkills(client: EngineClient, source = '', names: string[], projectId?: string): Promise<void> {
  if (!source) throw new Error('Say where: vecdo skills add <owner/repo | address | folder | file.skill>')
  const path = resolve(source)
  const there = existsSync(path)
  const from = there && /\.(skill|zip)$/i.test(path) ? { file: path } : there ? { folder: path } : { git: source }
  const id = randomUUID()
  const found = await client.request('skill.look', { id, source: from, projectId })
  const wanted = names.length > 0 ? names : found.skills.filter(({ taken }) => !taken).map(({ name }) => name)
  const missing = wanted.filter((name) => !found.skills.some((skill) => skill.name === name))
  if (missing.length > 0)
    throw new Error(
      `${found.from} has no skill ${missing.join(', ')}. It has: ${found.skills.map(({ name }) => name).join(', ')}`,
    )
  if (wanted.length === 0) return console.log(`Every skill of ${found.from} is there already.`)
  const added = await client.request('skill.add', { id, names: wanted, projectId, copy: options.copy === true })
  console.log(`Added from ${found.from}: ${added.map(({ name }) => name).join(', ')}`)
  console.log(dim('A skill tells agents what to do and can bring scripts. Keep only those you trust.'))
}

async function addServer(client: EngineClient, name = '', command: string[]): Promise<void> {
  if (!name) throw new Error('Say a name and what to start: vecdo mcp add <name> -- <command>')
  if (command.length > 0 && options.url) throw new Error('Give either a command or --url, not both.')
  if (command.length === 0 && !options.url) {
    throw new Error(`Say what to start or where it is: vecdo mcp add ${name} -- <command>, or --url <address>`)
  }
  const headers = Object.fromEntries(
    (options.header ?? []).map((header) => {
      const [, key, value] = /^([\w-]+):\s*(.+)$/.exec(header) ?? []
      if (!key || !value) throw new Error(`A header looks like "Name: value", not "${header}"`)
      return [key, value]
    }),
  )
  const way = options.url ? { url: options.url, headers } : { command }
  const server = await client.request('mcp.add', { id: randomUUID(), name, ...way })
  for (const line of describeServers([server])) console.log(line)
  if (server.status === 'connected') console.log(dim('Agents get its tools from their next message on.'))
}

async function showAccounts(client: EngineClient): Promise<void> {
  const accounts = await client.request('account.list', {})
  if (accounts.length === 0) {
    console.log('No accounts yet. Add the one you already use in the terminal:\n')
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

/** The program of an agent that the user has chosen, or none, so that Vecdo looks for it again. */
async function useProgram(client: EngineClient, agent = '', program = ''): Promise<void> {
  const family = Family.safeParse(agent)
  if (!family.success || family.data === 'echo' || !program)
    throw new Error('Say which agent and which program: vecdo agents use claude ~/bin/claude, or auto to find it again')
  const { cliPaths } = await client.request('settings.get', {})
  const { [family.data]: _before, ...others } = cliPaths
  const chosen = program === 'auto' ? others : { ...others, [family.data]: resolve(program) }
  await client.request('settings.set', { cliPaths: chosen })
  const found = (await client.request('agent.list', {})).filter((a) => a.family === family.data)
  for (const line of describeAgents(found, chosen)) console.log(line)
}

/** Whether Claude Code sends Anthropic its usage metrics and error reports, for every account. */
async function setTelemetry(client: EngineClient, value = ''): Promise<void> {
  if (value !== 'on' && value !== 'off')
    throw new Error('Say "vecdo agents telemetry off", or "on". It is only about Claude Code.')
  const { claudeTelemetry } = await client.request('settings.set', { claudeTelemetry: value === 'on' })
  const agents = await client.request('agent.list', { programsOnly: true })
  for (const line of describeTelemetry(claudeTelemetry, agents)) console.log(line)
}

async function addAccount(client: EngineClient, [agent, label]: string[]): Promise<void> {
  const family = Family.safeParse(agent)
  if (!family.success || !label) throw new Error('Say which agent and a name: vecdo accounts add claude "Work"')
  if (options.key) return addKey(client, family.data, label)
  const home = options.default ? { home: null } : options.home ? { home: resolve(options.home) } : {}
  const account = await client.request('account.add', { id: randomUUID(), family: family.data, label, ...home })
  const { info } = await client.request('account.check', { id: account.id })
  if (info?.signedIn) console.log(`Added ${account.family} ${label}, signed in${as(info.email)}.`)
  else await signIn(client, account)
  await offerSignIns(client, account)
}

/** Servers like Figma, which each login signs in to by itself: a new login has not yet, and its CLI can. */
async function offerSignIns(client: EngineClient, account: Account): Promise<void> {
  const servers = (await client.request('mcp.list', {})).filter(
    ({ status, logins }) =>
      status === 'direct' &&
      logins.some(({ accountId, state }) => accountId === account.id && (state === 'unknown' || state === 'signedOut')),
  )
  for (const { name } of servers)
    console.log(dim(`${account.label} has not signed in to ${name} yet: vecdo mcp login ${name} signs it in.`))
}

async function addKey(client: EngineClient, family: Family, label: string): Promise<void> {
  const budget = readBudget(options.budget)
  const secret = await readSecret('API key (it is not shown): ')
  const account = await client.request('account.add', { id: randomUUID(), family, label, key: { secret, budget } })
  console.log(`Added ${family} ${label}. ${describeBudget(account).text}.`)
  console.log(dim('The key is in the keychain of this computer. Vecdo only uses it for tasks where you choose it.'))
  console.log(dim('As far as its budget nobody is asked for money. At the end of it its tasks stop at a safe point.'))
  console.log(dim('What was spent is an estimate, so set a spend limit in the console of the provider as well.'))
}

function readBudget(text = ''): number {
  const budget = Number(text.replace(/^\$/, ''))
  if (!(budget > 0))
    throw new Error('Say how many US dollars may be spent with the API key in a month, like: --budget 20')
  return budget
}

/** Not every CLI says who is signed in. */
const as = (email?: string | null) => (email ? ` as ${email}` : '')

async function signIn(client: EngineClient, account: Account): Promise<void> {
  console.log(`Your browser opens the sign-in page for ${bold(`${account.family} ${account.label}`)}.`)
  console.log(dim('Sign in there with the right account. If another one is open, sign out of the website first.'))
  const { info } = await client.request('account.login', { id: account.id })
  console.log(`Signed in${as(info?.email)}.`)
}

/** An automation by its name, or by its number in "vecdo automations". */
function pickAutomation(automations: Automation[], wanted: string): Automation {
  const byNumber = /^\d+$/.test(wanted) ? automations[Number(wanted) - 1] : undefined
  const byName = automations.filter(({ name }) => name.toLowerCase() === wanted.trim().toLowerCase())
  const found = byNumber ?? (byName.length === 1 ? byName[0] : undefined)
  if (found) return found
  const names = automations.map(({ name }) => `"${name}"`).join(', ')
  if (!wanted) throw new Error(`Say which automation: ${names || 'there are none yet'}`)
  throw new Error(`There is no automation "${wanted}". You have: ${names || 'none yet'}`)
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

/** The account and the model that were chosen for the chat since, or of its last message, or those of the options. */
async function sameAgain(client: EngineClient, accounts: Account[], { lastTurn: turn, next }: Chat) {
  const lastTurn = next ?? turn
  const account = options.account
    ? pickAccount(accounts, options.account)
    : (accounts.find((a) => a.id === lastTurn?.accountId) ?? (await accountWithMostLeft(client, accounts)))
  const before = accounts.find((a) => a.id === lastTurn?.accountId)
  const isSameAgent = before?.family === account.family
  // The model and effort of the last message stay with the same agent, another agent starts with its own.
  const usual =
    isSameAgent && lastTurn ? { model: lastTurn.model, effort: lastTurn.effort } : await defaultModel(client, account)
  const model = options.model ?? usual.model
  const effort = options.effort ? readEffort() : model === usual.model ? usual.effort : null
  return { accountId: account.id, model, effort }
}

function readEffort(): Effort | null {
  if (!options.effort) return null
  const effort = Effort.safeParse(options.effort.toLowerCase())
  if (!effort.success) throw new Error(`The effort is one of: ${Effort.options.join(', ')}`)
  return effort.data
}

async function run(
  client: EngineClient,
  accounts: Account[],
  chat: Chat,
  workspace: Workspace,
  turn: { accountId: string; model: string; effort: Effort | null; text: string },
): Promise<void> {
  detachOnInterrupt(workspace)
  const { lastSeq } = chat
  const message = { id: randomUUID(), chatId: chat.id, ...turn }
  // What the user wrote counts as theirs, where the terminal stands in for an app, and never what Vecdo wrote for them.
  await (turn.text === CONTINUE ? client.request('turn.start', message) : client.write(message))
  if (await follow(client, chat.id, lastSeq, accounts, taskName(workspace))) await printOffered(client, chat, workspace)
  else process.exitCode = 1
  printPlace(workspace)
}

/** The one question about documents, under the answer after which the engine asks it. */
async function printOffered(client: EngineClient, chat: Chat, workspace: Workspace): Promise<void> {
  const offer = await offeredDocs(client, chat)
  if (offer) printOffer(offer, taskName(workspace))
}

function printOffer(offer: DocsOffer, task: string): void {
  const [question = '', ...rest] = describeOffer(offer, `vecdo docs ${task}`)
  console.log(`\n${bold(question)}\n${rest.map(dim).join('\n')}`)
}

/** Control-C leaves the task running. */
function detachOnInterrupt(workspace: Workspace): void {
  const name = taskName(workspace)
  process.once('SIGINT', () => {
    console.log(dim(`\nThe task keeps running. See it: vecdo watch ${name}   Stop it: vecdo stop ${name}`))
    process.exit(0)
  })
}

const printPlace = (workspace: Workspace) => {
  const others = workspace.repositories.map(
    ({ repository, path, branch }) => `\nAlso ${basename(repository)}: ${path}, on ${branch}`,
  )
  console.log(
    dim(
      `Folder ${workspace.path}\nBranch ${workspace.branch}${others.join('')}   Go on: vecdo say ${taskName(workspace)} "..."`,
    ),
  )
}

/** A terminal answers once: what lasts longer, like "Always" or Full access, is given in the app. */
export const COUNTED_ONCE =
  'Counted once: an answer from a terminal never lasts longer. For the task, always or Full access, answer in the Vecdo app.'
export const CONFIRM_IN_APP = 'Confirm it in the Vecdo app …'

/**
 * Where the terminal stands in for the app, like on a server, it takes over what was allowed before the devices had
 * keys, and says what. Where an app of the user is known, the first app does this, and shows it there.
 */
async function takeOver(client: EngineClient): Promise<void> {
  if (!client.standsIn) return
  const unproven = await client.request('grant.unproven', {})
  if (unproven.length === 0) return
  await client.request('grant.adopt', { subjects: unproven.map(({ what, value }) => ({ what, value })) })
  const lines = unproven.map(({ label }) => `  ${label}`)
  console.error(dim(`Vecdo keeps what you allowed before, now with the key of this terminal:\n${lines.join('\n')}`))
}

async function main([name, ...args]: string[]): Promise<void> {
  if (options.help || (name === undefined && !isInteractive)) return console.log(HELP)
  if (name === 'quit') {
    const isStopped = await stopEngine(undefined, undefined, { forGood: true })
    return console.log(isStopped ? 'The engine is stopped.' : 'The engine was not running.')
  }
  const command = name && Object.hasOwn(commands, name) ? commands[name] : undefined
  if (name && !command) throw new Error(`Unknown command "${name}". See: vecdo --help`)
  const client = await openEngine()
  await takeOver(client)
  // Who says something about it now needs nobody to say it first.
  if (!(name === 'ask' && args[0] === 'full')) {
    const told = await beginPermission(client, isInteractive)
    if (told) console.error(told)
  }
  // What says what agents may do waits for a yes in the app, where an app of the user is known.
  if (command) client.onConfirming(() => console.error(dim(CONFIRM_IN_APP)))
  try {
    if (command) await command(client, args)
    else await openApp(client, { folder: options.project ?? process.cwd() })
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
