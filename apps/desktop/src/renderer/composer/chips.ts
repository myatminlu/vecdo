import { Reference, type SharedFolder, type TextChip } from '@vecdo/protocol'
import { shortPath } from '../../shared/paths.ts'
import { type Draft, FILES_ONLY, FOLDERS_ONLY } from './attachments.ts'

// Files and folders in the words of a message, as chips, like in Conductor, as the owner asked on 2026-12-10: added
// where the cursor is, selected, copied and pasted with the words, also into the composer of another task. Without
// React and the DOM, so that tests can check it.

/**
 * A chip: a file of the message (`file`, its bytes kept by `keepFile`), a folder that its agent reads where it is, or a
 * file that stays there like it (`folder` with `file`), because it is too large or one too many (`adding.ts`), or a
 * secret of its task (`secret`), whose value its agent reads from the file at `path`: the chip has its name, never its
 * value; or something of Vecdo that was picked from a list in a message to Vecdo Bot (`ref`), with its name then.
 */
export type Chip =
  | { k: 'file'; id: string; name: string }
  | { k: 'folder'; path: string; file?: true }
  | { k: 'secret'; chatId: string; name: string; path: string }
  | { k: 'ref'; ref: Reference; name: string }

/** A part of the words of a message: words, or a chip. */
export type Part = string | Chip

/** Around a chip in the text of a composer, which is kept as a string, also in its draft. Typed text never has them. */
const OPEN = ''
const CLOSE = ''
const TOKEN = /([^]*)/g
/** A chip in the flat text of the cursor, one letter long, like a picture in a text. */
export const PLACE = '￼'

/** The type of what Vecdo puts on the clipboard next to the plain text, so that its composers get the chips back. */
export const CLIP_TYPE = 'application/vnd.vecdo.message+json'

/** The text of a composer for a chip. */
export const tokenOf = (chip: Chip): string => `${OPEN}${JSON.stringify(chip)}${CLOSE}`

/** A name on one line, because its words stand in a line of the message. */
const oneLine = (name: string) => name.replace(/\s+/g, ' ').trim()

/** A chip as written in a token or on the clipboard, `null` for anything else. */
export function chipOf(value: unknown): Chip | null {
  if (typeof value !== 'object' || value === null) return null
  const chip = value as Record<string, unknown>
  const text = (key: string) => (typeof chip[key] === 'string' && chip[key] !== '' ? (chip[key] as string) : null)
  if (chip.k === 'file' && text('id') && text('name'))
    return { k: 'file', id: text('id') ?? '', name: text('name') ?? '' }
  if (chip.k === 'folder' && text('path'))
    return { k: 'folder', path: text('path') ?? '', ...(chip.file === true ? { file: true } : {}) }
  if (chip.k === 'secret' && text('chatId') && text('name') && text('path'))
    return { k: 'secret', chatId: text('chatId') ?? '', name: text('name') ?? '', path: text('path') ?? '' }
  if (chip.k === 'ref' && text('name')) {
    const ref = Reference.safeParse(chip.ref)
    return ref.success ? { k: 'ref', ref: ref.data, name: oneLine(text('name') ?? '') } : null
  }
  return null
}

/** Words with the line breaks of Windows ("\r\n") and of old Macs ("\r") as "\n", the only one a box has. */
export const oneLineBreak = (text: string) => text.replace(/\r\n?/g, '\n')

/** Words without the signs of chips, like words pasted from elsewhere. */
export const withoutSigns = (text: string) => text.replace(/[]/g, '')

/** The parts of the text of a composer, its words and chips in order. A broken chip is left out. */
export function partsOf(text: string): Part[] {
  const parts: Part[] = []
  let at = 0
  for (const match of text.matchAll(TOKEN)) {
    const index = match.index ?? 0
    if (index > at) parts.push(withoutSigns(text.slice(at, index)))
    let chip: Chip | null = null
    try {
      chip = chipOf(JSON.parse(match[1] ?? ''))
    } catch {} // a broken one
    if (chip) parts.push(chip)
    at = index + match[0].length
  }
  if (at < text.length) parts.push(withoutSigns(text.slice(at)))
  return joined(parts)
}

/** The text of a composer for its parts. */
export const textOf = (parts: Part[]): string =>
  parts.map((part) => (typeof part === 'string' ? withoutSigns(part) : tokenOf(part))).join('')

/** Words next to each other as one, and no empty words. */
function joined(parts: Part[]): Part[] {
  const out: Part[] = []
  for (const part of parts) {
    const last = out.at(-1)
    if (typeof part === 'string') {
      if (part === '') continue
      if (typeof last === 'string') out[out.length - 1] = last + part
      else out.push(part)
    } else out.push(part)
  }
  return out
}

