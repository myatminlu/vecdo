import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  accessSync,
  constants,
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, extname, join } from 'node:path'
import {
  ATTACHMENT_BYTES,
  type Attachment,
  type AttachmentUpload,
  MESSAGE_ATTACHMENT_BYTES,
  RequestError,
  type TextChip,
} from '@vecdo/protocol'
import type { Guard } from './guard.ts'

/** A file of a message as the engine keeps it: where an agent reads it. */
export type Kept = Attachment & { path: string }

/** Pictures that the CLIs show to the model itself, instead of only naming the file. */
export const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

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
   * has it when the agent's file is gone. Agents read the kept files where they are, so the copy is made in the data
   * guard: what nothing in the guard may read, like the key of the engine or the login of another account, is not kept.
   */
  keepFile(path: string): Kept {
    const kind = statSync(path, { throwIfNoEntry: false })
    if (!kind?.isFile()) throw new RequestError('not_found', `No file ${path}`)
    if (kind.size > SHOWN_BYTES) throw new RequestError('invalid', `${basename(path)} is larger than 50 MB`)
    const id = randomUUID()
    const name = safeName(basename(path))
    const mediaType = mediaTypeOf(name)
    const folder = join(this.#root, id)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const copy = join(folder, name)
    try {
      this.#copy(path, copy, folder)
      // What was copied counts: the file may have become another one since it was looked at.
      const { size } = statSync(copy)
      if (size > SHOWN_BYTES) throw new RequestError('invalid', `${basename(path)} is larger than 50 MB`)
      writeFileSync(join(folder, TYPE_FILE), mediaType, { mode: 0o600 })
      return { id, name, mediaType, size, path: copy }
    } catch (error) {
      rmSync(folder, { recursive: true, force: true })
      throw error
    }
  }

  /**
   * Copies a file that an agent named into `folder`, as an agent could read it itself: in the data guard, where the
   * system refuses what is closed to agents when the file is opened, also behind a link that is changed meanwhile. A
   * computer without a guard runs agents only as the user, with Full access, and has nothing to keep from them.
   */
  #copy(from: string, to: string, folder: string): void {
    let guarded: string[] | null = null
    try {
      guarded = this.#guard?.([process.execPath, '-e', COPY, from, to], [folder]) ?? null
    } catch {} // this computer has no guard
    if (!guarded) {
      copyFileSync(from, to)
      return
    }
    const [program = '', ...args] = guarded
    try {
      execFileSync(program, args, { stdio: 'ignore', timeout: COPY_MS })
    } catch {
      throw new RequestError('invalid', isReadable(from) ? closedToAgents(basename(from)) : `No file ${from}`)
    }
  }

  /**
   * Whether a kept file still has the bytes of the file at `path`, so that the same file is not kept twice when an
   * agent shows it and hands it over at the end.
   */
  isSame(file: Pick<Attachment, 'id' | 'name'>, path: string): boolean {
    try {
      const kept = this.pathOf(file)
      if (statSync(kept).size !== statSync(path).size) return false
      return readFileSync(kept).equals(readFileSync(path))
    } catch {
      return false // one of them is not there, or cannot be read
    }
  }

  /** Where a kept file is, for a message whose agent did not get it before. */
  pathOf({ id, name }: Pick<Attachment, 'id' | 'name'>): string {
    return join(this.#root, basename(id), safeName(name))
  }

  /** Removes the files of chats that are deleted. */
  forget(ids: string[]): void {
    for (const id of ids) rmSync(join(this.#root, basename(id)), { recursive: true, force: true })
  }

  read(id: string): { name: string; mediaType: string; data: string } {
    const folder = join(this.#root, basename(id))
    let files: string[] = []
    try {
      files = readdirSync(folder).filter((name) => name !== TYPE_FILE)
    } catch {}
    const [file] = files
    if (!file) throw new RequestError('not_found', `No attachment ${id}`)
    let mediaType = 'application/octet-stream'
    try {
      mediaType = readFileSync(join(folder, TYPE_FILE), 'utf8')
    } catch {}
    return { name: file, mediaType, data: readFileSync(join(folder, file)).toString('base64') }
  }
}

/** At most this big is a file that an agent shows, like a short video of the app. */
const SHOWN_BYTES = 50 * 1024 * 1024

/** What Node runs in the guard to copy a file: from its first argument to its second. */
const COPY = "require('node:fs').copyFileSync(process.argv[1], process.argv[2])"

/** How long a copy in the guard may take. */
const COPY_MS = 60_000

/** Why a file that the engine can read is not kept: the guard refused it to the copy. */
const closedToAgents = (name: string) =>
  `Vecdo does not show ${name}: agents may not read it, like the key of the engine or the login of another account`

function isReadable(path: string): boolean {
  try {
    accessSync(path, constants.R_OK)
    return true
  } catch {
    return false
  }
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
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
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
 */
export function textChips(
  text: string,
  chips: TextChip[],
  attachments: string[],
  folders: { given: string; path: string }[],
): TextChip[] {
  const held: TextChip[] = []
  let end = 0
  for (const chip of chips.toSorted((a, b) => a.at - b.at)) {
    if (chip.at < end || chip.at + chip.length > text.length) continue
    if ((chip.attachment === undefined) === (chip.folder === undefined)) continue
    const { at, length } = chip
    if (chip.attachment !== undefined) {
      if (!attachments.includes(chip.attachment)) continue
      held.push({ at, length, attachment: chip.attachment })
    } else {
      const folder = folders.find(({ given }) => given === chip.folder)?.path
      if (!folder) continue
      held.push({ at, length, folder })
    }
    end = at + length
  }
  return held
}
