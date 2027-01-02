import { type Chat, isGoverning, type Method, type Params } from '@vecdo/protocol'
import { PAUSE, RESUME, wordsOf } from './vecdo-bot-owner.ts'

// What Vecdo Bot may do in the place of the user, as the owner asked on 2026-12-26: all that they could press in the app,
// because they said what they want and not because they pressed something. This is the one table of it, with every request
// of a client, so that a new one cannot be forgotten: a request that is missing does not compile. in-their-place.ts goes
// by it, and no tool of the bot decides any of this itself.

/**
 * Who has to want it.
 *
 * - `looks`: it only reads.
 * - `itself`: it can be taken back and gives nobody more to do, so the bot does it by its own judgment to what it leads.
 *   To a task or a project that the user leads themselves, it is `asked`.
 * - `kept`: the same, and what it writes over or takes away the engine keeps first, with Undo.
 * - `asked`: the user has to have asked for it in their own words, in this message or in one that still stands.
 * - `askedNow`: the same, and only their message of this turn counts: what says what agents may do, what works later while
 *   nobody is there, and what cannot be taken back.
 * - `person`: only they themselves do it, like signing in, a key or paying. The bot says so once and opens the place.
 * - `inside`: how an app and the engine talk to each other, which is nothing that anybody wants.
 */
export type Place = 'looks' | 'itself' | 'kept' | 'asked' | 'askedNow' | 'person' | 'inside'

export interface Row<P = unknown> {
  place: Place | ((params: P) => Place)
  /** What it does, for the bot, the log and the check, like "Archive a task". */
  does: string
  /** What else is in it, for the bot that looks for that in the list. */
  has?: string
  /** How it is taken back, for the log and the report. */
  back?: string
  /** What that does not bring back, where it is asked with these params: words that go on after it, or none. */
  butNot?: (params: P) => string
  /** Where in the app only the user does it. */
  where?: string
  /** What it reads has words of tasks, files or pages in it, which the turn of the bot carries from then on. */
  brings?: true
  /**
   * A tool does the work itself (`InTheirPlace.do`), because the request says that the user did it: what the bot writes to
   * a task, and that it stopped one, is never written down as theirs.
   */
  own?: true
  /** Also while the user stopped the bot or paused everything, because it is what ends that. */
  whileStopped?: true
  /** Words that ask for it for sure, so that no check has to be asked. `against`: those that ask for the opposite. */
  says?: RegExp
  against?: RegExp
  /** It only stops something, so that "wait" asks for it. */
  stops?: true
  /** Whether it is done to everything in the app, which their words have to say then. `all`: what that is. */
  toAll?: (params: P) => boolean
  all?: string
  /**
   * Whether it is done to a task, or `null` when it cannot be now, like letting one go on that is not paused: "all that I
   * started today" names none, so who reads the words has to see which ones it takes and which ones it leaves alone.
   */
  takes?: (params: P, chat: Chat, isPausing: boolean) => boolean | null
  /** What of the request it is done to, where something else in it names what is left out. */
  to?: (params: P) => unknown
  /** Whether `says` is enough for it. Not when it has something besides that the user has to have said too. */
  plain?: (params: P) => boolean
  /** What only an app says in it, like for its Undo: no words of theirs ask for that, so the bot leaves it out. */
  ofApp?: readonly (keyof P & string)[]
}

const looks = (does: string): Row => ({ place: 'looks', does })
/** It reads what agents wrote, or files and pages. */
const reads = (does: string): Row => ({ place: 'looks', does, brings: true })
const itself = (does: string, back?: string): Row => ({ place: 'itself', does, ...(back ? { back } : {}) })
const kept = (does: string): Row => ({ place: 'kept', does, back: 'Undo, for 7 days' })
const asked = (does: string, back?: string): Row => ({ place: 'asked', does, ...(back ? { back } : {}) })
const askedNow = (does: string, back?: string): Row => ({ place: 'askedNow', does, ...(back ? { back } : {}) })
const person = (does: string, where: string): Row => ({ place: 'person', does, where })
const inside = (does: string): Row => ({ place: 'inside', does })

const ARCHIVE = wordsOf('archive|put (?:it |them |all )?away|clean (?:it |them |all )?up', 'သိမ်း(?:လိုက်|ပေး|ပါ)|archive')
const RESTORE = wordsOf('restore|unarchive|bring (?:it |them )?back', 'ပြန်(?:ယူ|ထုတ်)')