/** The text with every chip as one letter, for the cursor and for "/" and "@". */
export const flatOf = (text: string): string =>
  partsOf(text)
    .map((part) => (typeof part === 'string' ? part : PLACE))
    .join('')

/** How long a part is in the flat text. */
const lengthOf = (part: Part) => (typeof part === 'string' ? part.length : 1)

/** The parts between two places of the flat text, a chip whole or not at all. */
export function sliceOf(parts: Part[], from: number, to: number): Part[] {
  const out: Part[] = []
  let at = 0
  for (const part of parts) {
    const end = at + lengthOf(part)
    if (end > from && at < to) {
      if (typeof part === 'string') out.push(part.slice(Math.max(0, from - at), Math.min(part.length, to - at)))
      else if (at >= from && end <= to) out.push(part)
    }
    at = end
  }
  return joined(out)
}

/** The parts with others in the place of a range of the flat text, and where the cursor goes after them. */
export function replaced(parts: Part[], from: number, to: number, added: Part[]): { parts: Part[]; cursor: number } {
  const total = parts.reduce((sum, part) => sum + lengthOf(part), 0)
  const before = sliceOf(parts, 0, from)
  const after = sliceOf(parts, to, total)
  const middle = joined(added)
  return {
    parts: joined([...before, ...middle, ...after]),
    cursor: from + middle.reduce((sum, part) => sum + lengthOf(part), 0),
  }
}

/** The chips of a message in order, each once. */
export function chipsIn(text: string): Chip[] {
  const seen = new Set<string>()
  return partsOf(text).flatMap((part) => {
    if (typeof part === 'string') return []
    const key = keyOf(part)
    if (seen.has(key)) return []
    seen.add(key)
    return [part]
  })
}

/** The chip of what the engine found at a place: a folder, or a file that stays there. */
export const placeChip = ({ path, file }: SharedFolder): Chip => ({ k: 'folder', path, ...(file ? { file } : {}) })

/** How a chip looks, which its icon says: a file that stays where it is looks like a file, with a small arrow. */
export const lookOf = (chip: Chip) => (chip.k === 'folder' && chip.file ? 'place' : chip.k)

/** What tells two chips apart: a file by its id, a folder by its path, a secret by its task and name, the rest by its id. */
export const keyOf = (chip: Chip) =>
  chip.k === 'file'
    ? `file:${chip.id}`
    : chip.k === 'folder'
      ? `folder:${chip.path}`
      : chip.k === 'ref'
        ? `ref:${chip.ref.kind}:${chip.ref.id}:${chip.ref.projectId ?? ''}`
        : `secret:${chip.chatId}:${chip.name}`

/**
 * What the app says of a secret wherever it shows one, and no more than holds, from the review of PR #201: its value is
 * kept out of the chat and Vecdo's database, and the agent of its task reads it from a file. It never says that only
 * that agent reads it: the transcript of a CLI keeps what its agent read, and an agent of a project with Full access
 * runs without the guard.
 */
export const SECRET_SAYS =
  "A secret of this task, kept out of the chat and Vecdo's database. Its agent reads it from a file when it needs it."

/** The same in a few words, for one line, like the heading of a menu. */
export const SECRET_SAYS_SHORT = 'kept out of the chat'

/** What something that was picked is said to be. */
export const REF_SAYS: Record<Reference['kind'], string> = {
  project: 'Project',
  login: 'Account for the tasks of Vecdo Bot',
  task: 'Task',
  skill: 'Skill',
}

/** What a chip shows: the last name of a path, the name of everything else. */
export function nameOf(chip: Chip): string {
  if (chip.k !== 'folder') return chip.name
  return chip.path.split(/[\\/]/).filter(Boolean).at(-1) ?? chip.path
}

/**
 * The words that an agent reads for a chip, in the place where it is: the whole path of a folder and of a file that
 * stays where it is, the name of a file that comes with the message, and for a secret where its file is, never its value.
 * And how to use it: inside a command, so that the value stays out of the conversation that its CLI keeps, which a tool
 * that reads the file would put there.
 */
export const wordOf = (chip: Chip): string =>
  chip.k === 'file'
    ? chip.name
    : chip.k === 'folder'
      ? chip.path
      : chip.k === 'ref'
        ? `${chip.ref.kind === 'skill' ? '/' : '@'}${chip.name}`
        : `the secret "${chip.name}" (in ${chip.path}: use it only inside a command, straight from this file, and never print or write its value)`

/** The words of `wordOf` for a secret, with its name and where its file is. */
const SECRET_WORDS =
  /^the secret "([a-z0-9-]{1,40})" \(in (.+): use it only inside a command, straight from this file, and never print or write its value\)$/s

