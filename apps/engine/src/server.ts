import { createHash, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import {
  type Account,
  type BrowserCommand,
  type Change,
  type ChatEvent,
  ClientMessage,
  covers,
  type Decision,
  excerpt,
  type InstallNow,
  isProven,
  type Level,
  type LookedFolder,
  MESSAGE_ATTACHMENT_BYTES,
  type Method,
  methods,
  type Params,
  PERMISSION,
  PROTOCOL_VERSION,
  type Proof,
  RequestError,
  type Result,
  type ServerMessage,
  type Skill,
  searchWords,
  type VoiceEvent,
  WORDS,
  withoutTaskLinks,
} from '@vecdo/protocol'
import { type WebSocket, WebSocketServer } from 'ws'
import { AskedTwice } from './asked-twice.ts'
import type { Attachments } from './attachments.ts'
import type { Automations } from './automations.ts'
import type { Backups } from './backups.ts'
import type { Browser } from './browser.ts'
import type { Cards } from './cards.ts'
import { chatPart } from './chat-part.ts'
import type { Computer } from './computer.ts'
import type { Confirmations } from './confirmations.ts'
import type { Context } from './context.ts'
import type { Decider } from './decider.ts'
import type { Decisions } from './decisions.ts'
import type { Devices } from './devices.ts'
import type { DiagnosticsAsk } from './diagnostics.ts'
import type { DocsOffers } from './docs-offer.ts'
import type { SaidEnough } from './enough.ts'
import type { FileFinder } from './find-files.ts'
import type { FollowUps } from './follow-ups.ts'
import type { GitHub } from './github.ts'
import type { GithubSignIn } from './github-sign-in.ts'
import type { Ideas } from './ideas.ts'
import type { Importer } from './importer.ts'
import type { Because, InTheirPlace } from './in-their-place.ts'
import type { LateAsks } from './late-asks.ts'
import type { LeftBehind } from './left-behind.ts'
import type { LetDo } from './let-do.ts'
import { may, needOf, refusal } from './levels.ts'
import type { LocalSetup } from './local-setup.ts'
import type { Many } from './many.ts'
import type { MarkedByUser } from './marked-done.ts'
import type { McpServers } from './mcp-servers.ts'
import type { Moves } from './moves.ts'
import type { Pauses } from './pauses.ts'
import type { Preferences } from './preferences.ts'
import { problemOf } from './problems.ts'
import type { Adapters, Runner } from './runner.ts'
import type { Service } from './service.ts'
import type { Asker } from './sign-ins.ts'
import type { SkillInstaller } from './skill-install.ts'
import type { Skills } from './skills.ts'
import { webProjects } from './stays-yours.ts'
import type { StorageOfData } from './storage.ts'
import type { Store } from './store.ts'
import type { Switching } from './switching.ts'
import { SecretRefused, type TaskSecrets } from './task-secrets.ts'
import type { TaskStates } from './task-states.ts'
import type { Terminals, Viewer } from './terminals.ts'
import type { VecdoBot } from './vecdo-bot.ts'
import type { BotSwitches } from './vecdo-bot-switch.ts'
import type { Speaker, Voice } from './voice.ts'
import type { Workspaces } from './workspaces.ts'

const HELLO_TIMEOUT_MS = 5_000
/** Room for the files of one message in base64, which is a third larger, and the rest of it. */
const MAX_MESSAGE_BYTES = Math.ceil((MESSAGE_ATTACHMENT_BYTES * 4) / 3) + 2 * 1024 * 1024
/**
 * A client that falls this far behind is cut off. It connects again and continues from its last event. Far above the
 * largest single reply, like a picture of a task or a video that an agent showed, which a window takes a moment to read.
 */
const MAX_UNSENT_BYTES = 256 * 1024 * 1024
const PAGE = 500
/** How many found messages a search gives. */
const SEARCH_LIMIT = 30

type Handlers = { [M in Method]: (params: Params<M>) => Result<M> | Promise<Result<M>> }

interface Parts {
  adapters: Adapters
  store: Store
  context: Context
  decisions: Decisions
  decider: Decider
  runner: Runner
  workspaces: Workspaces
  moves: Moves
  skills: Skills
  installer: SkillInstaller
  mcp: McpServers
  importer: Importer
  terminals: Terminals
  browser: Browser
  attachments: Attachments
  storage: StorageOfData
  automations: Automations
  followUps: FollowUps
  lateAsks: LateAsks
  vecdoBot: VecdoBot
  cards: Cards
  letDo: LetDo
  switches: BotSwitches
  switching: Switching
  many: Many
  inTheirPlace: InTheirPlace
  enough: SaidEnough
  marked: MarkedByUser
  docs: DocsOffers
  computer: Computer
  leftBehind: LeftBehind
  pauses: Pauses
  ideas: Ideas
  preferences: Preferences
  devices: Devices
  confirmations: Confirmations
  backups: Backups
  localSetup: LocalSetup
  taskSecrets: TaskSecrets
  states: TaskStates
  service: Service
  voice: Voice
  github: GitHub
  githubSignIn: GithubSignIn
  /** What a folder is that the user chose for a project (folder-look.ts). */
  look(path: string): Promise<LookedFolder | null>
  finder: FileFinder
  addAccount(params: Params<'account.add'>): Promise<Account>
  changeAccount(params: Params<'account.change'>): Promise<Account>
  removeAccount(params: Params<'account.remove'>): Promise<Result<'account.remove'>>
  separateAccount(params: Params<'account.separate'>, by: Asker): Promise<Account>
  /** Installs a CLI, or git on Windows, with the installer of its maker (install.ts). */
  install(params: Params<'agent.install'>): Promise<Result<'agent.install'>>
  findGit(): Result<'git.find'>
  /** Takes back an update of a CLI that waits for its agents, and ends an installation or an update that runs. */
  cancelUpdate(params: Params<'agent.cancelUpdate'>): Promise<Result<'agent.cancelUpdate'>>
  /** What it installs or updates now. */
  installsNow(): InstallNow[]
  /** The CLIs on this computer, with what an update of each waits for. */
  agents(params: Params<'agent.list'>): Promise<Result<'agent.list'>>
  /** Ends the engine, after the answer has gone out. `forGood`: no other one starts right after it, like with an update. */
  quit(forGood: boolean): void
  /** What helps to find out why something does not work, as one text without secrets (diagnostics.ts). */
  diagnostics(ask: DiagnosticsAsk): Promise<{ name: string; text: string }>
  /** The task that the diagnostics would hold. */
  diagnosticsTask(): { turnId: string; title: string } | null
}

export interface Server {
  url: string
  /** Whether a client shows a chat right now. */
  shows(chatId: string): boolean
  close(): Promise<void>
}

/**
 * Listens on this computer only. Every connection has to present the token first, which lets it read. What it may do
 * beyond that depends on the device it proves (`devices.ts`).
 */
export async function startServer(engine: Parts, token: string): Promise<Server> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, maxPayload: MAX_MESSAGE_BYTES })
  await once(wss, 'listening')
  const connections = new Set<Connection>()
  engine.store.onEvent((event) => {
    for (const connection of connections) connection.publish(event)
  })
  engine.store.onDecision((decision) => {
    for (const connection of connections) connection.publishDecision(decision)
  })
  const publishChange = (change: Change) => {
    for (const connection of connections) connection.publishChange(change)
  }
  engine.store.onChange((change) =>
    publishChange(change.kind === 'chat' ? { ...change, chat: engine.states.withState(change.chat) } : change),
  )
  engine.states.onChange((chat) => publishChange({ kind: 'chat', chat }))
  engine.mcp.onChange(publishChange)
  // Only for the connections of devices, which know these kinds of changes.
  engine.devices.onChange((devices) => {
    for (const connection of connections) connection.publishOwn({ kind: 'devices', devices })
  })
  engine.confirmations.onChange((confirmations) => {
    for (const connection of connections) connection.publishOwn({ kind: 'confirmations', confirmations })
  })
  // What Vecdo Bot does in the place of the user goes the same way as what an app asks, without a connection.
  const askedTwice = new AskedTwice()
  const own = new Connection(NO_SOCKET, engine, token, askedTwice)
  engine.inTheirPlace.useRequests((...request) => own.inTheirPlace(...request))
  wss.on('connection', (socket) => {
    const connection = new Connection(socket, engine, token, askedTwice)
    connections.add(connection)
    socket.on('close', () => {
      connections.delete(connection)
      engine.terminals.leave(connection)
      engine.browser.leave(connection)
      engine.voice.leave(connection)
      engine.confirmations.left(connection)
      engine.runner.signIns.left(connection)
      engine.mcp.left(connection)
    })
  })
  return {
    url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`,
    shows: (chatId) => [...connections].some((connection) => connection.shows(chatId)),
    async close() {
      const closed = once(wss, 'close')
      wss.close()
      for (const socket of wss.clients) socket.terminate()
      await closed
    },
  }
}

/** For what the engine asks itself: nobody hears anything, and nothing comes in. */
const NO_SOCKET = {
  ...{ OPEN: 1, readyState: 3, bufferedAmount: 0 },
  ...{ on: () => {}, send: () => {}, close: () => {}, terminate: () => {} },
} as unknown as WebSocket

class Connection implements Viewer, Speaker {
  readonly #socket: WebSocket
  readonly #store: Store
  readonly #handlers: Handlers
  readonly #live = new Set<string>()
  readonly #devices: Devices
  readonly #cards: Cards
  readonly #confirmations: Confirmations
  readonly #letDo: LetDo
  readonly #vecdoBot: VecdoBot
  readonly #askedTwice: AskedTwice
  /** What the device of this connection signs to prove itself, which no other connection gets. */
  readonly #challenge: string
  /**
   * The number of the newest `chat.watch` or `chat.unwatch` of each chat. A watch that still sends old events stops when
   * another one or an unwatch came meanwhile, so that it neither goes on sending nor turns the chat live again.
   */
  readonly #watches = new Map<string, number>()
  #trusted = false
  /** Whether the client wants to hear about every change. */
  #watching = false
  /** The device that this connection proved. `null`: none, so it only reads. */
  #deviceId: string | null = null
  /** Whether the client knows of devices at all, and so of the changes about them. */
  #proves = false

  /** `askedTwice`: the same for all connections, because a request comes again over another one. */
  constructor(socket: WebSocket, engine: Parts, token: string, askedTwice: AskedTwice) {
    const {
      store,
      context,
      decisions,
      decider,
      runner,
      workspaces,
      moves,
      skills,
      installer,
      mcp,
      importer,
      terminals,
      browser,
      attachments,
      storage,
      automations,
      followUps,
      lateAsks,
      vecdoBot,
      cards,
      letDo,
      switches,
      enough,
      marked,
      docs,
      switching,
      many,
      computer,
      leftBehind,
      pauses,
      ideas,
      preferences,
      devices,
      confirmations,
      backups,
      localSetup,
      service,
      voice,
      github,
      githubSignIn,
      finder,
      taskSecrets,
      states,
    } = engine
    const { addAccount, changeAccount, removeAccount, separateAccount } = engine
    /** The skills at these folders, as `skill.list` describes them, for every project or for one. */
    const skillsAt = (paths: Set<string>, projectId?: string) => {
      const roots = projectId
        ? [store.getProject(projectId).path]
        : [null, ...store.listProjects().map(({ path }) => path)]
      const found = new Map<string, Skill>()
      for (const root of roots)
        for (const skill of skills.list(root)) if (paths.has(skill.path)) found.set(skill.path, skill)
      return [...found.values()]
    }
    this.#socket = socket
    this.#store = store
    this.#devices = devices
    this.#cards = cards
    this.#confirmations = confirmations
    this.#letDo = letDo
    this.#vecdoBot = vecdoBot
    this.#askedTwice = askedTwice
    this.#challenge = devices.challenge()
    /** The device of this connection, for what only a device asks. */
    const own = (): string => {
      if (this.#deviceId === null) throw new RequestError('unauthorized', 'This connection proved no device')
      return this.#deviceId
    }
    this.#handlers = {
      hello: (params) => {
        if (!sameSecret(params.token, token)) throw new RequestError('unauthorized', 'Wrong token')
        if (params.protocol !== PROTOCOL_VERSION) {
          throw new RequestError(
            'protocol_mismatch',
            `The engine speaks protocol ${PROTOCOL_VERSION}, the app ${params.protocol}. Update the older one.`,
          )
        }
        this.#trusted = true
        clearTimeout(timer)
        return { protocol: PROTOCOL_VERSION, challenge: this.#challenge }
      },
      'device.prove': (params) => {
        const proved = devices.prove(this.#challenge, params)
        this.#proves = true
        this.#deviceId = proved.device?.id ?? null
        return proved
      },
      'device.list': () => devices.list(),
      'device.accept': ({ id, publicKey }) => devices.accept(id, publicKey, own()),
      'device.add': (params) => devices.add(params, own()),
      'device.remove': ({ id }) => {
        devices.remove(id, own())
        return {}
      },
      'device.startOver': () => devices.startOver(own()),
      'device.terminal': ({ on }) => devices.terminal(on),
      'grant.unproven': () => devices.unproven(),
      // Done where the signature of the request is kept with what it takes over (`#granting`): nothing waits here.
      'grant.adopt': () => ({ adopted: 0 }),
      'confirmation.list': () => confirmations.list(),
      'confirmation.answer': ({ id, yes, proof }) => {
        const waiting = confirmations.requestOf(id)
        if (yes && waiting && isProven(waiting.method) && !proof) {
          throw new RequestError('invalid', 'This needs the signature of your device')
        }
        confirmations.answer(id, yes, own(), proof)
        return {}
      },
      'engine.watch': () => {
        this.#watching = true
        return {}
      },
      'engine.status': () => {
        const installing = engine.installsNow()
        return { running: store.runningTurns(), ...(installing.length > 0 && { installing }) }
      },
      'engine.quit': ({ forGood }) => {
        setImmediate(() => engine.quit(forGood === true))
        return {}
      },
      'diagnostics.task': () => engine.diagnosticsTask(),
      'diagnostics.collect': (ask) => engine.diagnostics(ask),
      'settings.get': () => store.getSettings(),
      'settings.set': (params) => {
        const { answerAfter } = store.getSettings()
        const settings = store.changeSettings(params)
        // The time of a question changes also with full permission, when it had come with that.
        const isOther = params.answerAfter !== undefined || settings.answerAfter !== answerAfter
        if (params.fullPermission || isOther) decisions.judgeAgain()
        const answers = params.vecdoBot?.answers
        // At once, also what it looks at or checks now.
        if (answers !== undefined) vecdoBot.answersSwitched(answers)
        if (params.voice) voice.changed()
        return settings
      },
      'permission.begin': ({ answerAfter }) => {
        const settings = store.beginPermission(answerAfter)
        decisions.began()
        return settings
      },
      'permission.told': () => store.toldOfPermission(),
      'account.add': async (params) => {
        const added = await addAccount(params)
        mcp.accountsChanged()
        return added
      },
      'account.change': (params) => changeAccount(params),
      'account.list': ({ removed }) => store.listAccounts({ removed }),
      'account.rename': ({ id, label }) => store.renameAccount(id, label),
      'account.remove': async (params) => {
        const removed = await removeAccount(params)
        mcp.accountsChanged(params.id)
        return removed
      },
      'account.check': ({ id }) => runner.check(id),
      'account.pause': ({ id, pause }) => store.pauseAccount(id, pause),
      'account.login': ({ id }) => runner.login(id, this),
      'account.stopLogin': ({ id }) => {
        runner.signIns.stop(id)
        return {}
      },
      'account.signInState': ({ id }) => runner.signInState(id),
      'account.signInByCode': ({ id }) => runner.signInByCode(id),
      'account.signInCode': ({ id, code }) => runner.signInCode(id, code),
      'account.deviceCode': ({ id }) => runner.deviceCode(id),
      'account.openDevicePage': ({ id }) => runner.openDevicePage(id),
      'account.signInByBrowser': ({ id }) => runner.signInByBrowser(id),
      'account.follow': ({ id }) => runner.follow(id),
      'account.separate': async (params) => {
        const separate = await separateAccount(params, this)
        mcp.accountsChanged(params.id) // its new folder has signed in to nothing yet
        return separate
      },
      'project.add': (params) => workspaces.addProject(params),
      'project.computer': ({ id }) => workspaces.computer(id),
      // For the bot, which may do it while nobody is there, git opens no window for a sign-in: that is never its own.
      'project.clone': (params) => workspaces.cloneProject(params, { userAsked: socket !== NO_SOCKET }),
      'project.list': () => workspaces.listProjects(),
      'github.repos': ({ refresh }) => github.repos(refresh),
      'github.state': () => githubSignIn.state(),
      'github.connect': () => githubSignIn.connect(),
      'github.code': () => githubSignIn.code,
      'github.openPage': async () => {
        await githubSignIn.openPage()
        return {}
      },
      'github.stop': () => {
        githubSignIn.stop()
        return {}
      },
      'project.repositories': ({ projectId, paths }) => workspaces.setRepositories(projectId, paths),
      'project.rename': ({ id, name }) => store.renameProject(id, name),
      'project.branches': ({ projectId }) => workspaces.branches(projectId),
      'project.prefetch': ({ projectId, from }) => workspaces.prefetchBranch(projectId, from ?? null),
      'branch.list': ({ projectId }) => workspaces.listBranches(projectId),
      'branch.fetch': ({ projectId }) => workspaces.fetchBranches(projectId),
      'branch.sync': ({ projectId }) => workspaces.syncBranches(projectId),
      'branch.cleanup': async ({ projectId }) => ({ deleted: await workspaces.cleanBranches(projectId) }),
      'branch.preview': (params) => workspaces.switchPreview(params),
      'branch.switch': (params) => workspaces.switchBranch(params),
      'project.connectGit': (params) => workspaces.connectGit(params),
      'project.hide': ({ id, hidden }) => store.hideProject(id, hidden),
      'project.docs': ({ id, docs }) => store.setDocsOf(id, docs),
      'project.access': ({ id, access }) => store.setProjectAccess(id, access),
      'project.frontends': async () => (await webProjects(store)).map(({ projectId, by }) => ({ projectId, by })),
      'project.fullPermission': ({ project, on }) => {
        const changed = store.setFullPermission(project, on)
        decisions.judgeAgain()
        return changed
      },
      'project.remove': ({ id }) => workspaces.removeProject(id),
      'workspace.archive': ({ id, losing }) => workspaces.archive(id, { losing }),
      'workspace.losses': ({ workspaceIds }) => workspaces.losses(workspaceIds),
      'workspace.restore': ({ id }) => workspaces.restore(id),
      'workspace.hide': ({ workspaceIds, hidden, was }) =>
        was
          ? store.hideAsBefore(was.filter(({ workspaceId }) => workspaceIds.includes(workspaceId)))
          : store.hideWorkspaces(workspaceIds, hidden, (ids) => states.heldUp(ids)),
      'workspace.delete': ({ id }) => workspaces.delete(id),
      'workspace.archiveMany': (params) => many.archive(params),
      'workspace.restoreMany': (params) => many.restore(params),
      'workspace.look': (params) => many.look(params),
      'workspace.deleteMany': (params) => many.delete(params),
      'storage.get': () => storage.measure(),
      'storage.finished': ({ projectId, quick, workspaceIds, sizes }) =>
        storage.finished(projectId, { quick, workspaceIds, ...(sizes === undefined ? {} : { sizes }) }),
      'storage.sizes': async ({ workspaceIds }) => ({ sizes: await storage.sizes(workspaceIds) }),
      'storage.clean': ({ what, workspaceIds }) => storage.clean(what, workspaceIds),
      'usage.get': (params) => store.usage(params),
      'limits.history': ({ accountId }) => store.limitHistory(accountId),
      'workspace.create': (params) => workspaces.create(params),
      'workspace.addRepository': ({ id, repository }) => workspaces.addRepository(id, repository),
      'workspace.move': (params) => moves.move(params),
      'workspace.list': ({ projectId }) => store.listWorkspaces(projectId),
      'workspace.changes': ({ id, repository }) => workspaces.changes(id, repository),
      'workspace.network': ({ id }) => store.listNetwork(id),
      'workspace.update': ({ id, repository }) => workspaces.update(id, repository),
      'workspace.diff': ({ id, path, repository }) => workspaces.diff(id, path, repository),
      'workspace.files': ({ id, path, repository }) => workspaces.files(id, path, repository),
      'files.find': ({ projectId, workspaceId, query }) => finder.find(projectId, workspaceId, query),
      'artifact.read': ({ projectId, name, chatId }) => context.readArtifact(projectId, name, chatId),
      'workspace.read': ({ id, path, repository, preview }) => workspaces.read(id, path, repository, preview),
      'workspace.locate': ({ id, paths }) => workspaces.locate(id, paths),
      'workspace.apply': ({ id, keep }) => workspaces.apply(id, keep),
      'workspace.leftToApply': ({ id }) => workspaces.leftToApply(id),
      'workspace.unapply': ({ id, keep }) => workspaces.unapply(id, keep),
      'terminal.open': (params) => terminals.open(params, this),
      'terminal.write': ({ id, data }) => {
        terminals.write(id, data)
        return {}
      },
      'terminal.resize': ({ id, cols, rows }) => {
        terminals.resize(id, cols, rows)
        return {}
      },
      'terminal.close': ({ id }) => {
        terminals.close(id)
        return {}
      },
      'terminal.running': async ({ id }) => ({ command: await terminals.running(id) }),
      'browser.host': () => {
        browser.host(this)
        return {}
      },
      'browser.result': ({ id, reply }) => {
        browser.answer(id, reply)
        return {}
      },
      'voice.key': (params) => voice.key(params),
      'voice.start': (params) => {
        voice.start(this, params)
        return {}
      },
      'voice.sound': (params) => {
        voice.sound(this, params)
        return {}
      },
      'voice.done': (params) => {
        voice.done(this, params)
        return {}
      },
      'voice.stop': (params) => {
        voice.stop(this, params)
        return {}
      },
      'voice.here': (params) => {
        voice.here(this, params)
        return {}
      },
      'voice.mute': (params) => {
        voice.mute(this, params)
        return {}
      },
      'voice.answer': (params) => {
        voice.answer(this, params)
        return {}
      },
      'voice.today': () => ({ seconds: voice.today() }),
      'chat.create': (params) => states.withState(store.createChat(params)),
      'chat.list': ({ workspaceId }) => states.withStates(store.listChats(workspaceId)),
      'chat.rename': ({ id, title }) => states.withState(store.renameChat(id, title)),
      'chat.renameMany': ({ chats }) => ({ renamed: store.renameChats(chats) }),
      'chat.read': ({ id, seq }) => states.withState(store.readChat(id, seq)),
      'chat.unread': ({ id }) => states.withState(store.unreadChat(id)),
      'chat.search': ({ query, projectId }) =>
        store
          .searchHistory(projectId ?? null, query, SEARCH_LIMIT, null)
          .map(({ chatId, workspaceId, what, text, at }) => ({
            ...{ chatId, workspaceId, what, at },
            text: excerpt(withoutTaskLinks(text), searchWords(query)),
          })),
      'chat.part': ({ chatId, until, wanted }) => chatPart(store, chatId, until, wanted),
      'chat.pages': ({ chatId, until }) => store.readPages(chatId, until),
      'chat.watch': (params) => this.#watch(params),
      'chat.unwatch': ({ chatId }) => {
        // Also for a chat that is gone: there is nothing to send of it.
        this.#live.delete(chatId)
        this.#watches.set(chatId, (this.#watches.get(chatId) ?? 0) + 1)
        return {}
      },
      // Vecdo Bot works on the login that the engine chooses, with what happened meanwhile.
      'turn.start': (params) => (vecdoBot.is(params.chatId) ? vecdoBot.say(params) : runner.start(params)),
      'attachment.read': ({ id }) => attachments.read(id),
      'folder.describe': ({ path }) => runner.describeFolder(path),
      'folder.look': ({ path }) => engine.look(path),
      'turn.stop': ({ id }) => runner.stop(id, 'user'),
      'chat.enough': ({ id, on, asked }) =>
        states.withState(on && asked === undefined ? marked.press(id) : enough.press(id, on, asked)),
      'chat.done': (params) => marked.mark(params),
      'chat.notDone': (params) => marked.takeBack(params),
      'chat.docs': (params) => states.withState(docs.answer(params)),
      'pause.get': () => pauses.state(),
      'pause.look': ({ chatIds }) => ({ tasks: pauses.look(chatIds) }),
      'pause.start': (params) => pauses.start(params),
      'pause.resume': (params) => pauses.resume(params),
      'computer.now': () => computer.now(),
      'computer.look': () => computer.look(),
      'leftRunning.stop': async ({ ids, data }) => ({
        programs: await leftBehind.stop(ids, { data: data === true, byBot: socket === NO_SOCKET }),
      }),
      'bot.get': () => vecdoBot.get(),
      'bot.switch': (params) => vecdoBot.switch(params),
      'bot.stop': (params) => vecdoBot.stop(params),
      'bot.resume': (params) => vecdoBot.resume(params),
      'bot.hand': (params) => vecdoBot.hand(params),
      'bot.handProject': (params) => vecdoBot.handProject(params),
      'bot.handEverything': (params) => vecdoBot.handEverything(params),
      'bot.manage': (params) => vecdoBot.manage(params),
      'bot.lend': (params) => vecdoBot.lend(params),
      'bot.cards': () => cards.list(),
      // Only with the signature of the user's app, see `#granting`.
      'bot.pressCard': () => {
        throw new RequestError('unauthorized', 'Only your app presses a card')
      },
      'bot.leaveCard': (params) => cards.leave(params),
      'bot.log': ({ limit, ...some }) => vecdoBot.log(limit, some),
      'bot.away': () => vecdoBot.away(),
      'bot.awaySeen': (params) => vecdoBot.awaySeen(params),
      'user.here': () => vecdoBot.userIsHere(),
      'bot.dropLeft': (params) => vecdoBot.dropLeft(params),
      'asks.wait': (params) => {
        const chat = lateAsks.wait(params)
        // Whoever else watches hears it first: of a chat that only one client got nobody is told again.
        states.look()
        return states.withState(chat)
      },
      'asks.goOn': (params) => {
        const chat = lateAsks.goOn(params)
        states.look()
        return states.withState(chat)
      },
      'bot.handOver': (params) => vecdoBot.handOver(params),
      'bot.takeBack': (params) => vecdoBot.takeBack(params),
      'bot.notes': () => vecdoBot.notes.list(),
      'bot.note': (params) => vecdoBot.writeNote(params),
      'bot.memory': () => vecdoBot.memories.all(),
      'bot.changeNote': (params) => vecdoBot.changes(() => vecdoBot.memories.change(params)),
      'bot.order': (params) => vecdoBot.changes(() => vecdoBot.memories.order(params)),
      'bot.undoNote': ({ ids }) => vecdoBot.changes(() => vecdoBot.notes.undo(ids)),
      'turn.switch': (params) => runner.switch(params),
      'chat.switchMany': (params) => switching.many(params),
      'bot.switchBack': (params) => switches.undo(params),
      'turn.undo': ({ id }) => runner.undo(id),
      'context.read': (params) => context.read(params),
      'context.write': (params) => context.write(params),
      'context.memoryDays': ({ projectId }) => context.memoryDays(projectId),
      'context.readMemoryDay': ({ projectId, day }) => context.readMemoryDay(projectId, day),
      'agent.list': (params) => engine.agents(params),
      'agent.install': (params) => engine.install(params),
      'agent.cancelUpdate': (params) => engine.cancelUpdate(params),
      'git.find': async ({ author }) => {
        const found = engine.findGit()
        return author && found.path ? { ...found, author: await workspaces.author() } : found
      },
      'import.scan': () => importer.scan(),
      'import.chats': ({ projectId }) => importer.chats(projectId),
      'import.open': async (params) => {
        const { chat, ...opened } = await importer.open(params)
        return { ...opened, chat: states.withState(chat) }
      },
      'checks.get': ({ projectId }) => runner.checks(projectId),
      'checks.set': ({ projectId, checks }) => runner.setChecks(projectId, checks),
      'ci.get': ({ projectId }) => runner.localCi(projectId),
      'ci.set': ({ projectId, commands }) => runner.setLocalCi(projectId, commands),
      'skill.list': ({ projectId }) => skills.list(projectId ? store.getProject(projectId).path : null),
      'skill.look': ({ id, source, projectId }) => installer.look(id, source, projectId),
      'skill.add': async ({ id, names, projectId, copy }) => {
        const added = new Set(await installer.add(id, names, projectId, copy))
        return skillsAt(added, projectId)
      },
      'skill.write': ({ name, description, body, projectId }) => {
        const path = installer.write(name, description, body, projectId)
        const [skill] = skillsAt(new Set([path]), projectId)
        if (!skill) throw new RequestError('internal', `The skill ${name} was written, but cannot be read`)
        return skill
      },
      'skill.read': ({ path }) => installer.read(path),
      'skill.remove': async ({ path }) => {
        await installer.remove(path)
        return {}
      },
      'skill.update': async ({ path }) => {
        const updated = await installer.update(path)
        const [skill] = skillsAt(new Set([path]))
        if (!skill) throw new RequestError('internal', 'The skill was updated, but cannot be read')
        return { updated, skill }
      },
      'service.get': () => service.get(),
      'service.set': ({ on }) => service.set(on),
      'mcp.list': () => mcp.list(),
      'mcp.add': (params) => mcp.add(params),
      'mcp.found': () => mcp.found(),
      'mcp.importFound': () => mcp.importFound(),
      'mcp.import': ({ servers }) => mcp.import(servers),
      'mcp.login': ({ id, accountId }) => mcp.login(id, accountId, this),
      'mcp.stopLogin': async ({ id, all }) => {
        await mcp.stopLogin(id, all)
        return {}
      },
      'mcp.check': ({ id }) => mcp.check(id),
      'mcp.trust': ({ id, trusted }) => mcp.trust(id, trusted),
      'mcp.folders': ({ id, folders }) => mcp.folders(id, folders),
      'mcp.remove': async ({ id }) => {
        await mcp.remove(id)
        automations.serverRemoved(id)
        return {}
      },
      'decision.list': (params) => store.listDecisions(params),
      'passed.list': (params) => store.listPassed(params),
      'decision.answer': ({ id, answer }) => {
        // From a terminal, while an app is known, an answer counts once, whatever was picked.
        const fromTerminal = this.#level() === 'terminal'
        return letDo.isOpen(id)
          ? letDo.decide(id, answer, fromTerminal)
          : decisions.answer(id, answer, 'user', fromTerminal)
      },
      'decider.list': ({ chatId, decisionId, limit }) => store.listDeciderRuns({ chatId, decisionId, limit }),
      'decider.rate': ({ id, rating, wanted = null, why = null }) => decider.rate(id, rating, wanted, why),
      'decider.lessons': () => store.listLessons(),
      'decider.forget': ({ id }) => {
        store.forgetLesson(id)
        return {}
      },
      'decider.topics': () => store.topicStates(),
      'decider.pause': ({ topic, paused }) => store.pauseTopic(topic, paused),
      'allowed.list': ({ projectId }) => store.listAllowed(projectId),
      'allowed.remove': ({ id }) => {
        store.removeAllowed(id)
        return {}
      },
      'idea.list': () => store.listIdeas(),
      'idea.save': (params) => ideas.save(params),
      'idea.append': (params) => ideas.append(params),
      'idea.undoAppend': (params) => ideas.undoAppend(params),
      'idea.use': (params) => ideas.use(params),
      'idea.remove': ({ id }) => ideas.remove(id),
      'preference.list': () => store.listPreferences(),
      'preference.save': (params) => preferences.save(params),
      'preference.remove': ({ id }) => preferences.remove(id),
      'backup.list': () => store.listBackups(),
      'backup.inTheWay': async ({ id }) => ({ lines: await backups.inTheWay(id) }),
      // Only a client asks this: no agent has a tool that puts back or removes what Vecdo kept.
      'backup.undo': ({ id }) => backups.undo(id),
      'backup.remove': async ({ id }) => ({ freed: await backups.remove(id) }),
      'local.list': ({ projectId, look }) => localSetup.list(projectId, look),
      // Only a client asks this: no agent has a tool that removes something of the setup.
      'local.remove': ({ id }) => localSetup.remove(id),
      'followup.list': () => store.listFollowUps(),
      'followup.change': (params) => followUps.change(params),
      'followup.start': ({ id }) => followUps.startNow(id),
      'automation.list': () => store.listAutomations(),
      'automation.save': (params) => automations.save(params),
      'automation.switch': ({ id, on }) => automations.switch(id, on),
      'automation.remove': ({ id }) => {
        store.removeAutomation(id)
        return {}
      },
      'automation.run': (params) => automations.runNow(params),
      'automation.runs': ({ id }) => store.listAutomationRuns(id),
      'automation.notes': ({ id }) => context.automationNotes(id),
      'automation.writeNotes': ({ id, text }) => context.writeAutomationNotes(id, text),
      'secret.list': ({ chatId }) =>
        (chatId ? [chatId] : taskSecrets.chats()).flatMap((id) =>
          taskSecrets.list(id).map((secret) => ({ chatId: id, ...secret, path: taskSecrets.pathOf(id, secret.name) })),
        ),
      'secret.add': ({ chatId, name, value, note }) => {
        store.getChat(chatId)
        if (store.getBot().chatId === chatId) {
          throw new RequestError('invalid', 'Vecdo Bot gets no secrets. Give this one to the task that needs it.')
        }
        try {
          const kept = taskSecrets.keep(chatId, { name, value, note: note ?? '', by: 'user' })
          const secret = taskSecrets.list(chatId).find((other) => other.name === kept.name)
          if (!secret) throw new RequestError('internal', 'The secret was kept, but cannot be read')
          return { chatId, ...secret, path: taskSecrets.pathOf(chatId, secret.name) }
        } catch (error) {
          if (error instanceof SecretRefused) throw new RequestError('invalid', error.message)
          throw error
        }
      },
      'secret.reveal': ({ chatId, name }) => {
        const value = taskSecrets.read(chatId, name)
        if (value === null) throw new RequestError('not_found', 'There is no such secret')
        return { value }
      },
      'secret.remove': ({ chatId, name }) => ({ removed: taskSecrets.remove(chatId, name) }),
    }
    const timer = setTimeout(() => socket.terminate(), HELLO_TIMEOUT_MS)
    socket.on('close', () => clearTimeout(timer))
    socket.on('error', (error) => {
      console.error(`A client connection failed: ${error.message}`)
      socket.terminate()
    })
    socket.on('message', (data) => this.#receive(String(data)))
  }

  shows(chatId: string): boolean {
    return this.#live.has(chatId)
  }

  publish(event: ChatEvent): void {
    if (this.#live.has(event.chatId)) this.#send({ type: 'event', event })
  }

  publishDecision(decision: Decision): void {
    if (this.#trusted) this.#send({ type: 'decision', decision })
  }

  publishChange(change: Change): void {
    if (this.#watching) this.#send({ type: 'change', change })
  }

  /** A change about devices or what waits for a yes, which only a client that knows devices understands. */
  publishOwn(change: Change): void {
    if (this.#watching && this.#proves) this.#send({ type: 'change', change })
  }

  /** What this connection may do now: it changes when its device is accepted or forgotten. */
  #level(): Level {
    return this.#devices.levelOf(this.#deviceId)
  }

  output(id: string, data: string): void {
    this.#send({ type: 'terminal.output', id, data })
  }

  exited(id: string, exitCode: number | null): void {
    this.#send({ type: 'terminal.exited', id, exitCode })
  }

  browse(id: string, tab: string, command: BrowserCommand): void {
    this.#send({ type: 'browser.command', id, tab, command })
  }

  voice(id: string, event: VoiceEvent): void {
    this.#send({ type: 'voice', id, event })
  }

  behind(): number {
    return this.#socket.bufferedAmount
  }

  async #receive(data: string): Promise<void> {
    let message: ClientMessage
    try {
      message = ClientMessage.parse(JSON.parse(data))
    } catch {
      this.#socket.close(1008, 'Not a valid message')
      return
    }
    const { id, method, params, proof } = message
    try {
      if (!this.#trusted && method !== 'hello') throw new RequestError('unauthorized', 'Say hello first')
      if (!Object.hasOwn(methods, method)) throw new RequestError('invalid', `Unknown method ${method}`)
      const parsed = methods[method as Method].params.safeParse(params)
      if (!parsed.success) throw new RequestError('invalid', parsed.error.message)
      const handler = this.#handlers[method as Method] as (params: unknown) => unknown
      const level = this.#level()
      const need = needOf(method as Method, parsed.data as never)
      const allowed = may(level, need)
      // An app that waits to be accepted has the rights of a terminal, and asks nobody for more.
      if (allowed !== 'yes' && level === 'terminal' && !this.#devices.isTerminal(this.#deviceId)) {
        throw new RequestError(
          'unauthorized',
          'This app is not accepted as yours yet. Say "It is mine" in one that is, in Settings › Devices.',
        )
      }
      if (allowed === 'no') throw new RequestError('unauthorized', refusal(level, need))
      if (allowed === 'confirm') {
        // For `vecdo` in a terminal, where the user typed it. The terminal waits, and an app of the user says yes or no.
        // With a yes it is the request of that app.
        this.#send({ type: 'confirming', id })
        const said = await this.#confirmations.ask(this, method, isProven(method) ? params : parsed.data)
        const result = await this.#granting(said.by, said.proof, method, params, parsed.data, handler)
        this.#send({ type: 'result', id, result })
        return
      }
      const run = async () => {
        if (level !== 'app') return handler(parsed.data)
        if (method === 'turn.start') return this.#written(params, parsed.data as Params<'turn.start'>, handler)
        if (this.#deviceId === null) return handler(parsed.data)
        return this.#granting(this.#deviceId, proof, method, params, parsed.data, handler)
      }
      const which = { deviceId: this.#deviceId, method: method as Method, once: message.once }
      const result = await this.#askedTwice.answer(which, run)
      this.#send({ type: 'result', id, result })
    } catch (error) {
      const known = error instanceof RequestError
      if (!known) console.error(`${method} failed`, error)
      const reply = known
        ? { code: error.code, message: error.message }
        : // Who has not proven the key of the engine is told nothing about this computer.
          { code: 'internal' as const, message: this.#trusted ? problemOf(error) : 'Internal error' }
      this.#send({ type: 'error', id, ...reply })
      if (!this.#trusted) this.#socket.close(1008, reply.code)
    }
  }

  /**
   * Does a request for Vecdo Bot in the place of the user, which only `InTheirPlace` lets it. What needs a signature is
   * signed by the app in which they asked for it, over exactly this request, so that it counts like one of their own.
   * `still` throws when it may not be done any more after that.
   */
  async inTheirPlace(method: Method, params: unknown, because: Because, still?: () => void): Promise<unknown> {
    const parsed = methods[method].params.safeParse(params)
    if (!parsed.success) throw new RequestError('invalid', parsed.error.message)
    const handler = this.#handlers[method] as (params: unknown) => unknown
    if (!isProven(method) || covers(method, parsed.data).length === 0) return handler(parsed.data)
    if (because.by !== 'words') throw new RequestError('unauthorized', 'Only the owner grants this')
    const { messageId, words } = because
    const said = await this.#confirmations.ask(this, method, params, { messageId, words: excerpt(words, []) })
    still?.()
    return this.#granting(said.by, said.proof, method, params, parsed.data, handler)
  }

  /**
   * Starts the turn of a message, and keeps beside it that the user wrote these words in an app of theirs, where that app
   * signed them (`WORDS`). A message without it is one all the same, and lets nobody do anything.
   */
  #written(raw: unknown, params: Params<'turn.start'>, handler: (params: unknown) => unknown): unknown {
    const { id, chatId, signed } = params
    const { text } = raw as { text: string }
    const words = { id, chatId, text }
    const deviceId = this.#deviceId
    const isKnown = this.#store.findTurn(id) ?? this.#store.findMessage(chatId, id)
    const subjects = covers(WORDS, words)
    if (isKnown || !signed || deviceId === null || text !== params.text || subjects.length === 0) return handler(params)
    if (!this.#devices.verified(deviceId, signed, WORDS, words)) return handler(params)
    return this.#devices.keeping(deviceId, signed, WORDS, words, subjects, () => handler(params))
  }

  /**
   * Does the request of a device whose word counts, and keeps its signature with what the request grants: without the
   * signature nothing that grants something is done. `raw`: the params as they came, which the device signed.
   */
  async #granting(
    deviceId: string,
    proof: Proof | undefined,
    method: string,
    raw: unknown,
    params: unknown,
    handler: (params: unknown) => unknown,
  ): Promise<unknown> {
    let subjects = isProven(method) ? covers(method, params) : []
    if (subjects.length === 0) return handler(params)
    if (!proof || !this.#devices.verified(deviceId, proof, method, raw)) {
      throw new RequestError('unauthorized', 'This grants something, so it needs the signature of your device')
    }
    if (method === 'decision.answer') {
      // Only what the question named for this answer, and only while it waits: an answer that comes too late grants nothing.
      const { id, answer, grants = [] } = params as Params<'decision.answer'>
      const decision = this.#store.getDecision(id)
      const waits = decision.status === 'waiting'
      // What was set aside for them waits no more: "Do it" lets its task do it, once and nothing beyond that.
      if (!waits && !(this.#letDo.isOpen(id) && answer === PERMISSION.once)) return handler(params)
      const named = (waits && decision.lasting?.[answer]) || []
      const strange = grants.find((each) => !named.some((one) => one.what === each.what && one.value === each.value))
      if (strange) throw new RequestError('invalid', 'This answer does not grant that')
    }
    // Nobody pressed anything for this one, so it counts only where nobody has said anything about it, whatever became
    // of what they said. Looked at before its signature takes the place of theirs.
    if (method === 'permission.begin' && this.#store.saidOfPermission()) {
      throw new RequestError('invalid', 'The user has said already whether agents work with full permission')
    }
    // Only what waits to be taken over is taken over, whatever else the request names.
    if (method === 'grant.adopt') {
      subjects = this.#devices.adoptable(subjects, deviceId)
      await this.#devices.keeping(deviceId, proof, method, raw, subjects, () => undefined)
      return { adopted: subjects.length }
    }
    // Its card looks at everything again first, and only then keeps the signature with what the press grants.
    if (method === 'bot.pressCard') {
      return this.#cards.press(params as Params<'bot.pressCard'>, (some, work) =>
        this.#devices.keeping(deviceId, proof, method, raw, some, work),
      )
    }
    // A time that ran out ends with its own signature, which the new one replaces, and while the bot is still on.
    if (method === 'bot.handEverything' || method === 'bot.switch') this.#vecdoBot.catchUp()
    return this.#devices.keeping(deviceId, proof, method, raw, subjects, () => handler(params))
  }

  async #watch({ chatId, afterSeq }: Params<'chat.watch'>): Promise<Result<'chat.watch'>> {
    this.#store.getChat(chatId)
    this.#live.delete(chatId)
    const watch = (this.#watches.get(chatId) ?? 0) + 1
    this.#watches.set(chatId, watch)
    let seq = afterSeq
    for (;;) {
      // Unwatched, or watched again, while the last page was sent: that one decides now.
      if (this.#watches.get(chatId) !== watch) return {}
      const page = this.#store.readEvents(chatId, seq, PAGE)
      const last = page.at(-1)
      if (!last) {
        // No event can be added between the empty read above and this line, so none is missed or sent twice.
        this.#live.add(chatId)
        return {}
      }
      seq = last.seq
      for (const event of page.slice(0, -1)) this.#send({ type: 'event', event })
      await this.#sendAndFlush({ type: 'event', event: last })
      if (this.#socket.readyState !== this.#socket.OPEN) return {}
    }
  }

  #send(message: ServerMessage): void {
    if (this.#socket.bufferedAmount <= MAX_UNSENT_BYTES) return void this.#socket.send(JSON.stringify(message))
    // Said in engine.log, so that a lost connection can be explained.
    console.error(`A client fell ${Math.round(this.#socket.bufferedAmount / 1024 / 1024)} MB behind and was cut off`)
    this.#socket.terminate()
  }

  /** Waits for a slow client, so a long history does not fill the memory. */
  #sendAndFlush(message: ServerMessage): Promise<void> {
    return new Promise((resolve) => this.#socket.send(JSON.stringify(message), () => resolve()))
  }
}

function sameSecret(a: string, b: string): boolean {
  const hash = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(hash(a), hash(b))
}
