import { randomUUID } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  type Chat,
  type DocsOffer,
  docsIn,
  docsNames,
  lastStatusJson,
  type NamedDocs,
  type Params,
  RequestError,
  type Turn,
} from '@vecdo/protocol'
import { type DocsTold, docsWords } from './instructions.ts'
import { hideSecrets } from './masking.ts'
import { isInside, realPath } from './platform.ts'
import type { Runner } from './runner.ts'
import { isSecretPath } from './secret-paths.ts'
import { type DocsKept, lastWords, type Store } from './store.ts'
import { inLine, withoutUnseen } from './vecdo-bot-lines.ts'
import { fileIn, type TaskFolder, type Workspaces } from './workspaces.ts'

// The documents of a project that finished work leaves behind, as the owner asked on 2026-12-31: agents had asked by
// themselves whether what they built goes into these, until they were told on 2026-12-26 to ask only what they cannot go
// on without. Now the user is asked once, where the work ends: which documents, what would go in, and yes, no or always
// for this project. It is a line under the last answer and nothing else: no question of `decide`, nothing in the Decision
// Box, no notification and no other state of the task, so that nothing waits for it.
//
// What a document has to say only the agent knows, which did the work and read it. So the agent names them in its status
// (`docs`), and the engine looks at what it named, because that is a text of an agent: only documents, only in the folders
// of the task, and only while the work is really there and not in them yet. Nothing is offered where the user said no, nor
// where nobody is asked: there it is part of the work, on the branch of the task, where all of it can be taken back.
//
// A yes begins a turn of Vecdo that does this and nothing else, so nobody takes it for words of the user (`LetDo.docs`).
// While that changes text alone, no check and no review follows it, as they asked. Because then nobody looks at it, the
// engine looks itself whether a password or a key got into it.

/** What people read as text, by its name. Never .txt alone, which is also requirements.txt and CMakeLists.txt. */
const DOCUMENT =
  /\.(?:md|mdx|markdown|rst|adoc|org)$|^(?:readme|change(?:log|s)|history|news|authors|contributing)(?:\.txt)?$/i
/** One that a site is built from, with code in it. */
const WITH_CODE = /\.mdx$/i
/** Outside the project for whoever reads it as a shell does, whatever is called so in it. */
const ELSEWHERE = /^[~$]/
const LONGEST_NAME = 160
const LONGEST_WHAT = 300

const nameOf = (file: string) => file.slice(file.lastIndexOf('/') + 1)

/** Whether a file of a task is a document, by its path in its folder. */
export const isDocument = (file: string): boolean => DOCUMENT.test(nameOf(file))
/** Whether it is text alone, which no check and no review has to look at. */
const isTextAlone = (file: string): boolean => isDocument(file) && !WITH_CODE.test(file)

/** What a turn changed itself in a folder of its task: without what came with a merge of another branch. */
export interface ChangedIn {
  folder: TaskFolder
  from: string
  to: string
  files: string[]
}

/** A document that an agent named: in which folder of the task, and its path there. */
interface Place {
  folder: TaskFolder
  file: string
}

const sameFolder = (one: TaskFolder, other: TaskFolder) => one.repository === other.repository

/**
 * What the agent of a chat does with the documents that its work leaves behind, by all that is known now. `null`: nothing
 * of it is said, because it only reads, has no project, or brings them up to date in this very turn.
 */
export function docsTold(store: Store, chatId: string | null, readOnly = false): DocsTold | null {
  if (chatId === null || readOnly || store.getBot().chatId === chatId) return null
  const { projectId } = store.getWorkspace(store.getChat(chatId).workspaceId)
  if (store.getProject(projectId).computer) return null
  const { no, doing } = store.docsKept(chatId)
  if (doing) return null
  const setting = store.docsOf(projectId)
  if (setting === 'never') return { how: 'never', why: 'setting' }
  if (no !== undefined) return { how: 'never', why: 'said' }
  if (setting === 'always') return { how: 'do', why: 'always' }
  // Nothing waits for them there, and it stays on the branch of the task.
  if (store.withoutAsking(chatId)) return { how: 'do', why: 'unasked' }
  return store.ledByBot(chatId) ? { how: 'do', why: 'led' } : { how: 'ask' }
}

/** What an agent named and what the engine found of it. */
type Named = Pick<DocsOffer, 'files' | 'what'>

/** What a turn has changed so far, asked only where it counts, because git looks at every file for it. */
type Changed = () => Promise<ChangedIn[] | null>

/** What is part of the work of an agent, and why nobody is asked. */
export type Due = Named & { why: 'always' | 'unasked' | 'led' }

/** What the end of a turn does with the offer of its chat: a new one, the one from before, or none. */
export type Found = Named | 'same' | null

export class DocsOffers {
  readonly #store: Store
  readonly #workspaces: Pick<Workspaces, 'folders' | 'changes' | 'fileAt' | 'tree'>
  readonly #runner: Pick<Runner, 'start'>