/**
 * Where the file of a secret is, from the words that `wordOf` wrote for it in a message: the chat makes the chip again
 * from them, whole, so that it is copied and pasted like the one in the composer. `null` for other words.
 */
export function pathOfSecret(words: string, name: string): string | null {
  const [, named, path] = SECRET_WORDS.exec(words) ?? []
  return named === name && path ? path : null
}

/**
 * The words of a sent message as the chat shows them, for Copy under it: a secret as its name, like `plainOf` says it,
 * instead of the words about its file that its agent got.
 */
export function shownOf(text: string, chips: TextChip[]): string {
  let shown = ''
  let at = 0
  for (const chip of chips) {
    if (!chip.secret || chip.at < at || chip.at + chip.length > text.length) continue
    shown += `${text.slice(at, chip.at)}🔑 ${chip.secret}`
    at = chip.at + chip.length
  }
  return shown + text.slice(at)
}

/**
 * Parts as another composer takes them. A secret of another task is only its name, because its agent could not read it.
 * What was picked for Vecdo Bot is looked up again with `find`, and only words where there is no such thing.
 */
export const forChat = (
  parts: Part[],
  chatId: string | null,
  find: ((ref: Reference) => Chip | null) | undefined = undefined,
): Part[] =>
  joined(
    parts.map((part) => {
      if (typeof part === 'string') return part
      if (part.k === 'ref') return find?.(part.ref) ?? wordOf(part)
      return part.k === 'secret' && part.chatId !== chatId ? part.name : part
    }),
  )

/** The names of the secrets in the text of a composer that are not of this chat, whose agent could not read them. */
export const secretsOfOthers = (text: string, chatId: string): string[] =>
  partsOf(text).flatMap((part) =>
    typeof part !== 'string' && part.k === 'secret' && part.chatId !== chatId ? [part.name] : [],
  )

/** The words of a message for its agent, each chip as `wordOf` says. */
export const wordsOf = (text: string): string =>
  partsOf(text)
    .map((part) => (typeof part === 'string' ? part : wordOf(part)))
    .join('')

/**
 * What a new task is called after: the words of its message as the user sees them, a chip by its name. The whole path
 * of a file would leave no room for what to do with it. Chips alone have no words of their own (`outgoing`).
 */
export const titledBy = (text: string): string =>
  ownWordsOf(text).trim()
    ? partsOf(text)
        .map((part) => (typeof part === 'string' ? part : nameOf(part)))
        .join('')
        .trim()
    : outgoing(text).words

/** What a message sends: its words for the agent, where its chips are in them, and its files and folders. */
export interface Outgoing {
  words: string
  chips: TextChip[]
  files: KeptFile[]
  /** The whole paths of its folders, and of its files that stay where they are. */
  folders: string[]
}

/**
 * What a message sends of its words and chips, as the owner chose on 2026-12-10: each chip as `wordOf` says, in its
 * place, with where it is, for the chat to draw it there. A file whose bytes Vecdo no longer has is only its name.
 * Words of chips alone say what comes with them, like before, and the chat shows the files above them then. A secret or
 * something that was picked has no other place than its words, so those stay.
 */
export function outgoing(text: string): Outgoing {
  const { words, chips, files, folders } = keptWords(text)
  if (!ownWordsOf(text).trim() && !chips.some(({ secret, ref }) => secret || ref)) {
    const hasFiles = files.length > 0 || chipsIn(text).some((chip) => chip.k === 'folder' && chip.file)
    return { words: hasFiles ? FILES_ONLY : folders.length > 0 ? FOLDERS_ONLY : '', chips: [], files, folders }
  }
  return { words, chips, files, folders }
}

/** The words of a text with its chips in their places, also when it has nothing but chips, like for an idea. */
export function keptWords(text: string): Outgoing {
  const files: KeptFile[] = []
  const folders: string[] = []
  const chips: TextChip[] = []
  let words = ''
  for (const part of partsOf(text)) {
    if (typeof part === 'string') {
      words += part
      continue
    }
    const word = wordOf(part)
    const at = { at: words.length, length: word.length }
    words += word
    if (part.k === 'folder') {
      chips.push({ ...at, folder: part.path })
      if (!folders.includes(part.path)) folders.push(part.path)
      continue
    }
    if (part.k === 'secret') {
      chips.push({ ...at, secret: part.name })
      continue
    }
    if (part.k === 'ref') {
      chips.push({ ...at, ref: part.ref })
      continue
    }
    const kept = keptFile(part.id)
    if (!kept) continue
    chips.push({ ...at, attachment: kept.id })
    if (!files.some(({ id }) => id === kept.id)) files.push(kept)
  }
  const lead = words.length - words.trimStart().length
  return { words: words.trim(), chips: shifted(chips, -lead), files, folders }
}

