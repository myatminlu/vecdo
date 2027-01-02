import { z } from 'zod'

// What proves that an answer comes from the user, as the owner decided on 2026-12-19. The key in `engine.json` alone only
// reads. Every app of the user has a key of its own, made on that device and never sent: it signs what the engine asks
// (`challengeText`) to prove who connects, and every request that grants something (`requestText`), which the engine
// keeps with what it granted. `vecdo` in a terminal has a key among Vecdo's own files, which proves less.

/**
 * `app`: an app of the user on a computer. `terminal`: `vecdo` in a terminal of this computer. `phone`: a phone of the
 * user, which an app added: it has a door and a protocol of its own (`phone.ts`), never comes in as an app, and what it
 * signs grants nothing.
 */
export const DeviceKind = z.enum(['app', 'terminal', 'phone'])
export type DeviceKind = z.infer<typeof DeviceKind>
/** The devices that connect as a client of the engine (`device.prove`). */
export const ClientKind = DeviceKind.exclude(['phone'])
export type ClientKind = z.infer<typeof ClientKind>

/**
 * What a connection may do. `read`: only read, which is all that the key in `engine.json` gives. `terminal`: also start
 * and continue tasks and answer once; what grants more waits until the user confirms it in an app (`Confirmation`).
 * `app`: everything, as the user.
 */
export const Level = z.enum(['read', 'terminal', 'app'])
export type Level = z.infer<typeof Level>

/** A device that the engine knows. Never its key, only the public half of it. */
export const Device = z.object({
  id: z.uuid(),
  kind: DeviceKind,
  name: z.string(),
  /** The public half of its key, which says nothing secret. */
  publicKey: z.string(),
  /**
   * `accepted`: what it signs counts. `pending`: an app that came with the key of the terminal while another app was
   * known already: it may do what a terminal may, and nothing it grants counts until an accepted app says it is the
   * user's (`device.accept`).
   */
  state: z.enum(['accepted', 'pending']),
  /**
   * Whether the device says that its key is kept for its signed app alone, like in the keychain of macOS. A build that
   * is not signed says no, and the settings say so.
   */
  tied: z.boolean(),
  addedAt: z.int(),
  /** The device that added or accepted it. `null`: it came with the key of the terminal, or is the terminal. */
  addedBy: z.uuid().nullable(),
  /** When it last proved itself. */
  seenAt: z.int().nullable(),
})
export type Device = z.infer<typeof Device>

/** Something that was granted, by its name and its value, like `access <project>` and `full`. */
export const Subject = z.object({ what: z.string().min(1).max(4_000), value: z.string().max(20_000) })
export type Subject = z.infer<typeof Subject>

/** What was granted before the devices had keys, which the first app takes over once, in words for the user. */
export const Unproven = Subject.extend({
  kind: z.enum(['access', 'allowed', 'setting', 'answer']),
  label: z.string(),
})
export type Unproven = z.infer<typeof Unproven>

/**
 * A request from the terminal that grants something, which waits until the user says yes in an app. `title` says what it
 * would do after "From the terminal:", and `detail` the exact request, without secrets.
 */
export const Confirmation = z.object({
  id: z.uuid(),
  method: z.string(),
  params: z.unknown(),
  title: z.string(),
  detail: z.string().nullable(),
  /** Whether the answer has to be signed (`PROVEN`), with `requestText` of exactly this method and these params. */
  proven: z.boolean(),
  /**
   * The message of the user to Vecdo Bot that asked for it (`words`). The app that sent it says yes by itself, because
   * they said it there already. Without it a terminal asks.
   */
  asked: z.object({ messageId: z.uuid(), words: z.string() }).optional(),
  at: z.int(),
})
export type Confirmation = z.infer<typeof Confirmation>

/** The signature of a device on one request, made at `at`. */
export const Proof = z.object({ at: z.int(), signature: z.string().min(1).max(1_000) })
export type Proof = z.infer<typeof Proof>

/** The same text for the same value, whatever the order of its keys: what a signature is made over. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map((each) => canonical(each === undefined ? null : each)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, each]) => each !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([key, each]) => `${JSON.stringify(key)}:${canonical(each)}`).join(',')}}`
}

const HEAD = 'vecdo device 1'

/**
 * What an app or the terminal signs to prove that it is the one that connects: the engine made `challenge` for this
 * connection. A phone signs other words (`phoneText`).
 */
