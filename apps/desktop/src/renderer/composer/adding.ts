import {
  ATTACHMENT_BYTES,
  MESSAGE_ATTACHMENT_BYTES,
  MESSAGE_FILES,
  MESSAGE_PLACES,
  type SharedFolder,
} from '@vecdo/protocol'
import { lastName } from '../../shared/paths.ts'
import { type Draft, draftOf } from './attachments.ts'
import {
  type Chip,
  chipsIn,
  fileOfEngine,
  flatOf,
  keepFile,
  keepFolder,
  keptFile,
  keptFolder,
  type Part,
  placeChip,
  thumbOf,
} from './chips.ts'
import type { Range } from './MessageEditor.tsx'

// Files and folders on their way into a message, and into an idea. A file comes with it whole while it fits. One that is
// too large, or one too many, is no error, as the owner asked on 2026-12-28: like a folder it goes by its place on the
// disk, where its agent reads it, and its chip looks like any other. The engine says of each place whether an agent may
// have it, before it is a chip. Without React and the DOM, so that tests can check it.

/** Files and folders that come in, like dropped from Finder. */
export interface Added {
  files: File[]
  /** By their whole paths. */
  folders: string[]
}

/** What the engine and the window say of what comes in. */
export interface Reads {
  /** What the engine says of a folder, or of a file, at its place. It refuses what no agent may read. */
  describe: (path: string) => Promise<SharedFolder>
  /** A file that the engine keeps, like one of a sent message, by its id. */
  readSent: (id: string) => Promise<{ name: string; mediaType: string; data: string }>
  /**
   * Where a file is on the computer of the engine, `''` where nobody knows: a picture that was pasted is in no folder,
   * and the files of a phone are on the phone.
   */
  pathOf: (file: File) => string
}

/** What goes into the words, and what the user is told of what does not. */
export interface Taken {
  parts: Part[]
  problem: string | null
}

/** Why a file does not come whole. */
type Why = 'large' | 'many' | 'together' | 'unread'

/** The same for the user, who can only save a file without a place somewhere first. */
const SAYS: Record<Why, (name: string) => string> = {
  large: (name) => `${name} is larger than ${ATTACHMENT_BYTES / 1024 ** 2} MB.`,
  many: () => `There are ${MESSAGE_FILES} files already.`,
  together: () => `The files are larger than ${MESSAGE_ATTACHMENT_BYTES / 1024 ** 2} MB together.`,
  unread: (name) => `Vecdo cannot read ${name}.`,
}

const withoutPlace = (why: Why, name: string) => `${SAYS[why](name)} Save ${name} in a folder and add it from there.`

