import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import {
  ATTACHMENT_BYTES,
  type Attachment,
  type AttachmentUpload,
  MESSAGE_ATTACHMENT_BYTES,
  RequestError,
} from '@vecdo/protocol'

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

  constructor(root: string) {
    this.#root = root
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

  /** Where a kept file is, for a message whose agent did not get it before. */
  pathOf({ id, name }: Pick<Attachment, 'id' | 'name'>): string {
    return join(this.#root, basename(id), safeName(name))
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

/** Beside the file: its media type as the client said it. */
const TYPE_FILE = '.media-type'

/** A name that stays inside its folder, and is never the file of the media type. */
const safeName = (name: string) =>
  basename(name)
    .replace(/[\0/\\]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 200) || 'file'