export const challengeText = (deviceId: string, challenge: string) => [HEAD, 'prove', deviceId, challenge].join('\n')

/** What the key of the terminal signs to bring in an app that the engine does not know yet. */
export const introductionText = (deviceId: string, publicKey: string) =>
  [HEAD, 'introduce', deviceId, publicKey].join('\n')

/** What a device signs with a request that grants something. */
export const requestText = (deviceId: string, at: number, method: string, params: unknown) =>
  [HEAD, 'request', deviceId, String(at), method, canonical(params)].join('\n')

/**
 * The requests that the engine keeps the signature of, with what they granted: a client with a device signs each of
 * them. A row that grants something without such a signature of an accepted device grants nothing.
 */
export const PROVEN = [
  'project.access',
  'project.fullPermission',
  'settings.set',
  'permission.begin',
  'decision.answer',
  'grant.adopt',
  'device.accept',
  'device.add',
  'bot.switch',
  'bot.hand',
  'bot.handProject',
  'bot.handEverything',
  'bot.lend',
  'bot.handOver',
  'bot.pressCard',
] as const
export type Proven = (typeof PROVEN)[number]
export const isProven = (method: string): method is Proven => (PROVEN as readonly string[]).includes(method)

/**
 * What an app signs of a message that the user writes, beside the message itself (`turn.start`), so that the engine knows
 * later that they wrote it in an app of theirs: their words are what lets Vecdo Bot and the tasks do what they asked for.
 */
export const WORDS = 'turn.words'
/** A longer message is mostly what somebody passes on, and asks for nothing that needs this. */
export const MOST_WORDS = 4_000
export const wordsSubject = (messageId: string, text: string): Subject => ({ what: `words ${messageId}`, value: text })

/**
 * The settings that say what agents, the Decider and Vecdo may do by themselves. Changing one needs an app, and a value
 * other than the one Vecdo starts with counts only with the signature of an accepted device. The others, like the order
 * of the model menu, are only how the app looks.
 */
export const GOVERNING = [
  'fullPermission',
  // Full access for every project, and what stays the user's own then.
  'fullAccess',
  'autoSwitch',
  'review',
  'goOnAtReset',
  'goOnAfterRestart',
  'learnPreferences',
  'wakeLeads',
  'cleanUpFinished',
  'skillsOff',
  'reviewer',
  'cliPaths',
  'cliAutoUpdate',
  // What Claude Code tells its maker of how the user works.
  'claudeTelemetry',
  'askBefore',
  'answerAfter',
  'startsOn',
  'defaults',
  'splitDefaults',
  'decider',
  'vecdoBot',
  // How long Talk shows what it will do before it does it, and what Google gets.
  'voice',
  // Whether Vecdo opens and closes an app of the user by itself.
  'docker',
  // And whether it ends what tasks left running.
  'leftRunning',
] as const
export const isGoverning = (key: string): boolean => (GOVERNING as readonly string[]).includes(key)

/** The settings of which each switch is granted by itself, since one request can change only some of them. */
const IN_PARTS = new Set(['askBefore', 'decider', 'fullAccess', 'vecdoBot', 'voice', 'docker', 'leftRunning'])

/** What a value of a governing setting grants: one subject, or one for each of its switches. */
export function settingSubjects(key: string, value: unknown): Subject[] {
  if (!IN_PARTS.has(key) || value === null || typeof value !== 'object' || Array.isArray(value)) {
    return [{ what: `setting ${key}`, value: canonical(value) }]
  }
  return Object.entries(value as Record<string, unknown>)
    .filter(([, each]) => each !== undefined)
    .map(([part, each]) => ({ what: `setting ${key}.${part}`, value: canonical(each) }))
}

/**
 * Whether Vecdo Bot is on, which is a part of the setting `vecdoBot` that only `bot.switch` changes: on and off, so
 * that the newest of the two is what a device of the user said.
 */
export const botSubject = (on: boolean): Subject => ({ what: 'setting vecdoBot.on', value: canonical(on) })

