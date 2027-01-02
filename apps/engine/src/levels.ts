import { canonical, isGoverning, type Level, type Method, type Params } from '@vecdo/protocol'

// What a connection has to have proved for each request (`devices.ts`), as the owner decided on 2026-12-19. Every
// request is here, so that a new one cannot be forgotten: a request that is missing does not compile.

/**
 * `read`: reads, which the key in `engine.json` alone may. `work`: starts and continues tasks and answers, which a
 * terminal may too. `authority`: says what agents, the Decider or Vecdo may do, or deletes: from an app, or from a
 * terminal after a yes in an app. `app`: only an app itself, like a shell of the user or its own devices.
 */
export type Need = 'read' | 'work' | 'authority' | 'app'

/** A setting that only takes something away from agents, so that nobody has to have signed it. */
const onlyTakes = (key: string, value: unknown): boolean =>
  (key === 'fullPermission' && value === false) || (key === 'fullAccess' && canonical(value) === '{"all":false}')

const NEED: { [M in Method]: Need | ((params: Params<M>) => Need) } = {
  hello: 'read',
  'device.prove': 'read',
  'device.list': 'read',
  'device.accept': 'app',
  'device.add': 'app',
  'device.remove': 'app',
  // Its own rule: only an app that came with the key of the terminal, which is checked there.
  'device.startOver': 'work',
  'device.terminal': 'app',
  'grant.unproven': 'read',
  'grant.adopt': 'app',
  'confirmation.list': 'work',
  'confirmation.answer': 'app',
  'engine.watch': 'read',
  'engine.status': 'read',
  'engine.quit': 'work',
  'diagnostics.task': 'read',
  'diagnostics.collect': 'read',
  'settings.get': 'read',
  'service.get': 'read',
  'service.set': 'authority',
  // How the app looks, like the order of the model menu, says nothing about what agents may do. Turning full permission
  // off, or Full access for every project, grants nothing either, so that a terminal can always do it, also while no app
  // is open.
  'settings.set': (params) =>
    Object.entries(params).some(([key, value]) => isGoverning(key) && !onlyTakes(key, value)) ? 'authority' : 'work',
  // Only the window that tells the user of it in the same moment, or a terminal where there is no app: it asks nobody.
  'permission.begin': 'app',
  'permission.told': 'app',
  'account.add': 'authority',
  'account.change': 'authority',
  'account.list': 'read',
  'account.rename': 'work',
  'account.remove': 'authority',
  'account.check': 'work',
  'account.pause': 'authority',
  'account.login': 'authority',
  // Only ends what waits for the browser, and grants nothing.
  'account.stopLogin': 'work',
  'account.signInState': 'read',
  // Only the app in which the user signs in, and never through a list of what waits for a yes, where a code would stand.
  'account.signInByCode': 'app',
  'account.signInCode': 'app',
  // Whoever has the code can sign this agent in with an account of their own.
  'account.deviceCode': 'app',
  'account.openDevicePage': 'app',
  'account.signInByBrowser': 'app',
  'account.follow': 'authority',
  'account.separate': 'authority',
  'project.add': 'work',
  'project.computer': 'work',
  'project.clone': 'work',
  'project.list': 'read',
  'github.repos': 'work',
  'github.state': 'read',
  // A sign-in, whose code lets whoever has it sign Vecdo in with an account of their own.
  'github.connect': 'app',
  'github.code': 'app',
  'github.openPage': 'app',
  'github.stop': 'work',
  'project.rename': 'work',
  'project.repositories': 'work',
  'project.branches': 'read',
  'project.prefetch': 'work',
  'branch.list': 'read',
  'branch.fetch': 'work',
  'branch.sync': 'work',
  'branch.cleanup': 'authority',
  'branch.preview': 'work',
  'branch.switch': 'work',
  'project.connectGit': 'work',
  'project.access': 'authority',
  'project.frontends': 'read',
  // Off grants nothing. As in the settings may be on.
  'project.fullPermission': ({ on }) => (on === false ? 'work' : 'authority'),
  'project.hide': 'work',
  // What becomes of text on the branch of a task, which it may change anyway.
  'project.docs': 'work',
  'project.remove': 'authority',
  'workspace.create': 'work',
  'workspace.addRepository': 'work',
  'workspace.move': 'work',
  // What only its folders have goes for good, as when it is deleted.
  'workspace.archive': ({ losing = [] }) => (losing === null || losing.length > 0 ? 'authority' : 'work'),
  'workspace.losses': 'read',
  'workspace.restore': 'work',
  'workspace.hide': 'work',
  'workspace.delete': 'authority',
  // As for one.
  'workspace.archiveMany': ({ tasks }) =>
    tasks.some(({ losing = [] }) => losing?.length !== 0) ? 'authority' : 'work',
  'workspace.restoreMany': 'work',
  'workspace.look': 'read',
  'workspace.deleteMany': 'authority',
  'workspace.list': 'read',
  'storage.get': 'read',
  'storage.finished': 'read',
  'storage.sizes': 'read',
  'storage.clean': 'authority',
  'usage.get': 'read',
  'limits.history': 'read',
  'workspace.changes': 'read',
  'workspace.leftToApply': 'read',
  'workspace.update': 'work',
  'workspace.diff': 'read',
  'workspace.files': 'read',
  'workspace.locate': 'read',
  'artifact.read': 'read',
  'files.find': 'read',
  'workspace.read': 'read',
  'workspace.network': 'read',
  // A shell as the user, and the browser with the sign-ins of the user: never for less than an app.
  'terminal.open': 'app',
  'browser.host': 'app',
  'browser.result': 'app',
  'terminal.write': 'app',
  'terminal.resize': 'app',
  'terminal.close': 'app',
  'terminal.running': 'app',
  // The microphone of the user and their key of Google, for which they pay. Never one that a terminal asks an app to
  // confirm: that keeps the request as it came, and this one has the key.
  'voice.key': 'app',
  'voice.start': 'app',
  'voice.sound': 'app',
  'voice.done': 'app',
  'voice.stop': 'app',
  'voice.here': 'app',
  'voice.mute': 'app',
  'voice.answer': 'app',
  'voice.today': 'read',
  'workspace.apply': 'work',
  'workspace.unapply': 'work',
  'chat.create': 'work',
  'chat.list': 'read',
  'chat.rename': 'work',
  'chat.renameMany': 'work',
  'chat.read': 'work',
  'chat.unread': 'work',
  'chat.search': 'read',
  'chat.part': 'read',
  'chat.pages': 'read',
  'chat.watch': 'read',
  'chat.unwatch': 'read',
  'turn.start': 'work',
  'folder.describe': 'read',
  'folder.look': 'read',
  'attachment.read': 'read',
  'turn.stop': 'work',
  // It ends what goes on in a chat, or takes that back, and grants nothing.
  'chat.enough': 'work',
  // The same for one or many, and it allows nothing that waits there.
  'chat.done': 'work',
  'chat.notDone': 'work',
  'chat.docs': 'work',
  'pause.get': 'read',
  'pause.look': 'read',
  // Like stopping and starting a turn: by hand, from an app or a terminal.
  'pause.start': 'work',
  'pause.resume': 'work',
  // Only reads, and says of a program its name and never the words it was started with.
  'computer.now': 'read',
  'computer.look': 'read',
  // Like stopping a turn: only what a task started ends by it.
  'leftRunning.stop': 'work',
  // Vecdo Bot decides in the user's place, like the Decider: turning it on, and what it leads, is said from an app, or
  // from a terminal after a yes in an app. Off and taking back too, because a task that it led in a project with Full
  // access then runs without the minimum guard. Its brakes and its logins are in `settings.set`.
  'bot.get': 'read',
  'bot.switch': 'authority',
  // The one button that always works, also from a terminal while no app is open: it only pauses, and grants nothing.
  'bot.stop': 'work',
  // Lets it decide again after the user stopped it.
  'bot.resume': 'authority',
  'bot.hand': 'authority',
  'bot.handProject': 'authority',
  'bot.handEverything': 'authority',
  // Whether the bot may give orders to the tasks of a main chat that it leads.
  'bot.manage': 'authority',
  'bot.lend': 'authority',
  // What it does by itself from now on. Taking it back only brings the question back.
  'bot.handOver': 'authority',
  'bot.takeBack': 'work',
  'bot.cards': 'read',
  // The signature covers the words that the user saw, so only the app that shows the card presses it.
  'bot.pressCard': 'app',
  'bot.leaveCard': 'work',
  'bot.log': 'read',
  'bot.away': 'read',
  'bot.awaySeen': 'work',
  // It says only that they are there, by which nothing is allowed.
  'user.here': 'work',
  // Only their no to a question of a task: it takes one off a list, and allows nothing.
  'bot.dropLeft': 'work',
  // The first only holds back what would go on without them, and the second only ends the wait for it: neither allows
  // anything.
  'asks.wait': 'work',
  'asks.goOn': 'work',
  'bot.notes': 'read',
  'bot.memory': 'read',
  // Its notes are what it goes by the next time, like those of an automation, and the orders of the user for it even more.
  'bot.note': 'authority',
  'bot.changeNote': 'authority',
  'bot.order': 'authority',
  'bot.undoNote': 'authority',
  'turn.switch': 'work',
  'chat.switchMany': 'work',
  'bot.switchBack': 'work',
  'turn.undo': 'work',
  'context.read': 'read',
  'context.write': 'work',
  'context.memoryDays': 'read',
  'context.readMemoryDay': 'read',
  'agent.list': 'read',
  'agent.install': 'authority',
  // Takes back an update that waits, which changes nothing of what runs.
  'agent.cancelUpdate': 'work',
  'git.find': 'read',
  'import.scan': 'read',
  'import.chats': 'read',
  'import.open': 'work',
  'checks.get': 'read',
  'checks.set': 'authority',
  'ci.get': 'read',
  'ci.set': 'authority',
  'skill.list': 'read',
  'skill.look': 'work',
  'skill.add': 'authority',
  'skill.write': 'authority',
  'skill.read': 'read',
  'skill.remove': 'authority',
  'skill.update': 'authority',
  'mcp.list': 'read',
  'mcp.add': 'authority',
  'mcp.found': 'read',
  'mcp.importFound': 'authority',
  'mcp.import': 'authority',
  'mcp.login': 'authority',
  'mcp.stopLogin': 'work',
  'mcp.check': 'work',
  'mcp.remove': 'authority',
  'mcp.trust': 'authority',
  'mcp.folders': 'authority',
  'decision.list': 'read',
  'passed.list': 'read',
  'decider.list': 'read',
  'decider.lessons': 'read',
  'decider.forget': 'authority',
  'decider.topics': 'read',
  'decider.pause': 'authority',
  'decider.rate': 'authority',
  'decision.answer': 'work',
  'allowed.list': 'read',
  'allowed.remove': 'authority',
  'automation.list': 'read',
  'automation.save': 'authority',
  'idea.list': 'read',
  'idea.save': 'work',
  'idea.append': 'work',
  'idea.undoAppend': 'work',
  'idea.use': 'work',
  'idea.remove': 'work',
  'preference.list': 'read',
  'preference.save': 'authority',
  'preference.remove': 'authority',
  'backup.list': 'read',
  'backup.inTheWay': 'read',
  // Only the user puts back or removes what Vecdo kept: an Undo writes over what is there now, and removing deletes.
  'backup.undo': 'authority',
  'backup.remove': 'authority',
  'local.list': 'read',
  // Removes a database, also one that Vecdo keeps first.
  'local.remove': 'authority',
  'followup.list': 'read',
  'followup.change': 'work',
  'followup.start': 'work',
  'automation.switch': 'authority',
  'automation.remove': 'authority',
  'automation.run': 'authority',
  'automation.runs': 'read',
  'automation.notes': 'read',
  'automation.writeNotes': 'authority',
  // The names and notes of the secrets, which the chats say too, never a value.
  'secret.list': 'read',
  // Gives a task something, like a message to it. It never writes over a secret that is there.
  'secret.add': 'work',
  // A value leaves the engine only for an app, or for a terminal after a yes in an app: the key of the terminal is one
  // that every program outside a guard can read, and showing a password is not only reading.
  'secret.reveal': 'authority',
  'secret.remove': 'authority',
}

/** What a connection has to have proved for this request. */
export function needOf<M extends Method>(method: M, params: Params<M>): Need {
  const need = NEED[method] as Need | ((params: Params<M>) => Need)
  return typeof need === 'function' ? need(params) : need
}

/**
 * Whether a connection of this level may ask this. `confirm`: a terminal that asks for what only an app grants, which
 * waits until the user says yes in an app.
 */
export function may(level: Level, need: Need): 'yes' | 'confirm' | 'no' {
  if (need === 'read' || level === 'app') return 'yes'
  if (level === 'read') return 'no'
  if (need === 'work') return 'yes'
  return need === 'authority' ? 'confirm' : 'no'
}

/** Why a request was refused, in words for whoever asked. */
export function refusal(level: Level, need: Need): string {
  if (level === 'read') {
    return 'This connection proved no device of yours, so it only reads. Use the Vecdo app, or vecdo in a terminal of this computer.'
  }
  return need === 'app'
    ? 'Only the Vecdo app does this, not a terminal.'
    : 'This needs your Vecdo app: it says what agents may do.'
}