  constructor(parts: {
    store: Store
    workspaces: Pick<Workspaces, 'folders' | 'changes' | 'fileAt' | 'tree'>
    runner: Pick<Runner, 'start'>
  }) {
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#runner = parts.runner
  }

  // ---- What the user says ----

  /**
   * What the user says to the offer of a chat. The same answer once more changes nothing, and one to an offer that is not
   * there any more is refused, so that nobody lets something begin that they do not see.
   */
  answer({ id, answer, asked }: Params<'chat.docs'>): Chat {
    const kept = this.#store.docsKept(id)
    const chat = this.#store.getChat(id)
    if (kept.answered === asked) return chat
    const { offer } = kept
    if (!offer || offer.at !== asked || chat.docs?.at !== asked || !chat.lastTurn)
      throw new RequestError('invalid', 'These documents are not offered any more')
    const { files, what } = offer
    if (answer === 'no') return this.#store.setDocs(id, { no: Date.now(), answered: asked })
    const { accountId, model, effort } = this.#store.goesOnAs(chat.lastTurn)
    const letDo = { docs: files, what: inLine(what || docsNames(files), LONGEST_WHAT), asks: false }
    const text = docsWords(files, what)
    // Before it begins, because what its agent is told goes by this.
    this.#store.setDocs(id, { doing: { files, what }, answered: asked })
    try {
      const turn = { id: randomUUID(), chatId: id, accountId, model, effort, text }
      // They press it themselves, so it goes on with the account that worked there.
      this.#runner.start(turn, 'letDo', '', [], null, true, letDo, [], true)
    } catch (error) {
      this.#store.setDocs(id, kept)
      throw error
    }
    if (answer === 'always') this.#store.setDocsOf(this.#store.projectOf(id), 'always')
    return this.#store.getChat(id)
  }

  // ---- While a turn runs ----

  /** Whether the user let the agent of a chat bring documents up to date, and it has not ended that yet. */
  isDoing(chatId: string): boolean {
    return this.#store.docsKept(chatId).doing !== undefined
  }