/** Whether Vecdo Bot answers the questions of its tasks, which `bot.switch` and `settings.set` both change. */
export const botAnswersSubject = (answers: boolean): Subject => ({
  what: 'setting vecdoBot.answers',
  value: canonical(answers),
})

/** A project with Full access. */
export const accessSubject = (projectId: string): Subject => ({ what: `access ${projectId}`, value: 'full' })

/**
 * Full permission of one project: on, off, or as in the settings (`null`), so that the newest of them is what a device
 * of the user said. Only `true` grants something by itself.
 */
export const fullPermissionSubject = (projectId: string, on: boolean | null): Subject => ({
  what: `full permission ${projectId}`,
  value: canonical(on),
})

/** A command or a tool that is always allowed in a project. */
export const allowedSubject = (
  projectId: string,
  rule: { category: string; title: string; detail: string | null },
): Subject => ({ what: `allowed ${canonical([projectId, rule.category, rule.title, rule.detail])}`, value: 'yes' })

/** What makes a rule that Vecdo Bot learned the one that it is (`LearnedRule`). `projectId` `null`: in every project. */
export interface LearnedKey {
  projectId: string | null
  category: string
  title: string
  rule: string
  covers: string
}

/** What the user handed over to Vecdo Bot, exactly this. */
export const learnedSubject = ({ projectId, category, title, rule, covers }: LearnedKey): Subject => ({
  what: `learned ${canonical([projectId, category, title, rule, covers])}`,
  value: 'yes',
})

/** Until when something is handed over, as its value: exactly that time, or `yes` until the user takes it back. */
const untilValue = (until: number | null): string => (until === null ? 'yes' : String(until))

/** A task that the user handed to Vecdo Bot, until then or until they take it back. */
export const handedSubject = (workspaceId: string, until: number | null = null): Subject => ({
  what: `handed ${workspaceId}`,
  value: untilValue(until),
})

/** A whole project that they handed over, with the tasks that begin in it later. */
export const handedProjectSubject = (projectId: string, until: number | null = null): Subject => ({
  what: `handed project ${projectId}`,
  value: untilValue(until),
})

/**
 * Everything at once: every project but This computer, with what begins there later, and that Vecdo Bot does not ask the
 * user meanwhile. Its name says both, so that no signature for less ever stands for it.
 */
export const handedEverythingSubject = (until: number | null = null): Subject => ({
  what: 'handed everything, without asking',
  value: untilValue(until),
})

/** A login that the user lent to Vecdo Bot below what is kept for them, until exactly then. */
export const lentSubject = (accountId: string, until: number): Subject => ({
  what: `lent ${accountId}`,
  value: String(until),
})

/** A card that Vecdo Bot prepared, whose button the user pressed. */
export const cardSubject = (cardId: string): Subject => ({ what: `card ${cardId}`, value: 'yes' })

/**
 * The settings that a card can change (`CardWords.settings`): with what new tasks of the user start. Never one of the
 * brakes of Vecdo Bot, of what is kept of a login, of what is asked or of the Decider: those the user changes in Settings
 * alone.
 */
export const CARD_SETTINGS = ['startsOn', 'defaults'] as const

/** An answer to a question, as given. */
export const answerSubject = (decisionId: string, answer: string): Subject => ({
  what: `answer ${decisionId}`,
  value: answer,
})

/**
 * A script that runs without a question for the rest of a task, in this chat of it. `mark`: a digest of what the script and
 * all that it loads say, and of how it runs (script-for-task.ts of the engine).
 */
export const scriptSubject = (chatId: string, mark: string): Subject => ({
  what: `script ${chatId} ${mark}`,
  value: 'yes',
})

/** An app that an accepted device says is the user's. */
export const deviceSubject = (deviceId: string, publicKey: string): Subject => ({
  what: `device ${deviceId}`,
  value: publicKey,
})

/**
 * A phone that an accepted device added. Another name than that of an app, so that nobody makes an app of a phone, or a
 * phone of an app, by writing another kind into the database: the signature is only for the one.
 */
export const phoneSubject = (deviceId: string, publicKey: string): Subject => ({
  what: `phone ${deviceId}`,
  value: publicKey,
})

/**
 * What a request grants once it is done, from its own words alone, so that its signature covers exactly that and nothing
 * else can be hung on it later.
 */