/** What a text of a composer still takes, beside the chips that it has. */
function roomIn(text: string) {
  const chips = chipsIn(text)
  const files = chips.flatMap((chip) => (chip.k === 'file' ? [keptFile(chip.id) ?? []].flat() : []))
  let count = files.length
  let bytes = files.reduce((sum, { size }) => sum + size, 0)
  const places = new Set(chips.flatMap((chip) => (chip.k === 'folder' ? [chip.path] : [])))
  return {
    /** Why a file of this size does not come whole, `null` when it does. A smaller one after it still may. */
    against(size: number): Why | null {
      if (size > ATTACHMENT_BYTES) return 'large'
      if (count >= MESSAGE_FILES) return 'many'
      return bytes + size > MESSAGE_ATTACHMENT_BYTES ? 'together' : null
    },
    took(size: number) {
      count++
      bytes += size
    },
    places,
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Whether a text of a composer has room for one more file that comes whole. */
export const hasRoomFor = (text: string, size: number): boolean => roomIn(text).against(size) === null

/** The chip of a place, once the engine said that an agent may have it. */
async function atPlace(path: string, places: Set<string>, reads: Reads, known: SharedFolder | null): Promise<Chip> {
  if (!places.has(path) && places.size >= MESSAGE_PLACES)
    throw new Error(`${lastName(path)} does not fit any more. Add the folder that it is in instead.`)
  const shared = known ?? (await reads.describe(path))
  places.add(shared.path)
  keepFolder(shared)
  return placeChip(shared)
}

/** What was not added, in one line: why of the first, and how many more there are. */
function said(problems: string[]): string | null {
  const [first] = problems
  if (first === undefined) return null
  const more = problems.length - 1
  if (more === 0) return first
  return `${first}${/[.!?]$/.test(first) ? '' : '.'} ${more} more ${more === 1 ? 'was' : 'were'} not added.`
}

/** With one space between a chip at the start or the end of the parts and the words beside it, like between two words. */
export function apart(parts: Part[], before: string | undefined, after: string): Part[] {
  return [
    ...(typeof parts[0] !== 'string' && before && !/\s/.test(before) ? [' '] : []),
    ...parts,
    ...(typeof parts.at(-1) !== 'string' && !/\s/.test(after) ? [' '] : []),
  ]
}

/**
 * Where a range of the words is once the files for it are read, because the user writes on meanwhile: `before` is the
 * text of the composer when they came. What the user changed in the range stays, and the files go behind it.
 */
export function rangeIn(now: string, { from, to }: Range, before: string): Range {
  const [was, is] = [flatOf(before), flatOf(now)]
  const [by, most] = [is.length - was.length, Math.min(was.length, is.length)]
  // How much is the same at the start, and at the end.
  let start = 0
  while (start < most && was[start] === is[start]) start++
  let end = 0
  while (end < most && was.at(-1 - end) === is.at(-1 - end)) end++
  if (to <= start) return { from, to }
  if (from >= was.length - end) return { from: from + by, to: to + by }
  // Of words that start or end alike, like "two" and "three", what changed begins where the range does.
  end = Math.min(end, most - Math.min(start, Math.max(most - end, from)))
  const at = to >= was.length - end ? to + by : is.length - end
  return { from: at, to: at }
}

/** How long files are read. One that is only in a cloud takes longer: it goes by its place too, and holds nothing up. */
const READ_MS = 5_000

/** The files that come whole, read all at once, and why each of the others does not. */
function readWhole(files: File[], room: ReturnType<typeof roomIn>) {
  const late = new Promise<null>((resolve) => setTimeout(resolve, READ_MS, null))
  return files.map((file): { file: File; draft: Promise<Draft | null>; against: Why | null } => {
    const against = room.against(file.size)
    if (against) return { file, against, draft: Promise.resolve(null) }
    room.took(file.size)
    // One that changes while it is read, like a log, cannot come whole either.
    return { file, against, draft: Promise.race([draftOf(file).catch(() => null), late]) }
  })
}

/** The chips of files and folders that are added to `text`, in their order and with a space between them. */
export async function partsOfAdded({ files, folders }: Added, text: string, reads: Reads): Promise<Taken> {
  const room = roomIn(text)
  const chips: Chip[] = []
  const problems: string[] = []
  const place = async (path: string) => {
    try {
      chips.push(await atPlace(path, room.places, reads, null))
    } catch (error) {
      problems.push(messageOf(error))
    }
  }
  for (const { file, draft: reading, against } of readWhole(files, room)) {
    const from = reads.pathOf(file)
    const draft = await reading
    if (draft) {
      keepFile({ ...draft, from: from || null, thumb: thumbOf(draft) })
      chips.push({ k: 'file', id: draft.id, name: draft.name })
    } else if (from) await place(from)
    else problems.push(withoutPlace(against ?? 'unread', file.name || 'pasted'))
  }
  for (const path of folders) await place(path)
  return { parts: chips.flatMap((chip, index) => (index > 0 ? [' ', chip] : [chip])), problem: said(problems) }
}

/**
 * Parts that were copied from a composer or from a sent message of Vecdo, as `text` takes them: a file becomes a copy
 * of its own, with a new id, so that to delete one never takes the other. What Vecdo no longer has, or has no room for,
 * comes in as its words, a name or a path.
 */
export async function partsOfCopied(copied: Part[], text: string, reads: Reads): Promise<Taken> {
  const room = roomIn(text)
  const parts: Part[] = []
  const problems: string[] = []
  const place = async (path: string, words: string) => {
    try {
      parts.push(await atPlace(path, room.places, reads, keptFolder(path)))
    } catch (error) {
      problems.push(messageOf(error))
      parts.push(words)
    }
  }
  for (const part of copied) {
    if (typeof part === 'string' || part.k === 'secret' || part.k === 'ref') {
      parts.push(part)
      continue
    }
    if (part.k === 'folder') {
      await place(part.path, part.path)
      continue
    }
    const kept = keptFile(part.id) ?? (await fileOfEngine(reads.readSent, part.id))
    const against = kept && room.against(kept.size)
    if (kept && !against) {
      room.took(kept.size)
      const copy = { ...kept, id: crypto.randomUUID() }
      keepFile(copy)
      parts.push({ k: 'file', id: copy.id, name: copy.name })
    } else if (kept?.from) await place(kept.from, part.name)
    else {
      if (against) problems.push(withoutPlace(against, part.name))
      parts.push(part.name)
    }
  }
  return { parts, problem: said(problems) }
}