  /**
   * What the agent of a turn only named although it is part of its work, like when the user handed everything over since it
   * began: it brings that up to date in the same turn. `null`: there is nothing to do.
   */
  async due(turn: Turn, changed: Changed, readOnly: boolean): Promise<Due | null> {
    const told = docsTold(this.#store, turn.chatId, readOnly)
    if (told?.how !== 'do') return null
    const found = await this.#named(turn, docsIn(lastWords(this.#store.readTurn(turn.id))), changed)
    return found && { ...found, why: told.why }
  }

  /** Whether a turn that the user let bring documents up to date changed text alone, so that nothing else looks at it. */
  async isText(chatId: string, changed: Changed): Promise<boolean> {
    const files = this.isDoing(chatId) ? ((await changed())?.flatMap((one) => one.files) ?? []) : []
    return files.length > 0 && files.every(isTextAlone)
  }

  /**
   * The documents in which a turn wrote something that looks like a password or a key, as the user reads their names.
   * Only where its agent writes documents for the user without asking what: nobody else may have looked at them.
   */
  async secretsIn({ chatId }: Turn, changed: Changed, readOnly: boolean): Promise<string[]> {
    if (!this.isDoing(chatId) && docsTold(this.#store, chatId, readOnly)?.how !== 'do') return []
    const { workspaceId } = this.#store.getChat(chatId)
    const found: string[] = []
    for (const { folder, from, to, files } of (await changed()) ?? []) {
      for (const file of files.filter(isDocument)) {
        const read = (tree: string) => this.#workspaces.fileAt(workspaceId, tree, file, folder.repository)
        const [before, now] = await Promise.all([read(from), read(to)])
        // What was there before the turn is not of its agent.
        const known = new Set((before ?? '').split('\n'))
        const added = (now ?? '').split('\n').filter((line) => !known.has(line))
        if (hideSecrets(added.join('\n')).kinds.length > 0) found.push(fileIn(folder, file))
      }
    }
    return found
  }

  // ---- Where the work ends ----

  /** What the last answer of a turn offers, once the engine has looked at it. Before the turn ends, because it waits. */
  async finds(turn: Turn, changed: Changed, readOnly: boolean): Promise<Found> {
    if (docsTold(this.#store, turn.chatId, readOnly)?.how !== 'ask') return null
    const answer = lastWords(this.#store.readTurn(turn.id))
    const named = docsIn(answer)
    if (named) return this.#named(turn, named, changed)
    // A word like "all right" says nothing of the documents: when the turn changed nothing either, all is as it was.
    if (lastStatusJson(answer ?? '') !== null || !this.#store.docsKept(turn.chatId).offer) return null
    return (await changed())?.length === 0 ? 'same' : null
  }

  /** The turn ends now as finished, with what `finds` gave. */
  ends({ chatId }: Turn, found: Found): void {
    const kept = this.#store.docsKept(chatId)
    if (found === 'same' || (!found && !kept.offer && !kept.doing)) return
    const { answered, no } = kept
    this.#store.setDocs(chatId, { ...(found ? { offer: { ...found, at: this.#after(kept) } } : {}), answered, no })
  }

  /** The time of an offer is its name, so it is never that of one that was answered. */
  #after({ offer, answered }: DocsKept): number {
    return Math.max(Date.now(), (offer?.at ?? 0) + 1, (answered ?? 0) + 1)
  }

  /** Of what an agent named, what may be offered: the documents that are really behind. */
  async #named({ chatId }: Turn, named: NamedDocs | null, changed: Changed): Promise<Named | null> {
    if (!named) return null
    const { workspaceId } = this.#store.getChat(chatId)
    const folders = this.#workspaces.folders(workspaceId)
    const places = named.files.flatMap((file) => placeOf(folders, file) ?? [])
    if (places.length === 0) return null
    const inTurn = await changed()
    const inTask = await this.#ofTask(workspaceId, folders)
    // Work that only wrote documents, or changed nothing, leaves none behind.
    if (!inTask.some(({ file }) => !isDocument(file))) return null
    const didWork = inTurn?.some(({ files }) => files.some((file) => !isDocument(file))) ?? false
    const files: string[] = []
    for (const { folder, file } of places) {
      const isHere = ({ folder: other }: { folder: TaskFolder }) => sameFolder(other, folder)
      const wrote = inTurn?.some((one) => isHere(one) && one.files.includes(file))
      // After a turn that changed no more than text, what the task wrote there before counts too.
      const isIn = wrote || (!didWork && inTask.some((one) => isHere(one) && one.file === file))
      if (isIn || (await this.#isIgnored(workspaceId, { folder, file }))) continue
      const name = fileIn(folder, file)
      if (!files.includes(name)) files.push(name)
    }
    if (files.length === 0) return null
    const what = inLine(withoutUnseen(this.#store.quoted(chatId, named.what)), LONGEST_WHAT)
    return { files, what }
  }

  /** What the task has changed since it began, in all of its folders, also what is not committed. */
  async #ofTask(workspaceId: string, folders: TaskFolder[]): Promise<Place[]> {
    const all = await Promise.all(
      folders.map(async (folder) => {
        const { files } = await this.#workspaces.changes(workspaceId, folder.repository ?? undefined)
        return files.map(({ path }) => ({ folder, file: path }))
      }),
    )
    return all.flat()
  }

  /** Whether git leaves out a file that is there, like what a build writes: no commit would have it. */
  async #isIgnored(workspaceId: string, { folder, file }: Place): Promise<boolean> {
    if (!lstatSync(join(folder.path, file), { throwIfNoEntry: false })) return false
    const tree = await this.#workspaces.tree(workspaceId, folder.repository)
    return (await this.#workspaces.fileAt(workspaceId, tree, file, folder.repository)) === null
  }
}

/**
 * Where a document is that an agent named: in a folder of its task, by its path from there, by its whole path, or with the
 * name of another repository in front. `null` for all that is no document of the project: what is hidden or outside, what
 * comes with a package, a file with secrets, and what a link leads to.
 */
export function placeOf(folders: readonly TaskFolder[], named: string): Place | null {
  if (named.length > LONGEST_NAME || withoutUnseen(named) !== named || /[\n\t]/.test(named)) return null
  if (ELSEWHERE.test(named)) return null
  const [own] = folders
  if (!own) return null
  const [first = '', ...rest] = named.split('/')
  const other = folders.find(({ repository, name }) => repository !== null && name === first)
  const isOther = other && rest.length > 0 && !lstatSync(join(own.path, first), { throwIfNoEntry: false })
  const [start, path] = isOther ? [other.path, rest.join('/')] : [own.path, named]
  const whole = isAbsolute(path) ? resolve(path) : resolve(start, path)
  for (const folder of folders) {
    // By the name that Vecdo has for it, or by its real one, as a shell in it says it.
    const at = [folder.path, realPath(folder.path)].find((one) => whole !== one && isInside(one, whole))
    if (at === undefined) continue
    const parts = relative(at, whole).split(sep)
    const file = parts.join('/')
    if (parts.some((part) => part.startsWith('.') || part === 'node_modules') || !isDocument(file)) return null
    return isSecretPath(whole) || leadsAway(folder.path, parts) ? null : { folder, file }
  }
  return null
}

/** Whether something on the way to a file, or the file itself, is a link or no file. */
function leadsAway(folder: string, parts: readonly string[]): boolean {
  let path = realPath(folder)
  for (const [n, part] of parts.entries()) {
    path = join(path, part)
    const there = lstatSync(path, { throwIfNoEntry: false })
    // A document that is not there yet can be written.
    if (!there) return false
    if (n === parts.length - 1 ? !there.isFile() : !there.isDirectory()) return true
  }
  return false
}
