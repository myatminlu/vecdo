import { randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, extname, join, parse, resolve } from 'node:path'
import {
  ATTACHMENT_BYTES,
  type Attachment,
  type AttachmentUpload,
  MESSAGE_ATTACHMENT_BYTES,
  RequestError,
  type TextChip,
} from '@vecdo/protocol'
import { type Copied, copyAsAgent, isElsewhere, lookAsAgent, readFileItself, type Seen } from './as-agent.ts'
import type { Guard } from './guard.ts'
import { isWindows } from './platform.ts'
import { concernsOf } from './policy.ts'

/** A file of a message as the engine keeps it: where an agent reads it. */
export type Kept = Attachment & { path: string }

/** Pictures that the CLIs show to the model itself, instead of only naming the file. */
export const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
/** The largest picture that goes to the model itself. */
const PICTURE_BYTES = 5 * 1024 * 1024
/** Whether a file of a message is a picture that a model is shown. */
export const isPicture = ({ mediaType, size }: Pick<Attachment, 'mediaType' | 'size'>): boolean =>
  PICTURES.has(mediaType) && size <= PICTURE_BYTES

/**
 * The files that come with messages, each in a folder of its own outside every project. Agents read them where they
 * are, and copy into a project only what the task needs.
 */
export class Attachments {
  readonly #root: string
  readonly #guard: Guard | null

  /** `guard`: the data guard of this computer, in which a file that an agent names is copied. */
  constructor(root: string, guard: Guard | null = null) {
    this.#root = root
    this.#guard = guard
  }