/** Tasks with an API key that has no budget for a month cost any money when they go on, so only they say yes to those. */
const WITH_KEYS = {
  place: ({ keys }: { keys?: boolean | undefined }): Place => (keys ? 'person' : 'askedNow'),
  where: 'the button Resume of the app',
}

/** Which API keys the tasks of the bot may spend, and when. No words of theirs let it change that itself: they tick them. */
const SPENDS = ({ vecdoBot }: Params<'settings.set'>): boolean =>
  vecdoBot?.keys !== undefined || vecdoBot?.keysAtLimit !== undefined

/** Whether files go for good with a task that is archived. */
const LOSES = ({ losing = [] }: Pick<Params<'workspace.archive'>, 'losing'>): boolean =>
  losing === null || losing.length > 0

/** Where the app connects GitHub, once the first launch is over. */
const CLONES = '“Clone a repository” in the folder menu of a new conversation'

/**
 * What "merge", "deploy" and "publish" in `fullAccess` say. Their names sound like something that is allowed, and they say
 * the opposite, which both Vecdo Bot and the independent check read the wrong way round on 2027-01-02.
 */
export const STAYS_SAYS =
  '"merge", "deploy" and "publish" in it say where that stays the owner’s own: "all" keeps it from agents in every project, "web" in web frontends, and "nowhere" lets agents do it by themselves'