/** A message of words alone, like "Continue". */
export const wordsOnly = (words: string): Outgoing => ({ words, chips: [], files: [], folders: [] })

/** Chips of words that lost or got words in front of them, like "@2 " that names the task a message goes to. */
export const shifted = (chips: TextChip[], by: number): TextChip[] =>
  chips.flatMap((chip) => (chip.at + by >= 0 ? [{ ...chip, at: chip.at + by }] : []))

/** The words without the chips, to tell whether a message has words of its own. */
export const ownWordsOf = (text: string): string =>
  partsOf(text)
    .filter((part) => typeof part === 'string')
    .join('')

/**
 * What another app gets when chips are pasted there: a folder, or a file that stays where it is, as its whole path, and
 * another file as the path where it came from when Vecdo knows it, else its name. The home folder is shown as ~.
 */
export function plainOf(parts: Part[], fromOf: (id: string) => string | null, home: string | null): string {
  return parts
    .map((part) => {
      if (typeof part === 'string') return part
      if (part.k === 'folder') return shortPath(part.path, home)
      // Never its value, nor where its file is: its name.
      if (part.k === 'secret') return `🔑 ${part.name}`
      if (part.k === 'ref') return wordOf(part)
      const from = fromOf(part.id)
      return from ? shortPath(from, home) : part.name
    })
    .join('')
}

/** What Vecdo puts on the clipboard for its own composers: the parts, which `partsOfClip` reads back. */
export const clipOf = (parts: Part[]): string => JSON.stringify({ version: 1, parts })

/** The parts that a composer of Vecdo put on the clipboard, `null` for anything else. */
export function partsOfClip(data: string): Part[] | null {
  try {
    const clip = JSON.parse(data) as { version?: unknown; parts?: unknown }
    if (clip.version !== 1 || !Array.isArray(clip.parts)) return null
    return joined(
      clip.parts.flatMap((part): Part[] => {
        if (typeof part === 'string') return [withoutSigns(part)]
        const chip = chipOf(part)
        return chip ? [chip] : []
      }),
    )
  } catch {
    return null
  }
}

// ---- What chips stand for ----

/** A file of a chip as the composer keeps it: what is sent, and where it came from on this computer, when known. */
export interface KeptFile extends Draft {
  /** The whole path of the original, for Show in Finder. `null` for a picture that was pasted, and the like. */
  from: string | null
  /** A short address of a picture for its chip, which lasts while Vecdo runs. `null` for other files. */
  thumb: string | null
}

/** The address of a picture for its chip. */
export function thumbOf(draft: Draft): string | null {
  if (!draft.preview) return null
  const bytes = Uint8Array.from(atob(draft.data), (char) => char.charCodeAt(0))
  return URL.createObjectURL(new Blob([bytes], { type: draft.mediaType }))
}

/** The files of chips, by their ids, kept while Vecdo runs, so that a chip can be copied into another composer. */
const files = new Map<string, KeptFile>()
/** The folders of chips, and the files that stay where they are, as the engine described them, by their paths. */
const folders = new Map<string, SharedFolder>()

/** At most this many files are kept for chips; the oldest that no composer has go first. */
const MOST_FILES = 200

export function keepFile(file: KeptFile): void {
  files.delete(file.id)
  files.set(file.id, file)
  for (const id of files.keys()) {
    if (files.size <= MOST_FILES) break
    files.delete(id)
  }
}

export const keptFile = (id: string): KeptFile | null => files.get(id) ?? null

export function keepFolder(folder: SharedFolder): void {
  folders.set(folder.path, folder)
}

export const keptFolder = (path: string): SharedFolder | null => folders.get(path) ?? null

/**
 * A file that the engine keeps, like one of a sent message or of an idea, as a file of a composer with the id `as`.
 * `null` when the engine no longer has it.
 */
export async function fileOfEngine(
  read: (id: string) => Promise<{ name: string; mediaType: string; data: string }>,
  id: string,
  as = id,
): Promise<KeptFile | null> {
  try {
    const { name, mediaType, data } = await read(id)
    const size = Math.floor((data.length * 3) / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
    const preview = /^image\/(png|jpeg|gif|webp)$/.test(mediaType) ? `data:${mediaType};base64,${data}` : null
    const draft = { id: as, name, mediaType, data, size, preview }
    return { ...draft, from: null, thumb: thumbOf(draft) }
  } catch {
    return null
  }
}