  /** Keeps the files of a message, before the message is stored. */
  keep(uploads: AttachmentUpload[]): Kept[] {
    const files = uploads.map(({ data, ...upload }) => ({ ...upload, bytes: Buffer.from(data, 'base64') }))
    const total = files.reduce((sum, { bytes }) => sum + bytes.length, 0)
    for (const { name, bytes } of files) {
      if (bytes.length > ATTACHMENT_BYTES) throw new RequestError('invalid', `${name} is larger than 10 MB`)
    }
    if (total > MESSAGE_ATTACHMENT_BYTES) throw new RequestError('invalid', 'The files are larger than 25 MB together')
    return files.map(({ id, name, mediaType, bytes }) => {
      const folder = join(this.#root, id)
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      const path = join(folder, safeName(name))
      writeFileSync(path, bytes, { mode: 0o600 })
      writeFileSync(join(folder, TYPE_FILE), mediaType, { mode: 0o600 })
      return { id, name, mediaType, size: bytes.length, path }
    })
  }

  /**
   * Keeps a copy of a file that an agent shows the user, like a screenshot of the app it tested, so that the chat still
   * has it when the agent's file is gone. Agents read the kept files where they are, so the engine does not even look
   * at the file itself: it is looked at and copied in the data guard (see as-agent.ts), and what nothing in the guard
   * may read, like the key of the engine or the login of another account, is not kept. Neither is a file with passwords,
   * keys or tokens, like a key of ssh or the login of a CLI, which agents never read and Vecdo never stores: the kept
   * files are open to every agent. `path` is a whole path. `most`: at most this many bytes, less than 50 MB for what a
   * window reads many of at once, like the pictures of a question.
   */
  async keepFile(path: string, most: number = SHOWN_BYTES): Promise<Kept> {
    const kept = await this.copyOf(path, most)
    if (typeof kept !== 'string') return kept
    throw new RequestError(kept === 'missing' ? 'not_found' : 'invalid', notKept(kept, path, most))
  }

  /**
   * The same, for a caller that goes on without the file, like a command that then runs as the agent wrote it, or the
   * list of what an answer hands over: it says why a file is not kept instead of failing.
   */
  async copyOf(path: string, most: number = SHOWN_BYTES): Promise<Kept | NotKept> {
    // Not even looked at: see `isElsewhere`. Nor what is named by its number, of which no path says what it is.
    if (isElsewhere(path) || isByNumber(path)) return 'missing'
    // By its path, before anything of it is read or copied.
    if (isSecretFile(path)) return 'secret'
    const id = randomUUID()
    const name = safeName(basename(path))
    const mediaType = mediaTypeOf(name)
    const folder = join(this.#root, id)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const copy = join(folder, name)
    let kept: Kept | NotKept = 'failed'
    try {
      // In the same step as its folder, and only as a new file: while the file is copied, nothing can put a link in
      // its place, through which the engine would write into another file.
      writeFileSync(join(folder, TYPE_FILE), mediaType, { flag: 'wx', mode: 0o600 })
      const how = await copyAsAgent(this.#guard, 'file', path, copy, folder, { bytes: most })
      if (how !== 'copied') kept = how
      else {
        // What was copied counts, and only a file itself: the file of the agent may have become another one meanwhile.
        const made = lstatSync(copy, { throwIfNoEntry: false })
        if (made?.isFile()) kept = made.size > most ? 'large' : { id, name, mediaType, size: made.size, path: copy }
      }
    } finally {
      if (typeof kept === 'string') rmSync(folder, { recursive: true, force: true })
    }
    return kept
  }

  /**
   * What is at whole paths that an agent named, seen as the agent could see it itself (see `lookAsAgent`): a file, with
   * its size, or a folder, or nothing that agents may read. `like`: a kept file, to say whether the file still has its
   * bytes, so that the same file is not kept twice when an agent shows it and hands it over at the end.
   */
  look(asked: { path: string; like?: Pick<Attachment, 'id' | 'name'> | null }[]): Promise<Seen[]> {
    const paths = asked.map(({ path, like }) => ({ path, like: like ? this.pathOf(like) : null }))
    return lookAsAgent(this.#guard, paths, SHOWN_BYTES)
  }

  /** Where a kept file is, for a message whose agent did not get it before. */
  pathOf({ id, name }: Pick<Attachment, 'id' | 'name'>): string {
    return join(this.#root, basename(id), safeName(name))
  }

  /** Removes the files of chats that are deleted. */
  forget(ids: string[]): void {
    for (const id of ids) rmSync(join(this.#root, basename(id)), { recursive: true, force: true })
  }

  /**
   * A kept file for a window. Agents read the kept files where they are, and the engine reads them outside the guard:
   * only the one file that was kept, whose name never starts with a dot, and only itself. A link in its place would lead
   * the engine to what agents may not read, like the login of another account, and a pipe would hold it up.
   */
  read(id: string): { name: string; mediaType: string; data: string; path: string } {
    const folder = join(this.#root, basename(id))
    let files: string[] = []
    try {
      // Without the media type, and what the system adds, like the .DS_Store of Finder.
      files = readdirSync(folder).filter((name) => !name.startsWith('.'))
    } catch {}
    const [name] = files
    const path = name ? join(folder, name) : ''
    const bytes = name && files.length === 1 ? bytesItself(path, SHOWN_BYTES) : null
    if (!name || !bytes) throw new RequestError('not_found', `No attachment ${id}`)
    const mediaType = readFileItself(join(folder, TYPE_FILE), { most: 200 }) || 'application/octet-stream'
    return { name, mediaType, data: bytes.toString('base64'), path }
  }
}

/**
 * The bytes of a file itself, at most `most` of them, `null` otherwise: for a link in its place, a pipe, a larger file
 * and what is not there.
 */
function bytesItself(path: string, most: number): Buffer | null {
  let opened: number | null = null
  try {
    const before = lstatSync(path, { bigint: true })
    if (!before.isFile() || before.size > BigInt(most)) return null
    // Without waiting for a pipe to be written to, and without following a link where the system can refuse that.
    opened = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0))
    const now = fstatSync(opened, { bigint: true })
    // Windows cannot refuse to follow a link: what was opened has to be what was looked at.
    if (!now.isFile() || now.ino !== before.ino || now.dev !== before.dev || now.size > BigInt(most)) return null
    const bytes = Buffer.allocUnsafe(Number(now.size))
    let read = 0
    while (read < bytes.length) {
      const more = readSync(opened, bytes, read, bytes.length - read, read)
      if (more === 0) break
      read += more
    }
    return bytes.subarray(0, read)
  } catch {
    return null
  } finally {
    if (opened !== null) closeSync(opened)
  }
}

/** At most this big is a file that an agent shows, like a short video of the app. */
export const SHOWN_BYTES = 50 * 1024 * 1024

/** Why a file that an agent named is not kept. `secret`: it holds passwords, keys or tokens, see `isSecretFile`. */
export type NotKept = Exclude<Copied, 'copied'> | 'secret'

/**
 * Whether a file, by its whole path, holds passwords, keys or tokens, like `~/.ssh/id_ed25519` or the login of a CLI:
 * what agents never read with `cat` either. Asked of the rules for the commands of agents (policy.ts), so that a file is
 * never free to show that is never read: like there, by its name in any capitals and by where a link leads (see
 * secret-paths.ts), and nothing of the file itself is read. And also by the name that the system has for the file now:
 * those rules do not look behind a name with a line end in it, and remember for ten seconds what they found of any
 * other. What no path says, like that a hard link under another name is a key, is not found here either.
 */
export function isSecretFile(path: string): boolean {
  const file = isWindows ? withoutExtras(path) : path
  // The same file under the name that macOS also has for it, on the volume with the data.
  const names = [path, file, path.replace(/^\/System\/Volumes\/Data(?=\/)/, '')]
  try {
    // Behind its links, and on Windows with the long name for a short one, like `AUTH~1.JSO`.
    names.push(realpathSync.native(file))
  } catch {
    // Not there.
  }
  // In single quotes of sh, in which only the quote itself has to be written another way. Asked as of the top folder,
  // so that the rules look into no folder that an agent named.
  return [...new Set(names)].some((name) =>
    concernsOf(`cat -- '${name.replaceAll("'", "'\\''")}'`, parse(name).root || '/').some(
      ({ category }) => category === 'secret',
    ),
  )
}

/**
 * A path of Windows without what programs there may write after the name of the same file: its stream, like in
 * `auth.json::$DATA`, and dots and blanks at the end, like in `auth.json.`. Node itself opens no file by the latter.
 */
export const withoutExtras = (path: string) =>
  path.replace(/(?<=[\\/][^\\/:]*):[^\\/]*$/, '').replace(/(?<=[^\\/. ])[. ]+$/, '')

/**
 * Whether a path names a file of macOS by the numbers of its disk and of itself, like `/.vol/16777231/336149142`: the
 * name that it has, like `id_ed25519`, is not in it, and the system does not say it either. Nobody shows a file so.
 */
const isByNumber = (path: string) => /^\/\.vol(\/|$)/.test(resolve(path))

/** Why a file is not kept, in words for the agent that named it. `most`: how many bytes it could have at most. */
export const notKept = (why: NotKept, path: string, most: number = SHOWN_BYTES) => NOT_KEPT[why](path, most)

const NOT_KEPT: Record<NotKept, (path: string, most: number) => string> = {
  missing: (path) => `No file ${path}`,
  large: (path, most) => `${basename(path)} is larger than ${Math.round(most / 1024 / 1024)} MB`,
  closed: (path) =>
    `Vecdo does not show ${basename(path)}: agents may not read it, like the key of the engine or the sign-in of another account`,
  secret: (path) =>
    `Vecdo does not show ${basename(path)}: it holds passwords, keys or sign-ins, which agents never read and the chat never keeps`,
  failed: (path) => `${basename(path)} could not be copied for the chat`,
}

/** The media type of a file by its name, for the chat to show it the right way. */
export function mediaTypeOf(name: string): string {
  return MEDIA_TYPES[extname(name).slice(1).toLowerCase()] ?? 'application/octet-stream'
}

const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  aac: 'audio/aac',
  pdf: 'application/pdf',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  log: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
  htm: 'text/html',
  flac: 'audio/flac',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

/** Beside the file: its media type as the client said it. */
const TYPE_FILE = '.media-type'

/** A name that stays inside its folder, and is never the file of the media type. */
const safeName = (name: string) =>
  basename(name)
    .replace(/[\0/\\]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 200) || 'file'

/**
 * The chips of a message that hold, which clients draw in its words: of its own files and folders, inside its words,
 * and none over another, in order. A folder is named by the path it came with, and kept with the path the engine found.
 * A secret holds when its task has it and the words in its place say where its file is, so that 🔑 never stands over
 * other words that the agent got. What the user chose from a list (`refs`) is held only in a message of theirs to Vecdo
 * Bot, over words that begin with its sign.
 */
export function textChips(
  text: string,
  chips: TextChip[],
  attachments: string[],
  folders: { given: string; path: string }[],
  secrets: { name: string; path: string }[] = [],
  refs = false,
): TextChip[] {
  const held: TextChip[] = []
  let end = 0
  for (const chip of chips.toSorted((a, b) => a.at - b.at)) {
    if (chip.at < end || chip.at + chip.length > text.length) continue
    const { at, length, attachment, folder: given, secret, ref } = chip
    if ([attachment, given, secret, ref].filter((what) => what !== undefined).length !== 1) continue
    if (attachment !== undefined) {
      if (!attachments.includes(attachment)) continue
      held.push({ at, length, attachment })
    } else if (ref !== undefined) {
      if (!refs || text.charAt(at) !== (ref.kind === 'skill' ? '/' : '@')) continue
      held.push({ at, length, ref })
    } else if (secret !== undefined) {
      const path = secrets.find(({ name }) => name === secret)?.path
      if (!path || !text.slice(at, at + length).includes(path)) continue
      held.push({ at, length, secret })
    } else {
      const folder = folders.find((one) => one.given === given)?.path
      if (!folder) continue
      held.push({ at, length, folder })
    }
    end = at + length
  }
  return held
}