/** Every request of a client. */
export const REQUESTS: { [M in Method]: Row<Params<M>> } = {
  hello: inside('Connect'),
  'device.prove': inside('Prove a device'),
  'device.list': looks('List the devices of the owner'),
  'device.accept': person('Accept a device', 'Settings › Devices'),
  'device.add': person('Add a device', 'Settings › Devices'),
  'device.remove': person('Remove a device', 'Settings › Devices'),
  'device.startOver': person('Start over as the first app', 'Settings › Devices'),
  'device.terminal': person('Turn the key of the terminal on or off', 'Settings › Devices'),
  'grant.unproven': looks('List what was allowed before the devices had keys'),
  'grant.adopt': person('Take over what was allowed before', 'Settings › Devices'),
  'confirmation.list': looks('List what a terminal asks the app'),
  'confirmation.answer': person('Answer what a terminal asks', 'the app'),
  'engine.watch': inside('Hear about every change'),
  'engine.status': looks('Say how many turns run, and what is installed or updated now'),
  'engine.quit': person('Quit Vecdo', 'the menu of Vecdo'),
  'diagnostics.task': looks('Say which task the diagnostics would have'),
  'diagnostics.collect': reads('Collect diagnostics'),

  'settings.get': looks('Read the settings'),
  // How the app looks can be taken back and lets nobody do more. All else says what agents may do.
  'settings.set': {
    place: (params) => (SPENDS(params) ? 'person' : Object.keys(params).some(isGoverning) ? 'askedNow' : 'asked'),
    does: 'Change settings',
    has: `fullAccess: Full access for every project at once, also those added later, which {"all": true} alone gives. ${STAYS_SAYS}`,
    where: 'Settings › Vecdo Bot, for the API keys that its tasks may use',
    back: 'the values from before, which the log has',
  },
  'permission.begin': inside('Turn full permission on once after an update, and tell the user'),
  'permission.told': inside('Remember that the user closed the notice of it'),
  'service.get': looks('Say whether Vecdo starts with the computer'),
  'service.set': askedNow('Let Vecdo start with the computer, or not', 'the same switch'),

  'account.add': person('Add an account or an API key', 'Settings › Accounts'),
  // A key is typed by nobody but them, and what it may spend is money.
  'account.change': person('Change an API key, or its budget of the month', 'Settings › Accounts'),
  'account.list': looks('List the accounts and API keys, with what is left of each'),
  'account.rename': asked('Rename an account or an API key', 'the name from before'),
  'account.remove': askedNow('Remove an account or an API key'),
  'account.check': itself('Ask what is left of an account or an API key'),
  // Words from before would let one be used again that they paused since.
  'account.pause': {
    place: ({ pause }) => (pause === null ? 'askedNow' : 'asked'),
    does: 'Pause an account or an API key, or let it be used again',
    back: 'the same switch',
  },
  'account.login': person('Sign in to an account', 'Settings › Accounts'),
  'account.stopLogin': asked('Stop a sign-in that waits', 'sign in again, which only they do'),
  'account.signInState': looks('See whether a sign-in waits for the browser or for a code'),
  'account.signInByCode': person('Go on with a sign-in by a code', 'Settings › Accounts'),
  'account.signInCode': person('Paste the code of a sign-in', 'Settings › Accounts'),
  // Whoever sees that code can sign the agent in with an account of their own, so the bot never gets it.
  'account.deviceCode': person('See the code of a sign-in, which is entered on another device', 'Settings › Accounts'),
  'account.openDevicePage': person('Open the page on which that code is entered', 'Settings › Accounts'),
  'account.signInByBrowser': person('Go back from a code to a sign-in with the browser', 'Settings › Accounts'),
  'account.follow': person('Go on with the account that the terminal is signed in to now', 'Settings › Accounts'),
  'account.separate': person('Give an account a folder of its own, which signs in anew', 'Settings › Accounts'),

  'project.add': asked('Add a folder as a project', 'Remove from Vecdo, which leaves the folder'),
  'project.computer': itself('Make the project of This computer'),
  'project.clone': asked('Clone a repository as a project', 'Remove from Vecdo'),
  'project.list': looks('List the projects'),
  'github.repos': looks('List the repositories on GitHub'),
  'github.state': looks('Say whether GitHub is connected, and as whom'),
  // A sign-in, and whoever sees its code can sign Vecdo in with an account of their own.
  'github.connect': person('Connect GitHub', CLONES),
  'github.code': person('See the code with which GitHub is connected', CLONES),
  'github.openPage': person('Open the page of GitHub on which that code is entered', CLONES),
  'github.stop': asked('Stop connecting GitHub', 'connect it again, which only they do'),
  'project.rename': itself('Rename a project', 'the name from before'),
  'project.repositories': asked('Choose the repositories of a project', 'the list from before, which the log has'),
  'project.branches': looks('List the branches that a task can begin from'),
  'project.prefetch': itself('Fetch a branch ahead of a new task'),
  'branch.list': looks('List the branches'),
  'branch.fetch': itself('Fetch the branches'),
  'branch.sync': itself('Bring the branches up to date'),
  'branch.cleanup': {
    ...kept('Delete the merged branches'),
    back: 'make the branch again, since all of its commits are in the main branch',
  },
  'branch.preview': looks("Say what switching the branch of the owner's own folder would do"),
  'branch.switch': askedNow("Switch the branch of the owner's own folder", 'the branch from before'),
  'project.connectGit': asked('Connect a project with its repository'),
  'project.access': askedNow('Give a project Full access, or take it away', 'the same switch'),
  'project.frontends': looks('Say which projects have a web frontend, where some steps can stay the owner’s own'),
  // Off only takes something away.
  'project.fullPermission': {
    place: ({ on }) => (on === false ? 'asked' : 'askedNow'),
    does: 'Turn full permission of a project on or off',
    back: 'the same switch',
  },
  'project.hide': itself('Hide a project in the sidebar, or show it', 'the same switch'),
  'project.docs': asked(
    'Say whether agents bring the documents of a project up to date: ask once, always or never',
    'the same setting',
  ),
  'project.remove': askedNow('Remove a project from Vecdo, which leaves its folder', 'Add the folder again'),

  'workspace.create': itself('Make a task', 'Archive it'),
  'workspace.addRepository': itself('Add a repository to a task'),
  // Another project may let its agent do more, and other people may answer it there (moves.ts), so only they say so.
  'workspace.move': askedNow('Move a task to another project', 'Move it back'),
  'workspace.archive': {
    ...itself('Archive a task', 'Restore it'),
    // With files that only its folder has: Restore brings the task back, and never those.
    place: (params) => (LOSES(params) ? 'askedNow' : 'itself'),
    butNot: (params) => (LOSES(params) ? ', but not the files in losing' : ''),
    ...{ says: ARCHIVE, against: RESTORE, plain: (params) => !LOSES(params) },
  },
  // Agents choose what files are called.
  'workspace.losses': reads(
    'List the files that go for good when tasks are archived, which archiving takes in losing once the owner lets them go',
  ),
  'workspace.restore': { ...itself('Restore an archived task', 'Archive it'), says: RESTORE, against: ARCHIVE },
  // What they see is theirs to choose: nobody looks at a task that goes on out of sight.
  'workspace.hide': {
    ...asked('Hide tasks from the lists, or show them there again', 'the same switch'),
    // With it a request that says "show" could hide a task, also what that needs from the user.
    ofApp: ['was'],
  },
  // "Remove the dark toggle" may mean the toggle and not the task that is called so, so the check always looks at it.
  'workspace.delete': askedNow('Delete a task for good'),
  // Many at once by the same rules as each of them. That one is not done the owner was told, or asked for it all the same.
  'workspace.archiveMany': {
    ...itself('Archive many tasks at once', 'Restore them'),
    place: ({ tasks }) => (tasks.some(LOSES) ? 'askedNow' : tasks.some(({ open }) => open) ? 'asked' : 'itself'),
    butNot: ({ tasks }) => (tasks.some(LOSES) ? ', but not the files in losing' : ''),
    ...{ says: ARCHIVE, against: RESTORE, plain: ({ tasks }) => !tasks.some((task) => LOSES(task) || task.open) },
  },
  'workspace.restoreMany': {
    ...itself('Restore many archived tasks at once', 'Archive them'),
    ...{ says: RESTORE, against: ARCHIVE },
  },
  'workspace.look': reads(
    'Say what goes for good when tasks are deleted, with the mark of each that deleting many takes',
  ),
  'workspace.deleteMany': askedNow('Delete many tasks for good'),
  'workspace.list': looks('List the tasks'),
  'storage.get': looks('Say what takes room'),
  'storage.finished': looks('List the finished tasks that could be archived'),
  'storage.sizes': looks('Say how big tasks are'),
  'storage.clean': {
    // The copies that Vecdo kept of its own database are a way back too.
    place: ({ what }) => (what === 'copies' ? 'person' : 'askedNow'),
    does: 'Free room',
    where: 'Settings › Storage',
  },
  'usage.get': looks('Say what was used'),
  'limits.history': looks('Say how the limits of an account were'),
  'workspace.changes': reads('List what a task changed'),
  'workspace.leftToApply': reads("List what a task changed that is not in the owner's own folder yet"),
  'workspace.update': itself('Bring the newest of main into a task'),
  'workspace.diff': reads('Read what a task changed in a file'),
  'workspace.files': reads('List the files of a task'),
  'workspace.locate': looks('Find files of a task'),
  'artifact.read': reads('Read a page that an agent made'),
  'files.find': looks('Find files by name'),
  'workspace.read': reads('Read a file of a task'),
  'workspace.network': reads('List what a task reached on the internet'),
  'workspace.apply': askedNow("Put the changes of a task into the owner's own folder", 'Take them out again'),
  'workspace.unapply': askedNow("Take the changes of a task out of the owner's own folder", 'Put them in again'),

  'terminal.open': person('Open a terminal of the owner', 'the panel of the task'),
  'browser.host': inside('Show the browser of the tasks'),
  'browser.result': inside('Answer for the browser of the tasks'),
  'terminal.write': person('Type in a terminal of the owner', 'the panel of the task'),
  'terminal.resize': inside('Resize a terminal'),
  'terminal.close': person('Close a terminal of the owner', 'the panel of the task'),
  'terminal.running': person('Say what runs in a terminal of the owner', 'the panel of the task'),
  'voice.key': person('Give the key of Google for the voice', 'Settings › Voice and spelling'),
  'voice.start': person('Speak', 'the microphone button'),
  'voice.sound': inside('Send sound'),
  'voice.done': inside('End what was said'),
  'voice.stop': inside('Close the microphone'),
  'voice.here': inside('Say what the window shows'),
  'voice.mute': inside('Mute the microphone'),
  'voice.answer': person('Answer what Talk shows', 'the app'),
  'voice.today': looks('Say how long the microphone was open today'),

  'chat.create': itself('Make another chat in a task'),
  'chat.list': reads('List the chats'),
  'chat.rename': itself('Rename a task', 'Undo in this chat'),
  'chat.renameMany': itself('Rename many tasks at once', 'Undo in this chat'),
  'chat.read': asked('Mark a chat as read', 'Mark it as unread'),
  'chat.unread': asked('Mark a chat as unread', 'Mark it as read'),
  'chat.search': reads('Search in all chats'),
  'chat.part': inside('Read a part of a chat'),
  'chat.pages': inside('Read which pages a chat showed'),
  'chat.watch': inside('Follow a chat'),
  'chat.unwatch': inside('Stop following a chat'),
  'turn.start': { ...itself('Write to a task', 'Stop it'), own: true },
  'folder.describe': reads('Say what is in a folder'),
  'folder.look': reads('Say whether a folder may be a project, and which folders are in it'),
  'attachment.read': reads('Read a file that was added to a message'),
  'turn.stop': { ...itself('Stop a task', 'Write to it again'), says: PAUSE, against: RESUME, stops: true, own: true },
  // Only their message of this turn, because an older one would end again what they went on with since.
  'chat.enough': {
    ...askedNow('End the work in a task, as it is good enough for them', 'Undo in that chat'),
    own: true,
  },
  // One for all that they name. What ends by it the bot tells them first (bot-app.ts). On a phone it is no more than "wait".
  'chat.done': {
    ...askedNow(
      'Mark tasks as done, many at once: no agent goes on there, and what is open or asked in them is left as it is',
      'chat.notDone, with the time that it was done',
    ),
    takes: ({ chatIds }, { id, lastTurn }) => (lastTurn ? chatIds.includes(id) : null),
  },
  'chat.notDone': askedNow(
    'Take back that tasks are marked as done: what was open or asked in them stands there again, and nothing starts',
    'chat.done',
  ),
  // An offer is newer than what they wrote before it.
  'chat.docs': askedNow('Answer whether a task brings documents of its project up to date'),
  'pause.get': looks('Say what is paused'),
  'pause.look': looks('Say how a pause would come'),
  'pause.start': {
    ...itself('Pause tasks', 'Resume them'),
    ...{ says: PAUSE, against: RESUME, stops: true, own: true },
    toAll: ({ chatIds }) => chatIds === null,
    all: 'all that work, in every project, and nothing else begins by itself until everything goes on again',
    takes: ({ chatIds, except = [] }, { id, status, lined }, isPausing) =>
      (status === 'running' || status === 'waiting' || lined) && !isPausing
        ? (chatIds?.includes(id) ?? true) && !except.includes(id)
        : null,
    to: ({ chatIds }) => chatIds,
    plain: ({ except = [] }) => except.length === 0,
  },
  // What the user stopped or paused goes on only because they say so.
  'pause.resume': {
    ...askedNow('Let paused tasks go on', 'Pause them'),
    ...WITH_KEYS,
    ...{ says: RESUME, against: PAUSE, whileStopped: true, own: true },
    toAll: ({ chatIds }) => chatIds === null,
    all: 'all of them, in every project, whoever paused them and whenever that was',
    takes: ({ chatIds }, { id, status }, isPausing) =>
      status === 'paused' || isPausing ? (chatIds?.includes(id) ?? true) : null,
  },
  'computer.now': looks('Say how this computer is'),
  'computer.look': looks('Look at what uses this computer'),
  'leftRunning.stop': {
    place: ({ data }) => (data ? 'askedNow' : 'asked'),
    does: 'Stop what a task left running, like a server',
    has: 'by the ids that look_at_computer says',
    back: 'Write in its task, and its agent starts it again',
    butNot: ({ data }) => (data ? ', but not its data, which may be gone once it stops' : ''),
  },

  'bot.get': looks('Read the board'),
  'bot.switch': askedNow('Turn Vecdo Bot off'),
  'bot.stop': { ...itself('Stop Vecdo Bot and all that it leads', 'Resume it'), stops: true, own: true },
  'bot.resume': {
    ...askedNow('Let Vecdo Bot go on after a stop', 'Stop it'),
    ...WITH_KEYS,
    ...{ says: RESUME, against: PAUSE, whileStopped: true },
  },
  'bot.hand': askedNow('Hand a task over to Vecdo Bot, or take it back', 'the same again, the other way'),
  'bot.handProject': askedNow('Hand a project over to Vecdo Bot, or take it back', 'the same again, the other way'),
  'bot.handEverything': askedNow('Hand everything over to Vecdo Bot, or take it back', 'Take everything back'),
  'bot.manage': itself('Say who manages the tasks of a main chat', 'the other one'),
  'bot.lend': askedNow('Lend Vecdo Bot an account below what is kept of it', 'Take it back'),
  'bot.handOver': askedNow('Hand a kind of step over to Vecdo Bot', 'Take it back'),
  // Vecdo Bot may do less from then on.
  'bot.takeBack': asked('Take back what Vecdo Bot learned to do by itself'),
  // What a task asked them is lost for them once it is dropped.
  'bot.dropLeft': askedNow('Drop what a task left for the owner to decide'),
  'asks.wait': asked('Let what a task asks wait until the owner answers it'),
  'asks.goOn': asked('Let a task go on now with what it recommends of what it asks'),
  'bot.switchBack': askedNow('Give tasks back the account, model and effort from before a switch'),
  // What a card says is between Vecdo and the owner: the bot only hears what became of it.
  'bot.cards': inside('Read the cards that wait for the owner'),
  // What is only asked with a card is never the bot's own yes. With full permission it asks for what the card would do.
  'bot.pressCard': person('Press a card', 'the chat of Vecdo Bot'),
  'bot.leaveCard': inside('Put a card away'),
  'bot.log': looks('Read what Vecdo Bot did'),
  'bot.away': looks('Read what happened while the owner was away'),
  'bot.awaySeen': asked('Put away what happened while the owner was away'),
  'user.here': inside('Say that the owner does something in the app'),
  'bot.notes': looks('Read the notes of Vecdo Bot'),
  'bot.note': itself('Write a note of Vecdo Bot'),
  'bot.memory': looks('Read what Vecdo Bot remembers, entry by entry'),
  'bot.changeNote': itself('Change an entry in the notes of Vecdo Bot'),
  'bot.undoNote': itself('Take back what became of entries in the notes of Vecdo Bot'),
  // It reads them as orders. One that it wrote itself could be of a page that it read.
  'bot.order': person(
    'Write, change or delete an order for Vecdo Bot alone',
    'Memory, which is beside the chat of Vecdo Bot and in Settings › Vecdo Bot',
  ),

  // For one task or for many at once. Only now: words from before would do it again after they took it back.
  'turn.switch': {
    ...askedNow(
      'Move tasks to another account, API key, model or effort',
      'Undo in the chat, which gives each what it had',
    ),
    own: true,
  },
  'chat.switchMany': {
    ...askedNow('Move many tasks to another account, API key, model or effort', 'The same request the other way round'),
    own: true,
  },
  'turn.undo': kept('Undo what a turn changed'),
  'context.read': reads('Read the rules and notes of a project'),
  'context.write': askedNow('Write the rules or notes that agents follow', 'the text from before, which the log has'),
  'context.memoryDays': looks('List the days of the memory of a project'),
  'context.readMemoryDay': reads('Read a day of the memory of a project'),
  'agent.list': looks('List the CLIs of the agents'),
  'agent.install': askedNow('Install or update a CLI'),
  'agent.cancelUpdate': asked('Cancel the installation or the update of a CLI'),
  'git.find': looks('Say which git there is'),
  'import.scan': looks('Look for chats of the CLIs'),
  'import.chats': reads('List the chats of the CLIs in a project'),
  'import.open': asked('Go on with a chat of a CLI as a task'),
  'checks.get': looks('Read the checks of a project'),
  // What proves the work of the bot is not for the bot to choose.
  'checks.set': askedNow('Change the checks of a project', 'the checks from before, which the log has'),
  'ci.get': looks('Read the CI of a project on this computer'),
  'ci.set': askedNow('Change the CI of a project on this computer', 'the commands from before, which the log has'),

  'skill.list': looks('List the skills'),
  // It fetches any address and reads any folder, so an address could carry something out, and a text bring something in.
  'skill.look': { ...asked('Look at skills before they are added'), brings: true },
  'skill.add': askedNow('Add skills', 'Remove them'),
  'skill.write': askedNow('Write a skill', 'Remove it'),
  'skill.read': reads('Read a skill'),
  'skill.remove': askedNow('Remove a skill'),
  'skill.update': askedNow('Update a skill'),
  'mcp.list': looks('List the MCP servers'),
  'mcp.add': askedNow('Add an MCP server', 'Remove it'),
  'mcp.found': looks('List the MCP servers of the CLIs'),
  'mcp.importFound': askedNow('Bring in the MCP servers of the CLIs', 'Remove them'),
  'mcp.import': askedNow('Bring in MCP servers', 'Remove them'),
  'mcp.login': person('Sign in to an MCP server', 'Settings › MCP and skills'),
  'mcp.stopLogin': itself('End a sign-in to an MCP server that waits'),
  'mcp.check': itself('Look whether an MCP server works'),
  'mcp.remove': askedNow('Remove an MCP server'),
  'mcp.trust': askedNow('Trust an MCP server, or not', 'the same switch'),
  'mcp.folders': askedNow('Say which folders an MCP server gets', 'the folders from before, which the log has'),

  'decision.list': reads('List the questions and permissions'),
  'passed.list': reads('Read what went on without a question'),
  'decider.list': reads('Read what the Decider decided'),
  'decider.lessons': looks('Read what the Decider learned'),
  'decider.forget': askedNow('Let the Decider forget something'),
  'decider.topics': looks('Say how well the Decider does'),
  'decider.pause': askedNow('Pause the Decider for a kind of question', 'the same switch'),
  'decider.rate': askedNow('Say whether the Decider was right', 'the other answer'),
  // Of the tasks that it leads it answers with `answer_task`, by authority.ts.
  'decision.answer': { ...askedNow('Answer a question of a task'), own: true },
  'allowed.list': looks('List what is always allowed'),
  'allowed.remove': asked('Take back something that is always allowed'),

  'automation.list': looks('List the automations'),
  'automation.save': askedNow('Make or change an automation', 'the automation from before, which the log has'),
  // Off only stops something.
  'automation.switch': {
    place: ({ on }) => (on ? 'askedNow' : 'asked'),
    does: 'Turn an automation on or off',
    back: 'the same switch',
  },
  'automation.remove': askedNow('Remove an automation'),
  'automation.run': askedNow('Run an automation now', 'Stop its task'),
  'automation.runs': looks('List the runs of an automation'),
  'automation.notes': reads('Read the notes of an automation'),
  'automation.writeNotes': askedNow('Write the notes of an automation', 'the notes from before, which the log has'),
  'idea.list': looks('List the ideas'),
  // One that is there already is the user's, and what they wrote (`#thing` in in-their-place.ts).
  'idea.save': itself('Keep an idea', 'Remove it, or write what it said before, which the log has'),
  'idea.append': itself('Add to the end of an idea', 'take it out again, or write what the idea said before'),
  'idea.undoAppend': itself('Take out again what was added to an idea', 'add it again, which the log has'),
  'idea.use': itself('Mark an idea as used, or not', 'the same again, the other way'),
  'idea.remove': asked('Remove an idea'),
  'preference.list': looks('List how the owner likes to work'),
  'preference.save': askedNow('Write how the owner likes to work', 'Remove it'),
  'preference.remove': askedNow('Forget how the owner likes to work in one thing'),
  'followup.list': reads('List the follow-ups'),
  // Its words start a task, also one that they paused, so the bot only cancels one by itself. It writes to a task with
  // message_task, which looks whether that may go on.
  'followup.change': {
    place: ({ cancelled }) => (cancelled ? 'itself' : 'asked'),
    does: 'Change or cancel a follow-up',
  },
  'followup.start': askedNow('Start a follow-up now', 'Stop its task'),

  'backup.list': looks('List what Vecdo kept'),
  'backup.inTheWay': looks('Say what an Undo would write over'),
  'backup.undo': askedNow('Put back what Vecdo kept', 'Undo it: what it writes over is kept first'),
  // The last way back of all.
  'backup.remove': person('Remove what Vecdo kept', 'Settings › Storage'),
  'local.list': looks('List the databases and servers of a project on this computer'),
  'local.remove': kept('Remove a database or a server of a project on this computer'),

  'secret.list': looks('List the names of the secrets of a task'),
  'secret.add': person('Give a task a secret', 'the chat of the task'),
  'secret.reveal': person('Show a secret', 'the chat of the task'),
  'secret.remove': person('Remove a secret', 'the chat of the task'),
}

/**
 * What only the app itself does and no request reaches, or no request says by itself, so that a tool gives the work
 * (`InTheirPlace.do`). A name is added here with the tool that brings it.
 */
export const APP = {
  'app.open': looks('Open a place in the app'),
  'app.update': askedNow('Update Vecdo and start it again'),
  'app.settings': asked('Change how the app looks and notifies, like its theme', 'Undo in the chat'),
  // `new_task` with a key that it names: which one is spent only they say, now.
  'task.withKey': askedNow('Start a new task with an API key, which costs money', 'Stop the task'),
} satisfies Record<string, Row>

export type AppThing = keyof typeof APP
export type Does = Method | AppThing