export function covers(method: string, params: unknown): Subject[] {
  const given = (params ?? {}) as Record<string, unknown>
  const subjects = (list: unknown): Subject[] => z.array(Subject).catch([]).parse(list)
  if (method === 'project.access') {
    return given.access === 'full' && typeof given.id === 'string' ? [accessSubject(given.id)] : []
  }
  if (method === 'project.fullPermission') {
    const { project, on } = given
    const says = on === null || typeof on === 'boolean'
    return says && typeof project === 'string' ? [fullPermissionSubject(project, on)] : []
  }
  if (method === 'permission.begin') {
    const { answerAfter } = given
    return [
      ...settingSubjects('fullPermission', true),
      ...(answerAfter === undefined ? [] : settingSubjects('answerAfter', answerAfter)),
    ]
  }
  if (method === 'settings.set') {
    return Object.entries(given)
      .filter(([key, value]) => isGoverning(key) && value !== undefined)
      .flatMap(([key, value]) => settingSubjects(key, value))
  }
  if (method === 'decision.answer') {
    if (typeof given.id !== 'string' || typeof given.answer !== 'string') return []
    return [answerSubject(given.id, given.answer.trim()), ...subjects(given.grants)]
  }
  if (method === 'bot.switch') {
    if (typeof given.on !== 'boolean') return []
    return [botSubject(given.on), ...(typeof given.answers === 'boolean' ? [botAnswersSubject(given.answers)] : [])]
  }
  if (method === 'bot.hand' || method === 'bot.handProject' || method === 'bot.handEverything') {
    const { to, until = null, workspaceId, projectId } = given
    // A time that is none hands nothing over, rather than without an end.
    if (to !== true || (until !== null && !Number.isSafeInteger(until))) return []
    const end = until as number | null
    if (method === 'bot.handEverything') return [handedEverythingSubject(end)]
    const id = method === 'bot.hand' ? workspaceId : projectId
    if (typeof id !== 'string') return []
    return [(method === 'bot.hand' ? handedSubject : handedProjectSubject)(id, end)]
  }
  if (method === 'bot.lend') {
    const { accountId, until } = given
    return typeof accountId === 'string' && Number.isSafeInteger(until) ? [lentSubject(accountId, Number(until))] : []
  }
  if (method === 'bot.pressCard') {
    if (typeof given.id !== 'string') return []
    const { settings = {} } = (given.words ?? {}) as { settings?: Record<string, unknown> }
    const changed = CARD_SETTINGS.filter((key) => settings[key] !== undefined)
    return [cardSubject(given.id), ...changed.flatMap((key) => settingSubjects(key, settings[key]))]
  }
  if (method === 'bot.handOver') {
    const { projectId, category, title, rule, covers: read } = given
    const words = [category, title, rule, read].every((each) => typeof each === 'string')
    if (!words || (projectId !== null && typeof projectId !== 'string')) return []
    return [learnedSubject({ projectId, category, title, rule, covers: read } as LearnedKey)]
  }
  if (method === WORDS) {
    const { id, text } = given
    return typeof id === 'string' && typeof text === 'string' && text.length <= MOST_WORDS
      ? [wordsSubject(id, text)]
      : []
  }
  if (method === 'grant.adopt') return subjects(given.subjects)
  if (method === 'device.accept' || method === 'device.add') {
    if (typeof given.id !== 'string' || typeof given.publicKey !== 'string') return []
    if (method === 'device.accept') return [deviceSubject(given.id, given.publicKey)]
    // Only a phone is added this way. One that says nothing of its kind, or another one, grants nothing.
    return given.kind === 'phone' ? [phoneSubject(given.id, given.publicKey)] : []
  }
  return []
}

/** How a client proves its device and signs. The key itself stays where it is kept: only these reach it. */
export interface DeviceSigner {
  id: string
  kind: ClientKind
  name: string
  publicKey: string
  tied: boolean
  /** Signs the challenge of a connection, and with the key of the terminal, when there is one, brings in this device. */
  prove(challenge: string): Promise<{ signature: string; introduction: string | null }>
  /** Signs a request that grants something. */
  sign(at: number, method: string, params: unknown): Promise<string>
}
