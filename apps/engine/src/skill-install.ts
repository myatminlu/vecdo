import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { open, stat, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { type FoundSkill, RequestError, type SkillOrigin, type SkillSource } from '@vecdo/protocol'
import { copyAsAgent, copyFolder, type Most, notPlainFolder, readFileItself, removeItself } from './as-agent.ts'
import { type Guard, gitProgram, hooksOff } from './guard.ts'
import { renameInto, renameOver } from './own-files.ts'
import { linkFolder, linkTargetOf, samePath, sshCommand } from './platform.ts'
import { execFile } from './processes.ts'
import { frontMatter } from './skills.ts'
import type { Store } from './store.ts'

// Adding skills, as the owner chose on 2026-12-10 (5A–8A): into ~/.agents/skills for every project by default, the
// folder that `npx skills` uses too, with its list, so that both can update them. A folder of the user is linked, a
// repository is cloned, a .skill or .zip file is unpacked, and a skill can be written in Vecdo.

/** What a .skill or .zip may hold at most, unpacked, so that a file cannot fill the disk. */
const MAX_UNPACKED = 20 * 1024 * 1024
const MAX_FILES = 2_000
/** The same for a folder that an agent named: its files and folders, and their bytes. */
const OF_AN_AGENT = { files: MAX_FILES, bytes: MAX_UNPACKED }
const ANY = { files: Number.MAX_SAFE_INTEGER, bytes: Number.MAX_SAFE_INTEGER }
/** How deep skills are looked for in a repository or folder, and how much of a SKILL.md is shown before it is added. */
const MAX_DEPTH = 5
const PREVIEW = 4_000
/** As much of a SKILL.md as is read for its name, its description and its preview. */
export const SKILL_BYTES = 64 * 1024
const CLONE_TIMEOUT_MS = 120_000
/** The version of the list of `npx skills` that Vecdo writes, and how its lock is taken, like `npx skills` does. */
const LOCK_VERSION = 3
const LOCK_WAIT_MS = 10_000
const STALE_LOCK_MS = 5_000

/** What `skill.look` found, kept until the skills are added. */
interface Looked {
  root: string
  kind: 'git' | 'folder' | 'file'
  /** Like "github.com/vercel/ai", a folder or the name of a file. */
  from: string
  /** For a repository: how `npx skills` names it, and the commit. */
  git: { source: string; type: 'github' | 'git'; url: string; ref: string | null; commit: string } | null
  /** The folder of each skill that was found, by its name. */
  folders: Map<string, string>
}

/** What Vecdo remembers of a skill it added, by its folder. Those of a repository are in the list of `npx skills` too. */
export interface StoredOrigin {
  kind: SkillOrigin['kind']
  from: string
  addedAt: number
}

/** An entry of the list of `npx skills`, as far as Vecdo reads and writes it. */
interface LockEntry {
  source: string
  sourceType: string
  sourceUrl?: string
  ref?: string
  commit?: string
  skillPath?: string
  skillFolderHash?: string
  installedAt?: string
  updatedAt?: string
  [other: string]: unknown
}

export class SkillInstaller {
  readonly #guard: Guard | null
  readonly #haveGit: () => Promise<void>
  readonly #user: string | null
  readonly #lock: string | null
  readonly #staging: string
  readonly #store: Store
  readonly #looked = new Map<string, Looked>()
  /** The copies that `stage` made of folders of agents, by their id. */
  readonly #staged = new Set<string>()

  /**
   * `user`: the folder of skills for every project, usually `~/.agents/skills`, whose parent has the list of
   * `npx skills`. `staging`: where repositories are cloned and files unpacked before they are added.
   */
  constructor({
    user,
    staging,
    store,
    guard = null,
    haveGit = async () => {},
  }: {
    user: string | null
    staging: string
    store: Store
    /** Waits until this computer has a git, which Vecdo may have to get first, and fails with why there is none. */
    haveGit?: () => Promise<void>
    /** The data guard of this computer, in which a folder that an agent named is copied. */
    guard?: Guard | null
  }) {
    this.#guard = guard
    this.#haveGit = haveGit
    this.#user = user
    this.#lock = user ? join(dirname(user), '.skill-lock.json') : null
    this.#staging = staging
    this.#store = store
  }

  /** Where the skills go: the folder for every project, or `.agents/skills` of the repository of a project. */
  folderFor(projectId?: string): string {
    if (projectId) return join(this.#store.getProject(projectId).path, '.agents', 'skills')
    if (!this.#user) throw new RequestError('invalid', 'There is no folder for the skills of every project')
    return this.#user
  }

  /**
   * A copy of a folder that an agent named, made in the data guard before anything of it is read (see as-agent.ts): what
   * the agent itself may not read is not in it, nor its links, and what the user says yes to afterwards is this copy,
   * whatever the agent does with its folder meanwhile. Gives the folder of the copy, which `unstage` removes.
   */
  async stage(id: string, folder: string): Promise<string> {
    const root = join(this.#staging, basename(id))
    const copy = join(root, 'skill')
    const refused = async (why: string, code: 'not_found' | 'invalid' = 'invalid') => {
      await this.unstage(id)
      return new RequestError(code, why)
    }
    try {
      // Folders of the engine's own, made now: one that something put there before, like a link, is not used.
      this.#ownStaging()
      mkdirSync(root, { mode: 0o700 })
    } catch {
      throw await refused(`The skill in ${folder} could not be copied`)
    }
    const how = await copyAsAgent(this.#guard, 'folder', folder, copy, root, OF_AN_AGENT)
    if (how === 'missing') throw await refused(`There is no folder ${folder}`, 'not_found')
    if (how === 'closed')
      throw await refused(`The skill in ${folder} could not be copied: agents may not read all of it`)
    if (how === 'large') throw await refused(`The skill in ${folder} could not be copied: ${TOO_LARGE}`)
    if (how !== 'copied') throw await refused(`The skill in ${folder} could not be copied`)
    const why = this.#notStaged(id)
    if (why) throw await refused(`The skill in ${folder} could not be copied: ${why}`)
    this.#staged.add(id)
    return copy
  }

  /**
   * Looks again at the copy that `stage` made, before it is read or added outside the guard, also after the answer of
   * the user, which may take long: it has to be a folder itself where the engine made it, with nothing in it but
   * folders and files. When the folder of the agent became a link while it was copied, the copy would be a link, and a
   * link in the copy would lead to what the agent may not read.
   */
  checkStaged(id: string): void {
    const why = this.#notStaged(id)
    if (why) throw new RequestError('invalid', `The copy of the skill is not as it was made: ${why}`)
  }

  #notStaged(id: string): string | null {
    return this.#notOwn(join(this.#staging, basename(id), 'skill'), this.#staging, OF_AN_AGENT)
  }

  /**
   * One number for all that the copy that `stage` made has in it, the names of its files and what they say: the same
   * folder gives the same one again, and one that changed another.
   */
  digestOf(id: string): string {
    this.checkStaged(id)
    const copy = join(this.#staging, basename(id), 'skill')
    const files = readdirSync(copy, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(copy, join(entry.parentPath, entry.name)))
    const digest = createHash('sha256')
    for (const file of files.toSorted()) {
      const said = readFileSync(join(copy, file))
      // With its length, so that no two folders run into the same text.
      digest.update(JSON.stringify([file.split(sep), said.length])).update(said)
    }
    return digest.digest('hex')
  }

  /**
   * Why a copy that the engine made in `folder` is not one to read or to move to its place, `null` when it is: a folder
   * itself, with only folders and files in it, where the engine made it, by where it really is: no folder on the way to
   * it is a link.
   */
  #notOwn(copy: string, folder: string, most: Required<Most>): string | null {
    const why = notPlainFolder(copy, most)
    if (why) return why
    try {
      const real = join(realpathSync(folder), relative(folder, copy))
      return lstatSync(folder).isDirectory() && realpathSync(copy) === real ? null : 'it is not where it was made'
    } catch {
      return 'it is not there'
    }
  }

  /**
   * The folder of the copies, made when it is not there. It is the engine's own: a link in its place, which something
   * may have put where no folder was yet, is not used.
   */
  #ownStaging(): string {
    try {
      mkdirSync(this.#staging, { recursive: true, mode: 0o700 })
      if (lstatSync(this.#staging).isDirectory()) return this.#staging
    } catch {
      // Like a link to nothing: said below.
    }
    throw new RequestError(
      'invalid',
      'Vecdo cannot use its folder for copies of skills: something else is in its place',
    )
  }

  /** Removes the copy that `stage` made, and what was looked at of it. It never fails, whatever is in the copy. */
  async unstage(id: string): Promise<void> {
    this.#looked.delete(id)
    this.#staged.delete(id)
    await removeItself(join(this.#staging, basename(id)))
  }

  /**
   * Removes what was copied, cloned or unpacked to be looked at before the engine last ended, like the copy of a skill
   * whose question still waited: nothing of it is used again. A link in the place of the folder goes too, and the
   * folder is made anew, so that nothing else is put in its place later. It never fails: what cannot be removed stays,
   * unused, and the engine starts.
   */
  async forgetStaged(): Promise<void> {
    await removeItself(this.#staging)
    try {
      this.#ownStaging()
    } catch (error) {
      console.error(error instanceof Error ? error.message : error)
    }
  }

  /** Looks for skills in a repository, a folder or a file. The same `id` gives what was found before. */
  async look(
    id: string,
    source: SkillSource,
    projectId?: string,
  ): Promise<{ id: string; from: string; commit: string | null; skills: FoundSkill[] }> {
    let looked = this.#looked.get(id)
    if (!looked) {
      looked =
        'git' in source
          ? await this.#clone(id, source.git)
          : 'folder' in source
            ? folderOf(source.folder)
            : this.#unpack(id, source.file)
      this.#looked.set(id, looked)
    }
    const into = this.folderFor(projectId)
    const skills = [...looked.folders].map(([name, folder]) => {
      const path = join(looked.root, folder)
      const text = readFileItself(join(path, 'SKILL.md'), { links: true, most: SKILL_BYTES }) ?? ''
      return {
        ...{ name, description: frontMatter(text).description, folder, files: countFiles(path) },
        ...{
          preview: text.slice(0, PREVIEW),
          taken: existsSync(join(into, installName(name))) || isLink(join(into, installName(name))),
        },
      }
    })
    return { id, from: looked.from, commit: looked.git?.commit ?? null, skills }
  }

  /**
   * Adds skills that `look` found. A folder of the user is linked unless `copy`; the others are copied. Those of a
   * repository are noted in the list of `npx skills` when they are for every project. Gives their folders.
   */
  async add(id: string, names: string[], projectId?: string, copy = false): Promise<string[]> {
    const looked = this.#looked.get(id)
    if (!looked) throw new RequestError('not_found', 'Look for the skills again: Vecdo was started again meanwhile')
    const into = this.folderFor(projectId)
    folderItself(into)
    // A folder of an agent is at most as large when it is added as when it was copied to be looked at.
    const most = this.#staged.has(id) ? OF_AN_AGENT : ANY
    const added: string[] = []
    for (const name of names) {
      const folder = looked.folders.get(name)
      if (folder === undefined) throw new RequestError('invalid', `There is no skill "${name}" in ${looked.from}`)
      const source = join(looked.root, folder)
      const target = join(into, installName(name))
      const recorded = this.#store.skillOrigins()[target]
      // The same again, like a second click, adds nothing twice.
      if (existsSync(target) || isLink(target)) {
        if (recorded?.from === looked.from || (isLink(target) && samePath(linkTargetOf(target), source))) {
          added.push(target)
          continue
        }
        throw new RequestError('invalid', `There is a skill "${name}" already in ${shortHome(into)}`)
      }
      if (looked.kind === 'folder' && !copy) linkFolder(source, target)
      else await this.#put(source, target, most)
      this.#store.noteSkillOrigin(target, { kind: looked.kind, from: looked.from, addedAt: Date.now() })
      if (looked.git && !projectId)
        await this.#note(installName(name), looked.git, folder, await treeHash(looked.root, folder))
      added.push(target)
    }
    return added
  }

  /** A new skill, written in Vecdo: its SKILL.md with the name and when agents use it, and what they do then. */
  write(name: string, description: string, body: string, projectId?: string): string {
    const into = this.folderFor(projectId)
    const target = join(into, name)
    const text = `---\nname: ${name}\ndescription: ${yamlText(description)}\n---\n\n${body.trim()}\n`
    if (existsSync(target) || isLink(target)) {
      // Written already, like a second click: nothing more to do.
      if (readFileItself(join(target, 'SKILL.md'), { links: true, most: SKILL_BYTES }) === text) return target
      throw new RequestError('invalid', `There is a skill "${name}" already in ${shortHome(into)}`)
    }
    folderItself(into)
    // A new folder and a new file: never into what something put in their place meanwhile, like a link.
    mkdirSync(target)
    writeFileSync(join(target, 'SKILL.md'), text, { flag: 'wx' })
    this.#store.noteSkillOrigin(target, { kind: 'written', from: 'Vecdo', addedAt: Date.now() })
    return target
  }

  /** A skill that an agent wrote in its workspace, which the user let it add: it says so, not the folder it came from. */
  noteWritten(path: string, by: string): void {
    this.#store.noteSkillOrigin(path, { kind: 'written', from: by, addedAt: Date.now() })
  }

  /** The whole SKILL.md and the files of a skill of the user, of a project, of Vecdo or of another agent. */
  read(path: string): { text: string; files: string[] } {
    const file = join(path, 'SKILL.md')
    if (!existsSync(file)) throw new RequestError('not_found', `There is no SKILL.md in ${shortHome(path)}`)
    return { text: readFileSync(file, 'utf8'), files: filesOf(path).slice(0, 200) }
  }

  /** Takes a skill of the user or of a project away, and out of the list of `npx skills`. A link goes, not its folder. */
  async remove(path: string): Promise<void> {
    const place = this.#ownPlace(path)
    if (isLink(path)) rmSync(path)
    else if (!(await removeItself(path))) throw new RequestError('invalid', `${shortHome(path)} could not be removed`)
    this.#store.noteSkillOrigin(path, null)
    if (place === this.#user) await this.#forget(basename(path))
  }

  /** The newest version of a skill from its repository, when it has changed there. */
  async update(path: string): Promise<boolean> {
    const place = this.#ownPlace(path)
    const entry = place === this.#user ? this.#entries()[basename(path)] : undefined
    if (!entry?.sourceUrl || !entry.skillPath)
      throw new RequestError('invalid', 'Only a skill from a repository can be updated')
    const clone = await this.#clone(crypto.randomUUID(), entry.sourceUrl, entry.ref ?? null)
    const folder = dirname(entry.skillPath) === '.' ? '' : dirname(entry.skillPath)
    const hash = await treeHash(clone.root, folder)
    try {
      if (hash && hash === entry.skillFolderHash) return false
      if (!existsSync(join(clone.root, folder, 'SKILL.md')))
        throw new RequestError('not_found', `The repository has no skill at ${entry.skillPath} any more`)
      folderItself(place)
      await this.#put(join(clone.root, folder), path, ANY, true)
      await this.#note(basename(path), { ...entryGit(entry), commit: clone.git?.commit ?? '' }, folder, hash)
      return true
    } finally {
      await removeItself(clone.root)
    }
  }

  /**
   * Puts a copy of a folder in the place of a skill, and never writes through a link on the way. The copy is made where
   * nothing else writes, in the folder of the engine's own copies, looked at, and then moved to its place as a whole:
   * moving replaces nothing but an empty folder and fails otherwise, while copying file by file into the place itself
   * would write into whatever an agent put there meanwhile, like a link to a file from which the shell of the user
   * starts programs. On another disk than the engine's, where nothing can be moved from it, the copy is made next to
   * its place, under a name that nobody knows before. With `replace`, the skill that is there gives way to the new one:
   * it waits next to its place, comes back when the new one cannot take its place, and goes only when the new one has.
   * When something took its place in that moment, so that it cannot come back, it stays where it waits and the user
   * hears where: a skill of the user is never lost to an update.
   */
  async #put(source: string, target: string, most: Required<Most>, replace = false): Promise<void> {
    const name = basename(target)
    const into = dirname(target)
    const failed = (why: string) =>
      new RequestError('invalid', `The skill ${name} could not be ${replace ? 'updated' : 'added'}: ${why}`)
    const root = join(this.#ownStaging(), `put-${randomUUID()}`)
    mkdirSync(root, { mode: 0o700 })
    const near = sameDisk(root, into) ? null : join(into, `.${name}.new-${randomUUID()}`)
    const fresh = near ?? join(root, 'skill')
    // Next to its place, on its own disk and under a name that nobody knows before, and never in the folder of the
    // engine's copies: what is removed there, like when the engine starts, is never the only one of a skill of the user.
    const aside = join(into, `.${name}.old-${randomUUID()}`)
    try {
      const how = await copyFolder(source, fresh, most)
      if (how === 'large') throw failed(TOO_LARGE)
      if (how !== 'copied') throw failed('Vecdo could not copy all of it')
      const why = this.#notOwn(fresh, near ? into : this.#staging, most)
      if (why) throw failed(why)
      let moved = false
      try {
        if (replace) {
          renameInto(target, aside)
          moved = true
        }
        renameInto(fresh, target)
      } catch (error) {
        console.error(`The skill ${name} could not be moved to ${target}`, error)
        // The skill that was there comes back. Only when something took its place in that moment, it cannot: then it
        // stays where it waits, and nothing here removes it.
        let back = true
        if (moved) {
          try {
            renameInto(aside, target)
          } catch (again) {
            back = false
            console.error(`The skill ${name} that was there is kept in ${aside}: it could not come back`, again)
          }
        }
        throw failed(
          !back
            ? `something else took its place in ${shortHome(into)} while it was updated. The skill that was there is kept in ${shortHome(aside)}: remove what took its place, and give that folder the name ${name} again.`
            : (error as NodeJS.ErrnoException).code === 'EXDEV'
              ? `Vecdo could not move it into ${shortHome(into)}`
              : `something else is in its place in ${shortHome(into)}`,
        )
      }
      // Only now that the new one is in its place, the one before goes.
      if (moved) await removeItself(aside)
    } finally {
      await removeItself(root)
      if (near) await removeItself(near)
    }
  }

  /**
   * Where a skill of the user or of a project came from: the list of `npx skills`, what Vecdo remembers, or the folder a
   * link leads to. `null` when nothing says it.
   */
  originOf(path: string, scope: 'user' | 'project'): SkillOrigin | null {
    const recorded = this.#store.skillOrigins()[path] as StoredOrigin | undefined
    const entry =
      scope === 'user' && path.startsWith(`${this.#user}${sep}`) ? this.#entries()[basename(path)] : undefined
    if (entry?.sourceUrl || entry?.source) {
      const folder = entry.skillPath ? dirname(entry.skillPath) : null
      return {
        ...{ kind: 'git', from: hostPath(entry.sourceUrl ?? entry.source), path: folder === '.' ? null : folder },
        ...{ commit: entry.commit ?? null, addedAt: timeOf(entry.installedAt), updatedAt: timeOf(entry.updatedAt) },
        by: recorded ? 'vecdo' : 'npx',
      }
    }
    if (isLink(path)) {
      const target = linkTargetOf(path)
      return {
        kind: 'folder',
        from: shortHome(target),
        path: null,
        commit: null,
        addedAt: recorded?.addedAt ?? null,
        updatedAt: null,
        by: recorded ? 'vecdo' : null,
      }
    }
    if (!recorded) return null
    return {
      kind: recorded.kind,
      from: recorded.from,
      path: null,
      commit: null,
      addedAt: recorded.addedAt,
      updatedAt: null,
      by: 'vecdo',
    }
  }

  /** The place of a skill of the user or of a project. Others, like Vecdo's own, are never changed. */
  #ownPlace(path: string): string {
    const resolved = resolve(path)
    const places = [this.#user, ...this.#store.listProjects().map((project) => join(project.path, '.agents', 'skills'))]
    const place = places.find((each) => each !== null && dirname(resolved) === each)
    if (!place || !(existsSync(resolved) || isLink(resolved)))
      throw new RequestError(
        'invalid',
        'Only a skill of yours or of a project can be changed here. Turn the others off.',
      )
    return place
  }

  async #clone(id: string, source: string, ref: string | null = null): Promise<Looked> {
    const git = gitSource(source, ref)
    await this.#haveGit()
    const root = join(this.#ownStaging(), id)
    rmSync(root, { recursive: true, force: true })
    const args = [
      // A skill is copied as its repository has it, also where git would change its line ends, like on Windows, and
      // without the files of git's template folder, which an agent may have changed (C8, see `UNGUARDED_GIT`).
      ...['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.autocrlf=false'],
      ...['-c', 'init.templateDir=', ...hooksOff(null)],
      ...['clone', '--depth', '1', '--quiet', ...(git.ref ? ['--branch', git.ref] : []), '--', git.url, root],
    ]
    await runGit(args, this.#staging).catch((error: Error) => {
      throw new RequestError('not_found', `${git.from} could not be cloned: ${error.message.split('\n')[0]}`)
    })
    const commit = (await runGit(['rev-parse', 'HEAD'], root)).trim()
    const found = skillFolders(join(root, git.sub ?? ''))
    const folders = new Map([...found].map(([name, folder]) => [name, posix.join(git.sub ?? '', folder)]))
    if (folders.size === 0) throw new RequestError('not_found', `There is no SKILL.md in ${git.from}`)
    const type = git.github ? ('github' as const) : ('git' as const)
    return {
      ...{ root, kind: 'git', from: git.from, folders },
      git: { source: git.github ?? git.url, type, url: git.url, ref: git.ref, commit },
    }
  }

  /** A .skill or .zip file, unpacked into the staging folder after checks. */
  #unpack(id: string, file: string): Looked {
    if (!isAbsolute(file) || !existsSync(file)) throw new RequestError('not_found', `There is no file ${file}`)
    if (!['.skill', '.zip'].includes(extname(file).toLowerCase()))
      throw new RequestError('invalid', 'Give a .skill or .zip file')
    const root = join(this.#ownStaging(), id)
    rmSync(root, { recursive: true, force: true })
    mkdirSync(root, { recursive: true })
    unzip(readFileSync(file), root)
    const folders = skillFolders(root)
    if (folders.size === 0) throw new RequestError('not_found', `There is no SKILL.md in ${basename(file)}`)
    return { root, kind: 'file', from: basename(file), git: null, folders }
  }

  /** The list of `npx skills`, as far as it has entries. */
  #entries(): Record<string, LockEntry> {
    if (!this.#lock || !existsSync(this.#lock)) return {}
    try {
      const lock = JSON.parse(readFileSync(this.#lock, 'utf8'))
      return lock && typeof lock.skills === 'object' && lock.skills ? lock.skills : {}
    } catch {
      return {}
    }
  }

  /** Notes a skill of a repository in the list of `npx skills`, as it would, so that both can update it. */
  async #note(name: string, git: NonNullable<Looked['git']>, folder: string, hash: string | null): Promise<void> {
    await this.#changeLock((skills) => {
      const now = new Date().toISOString()
      skills[name] = {
        ...{ source: git.source, sourceType: git.type, sourceUrl: git.url, ...(git.ref ? { ref: git.ref } : {}) },
        ...{ commit: git.commit, skillPath: folder ? `${folder}/SKILL.md` : 'SKILL.md', skillFolderHash: hash ?? '' },
        ...{ installedAt: skills[name]?.installedAt ?? now, updatedAt: now },
      }
    })
  }

  async #forget(name: string): Promise<void> {
    if (!(name in this.#entries())) return
    await this.#changeLock((skills) => {
      delete skills[name]
    })
  }

  /** Changes the list of `npx skills` under its own lock, like it does, and only a list of a version Vecdo knows. */
  async #changeLock(change: (skills: Record<string, LockEntry>) => void): Promise<void> {
    const path = this.#lock
    if (!path) return
    const mutex = `${path}.lock`
    const deadline = Date.now() + LOCK_WAIT_MS
    for (;;) {
      try {
        await (await open(mutex, 'wx')).close()
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        const held = await stat(mutex).catch(() => null)
        if (held && Date.now() - held.mtimeMs > STALE_LOCK_MS) {
          await unlink(mutex).catch(() => {})
          continue
        }
        if (Date.now() > deadline)
          throw new RequestError('busy', 'npx skills is changing its list of skills; try again')
        await new Promise((done) => setTimeout(done, 10 + Math.floor(Math.random() * 15)))
      }
    }
    try {
      const lock = existsSync(path)
        ? JSON.parse(readFileSync(path, 'utf8'))
        : { version: LOCK_VERSION, skills: {}, dismissed: {} }
      if (lock.version !== LOCK_VERSION) return // a list of another version is the business of npx skills
      lock.skills ??= {}
      change(lock.skills)
      // A new file under a name that nobody knows before, and moved into place: never written through a link that
      // something put where the list or its new version goes.
      const fresh = `${path}.vecdo-${randomUUID()}`
      try {
        writeFileSync(fresh, `${JSON.stringify(lock, null, 2)}\n`, { flag: 'wx' })
        renameOver(fresh, path)
      } catch (error) {
        await unlink(fresh).catch(() => {})
        throw error
      }
    } finally {
      await unlink(mutex).catch(() => {})
    }
  }
}

const TOO_LARGE = `it is too large for a skill, which has at most ${MAX_FILES} files and folders and 20 MB`

/**
 * The folder where skills go, made when it is not there, as a folder itself, like the one above it, `.agents`. Where
 * nothing is yet, an agent can put a link, to make the engine write a skill into a folder that is closed to agents, like
 * one from which the shell of the user loads its plugins. So Vecdo adds nothing through a link there, also not through
 * one of the user's own, which it cannot tell from the other, and says why, as the owner decided on 2026-12-11. The
 * links that other agents have to a skill in this folder, like `npx skills` makes them, are not touched by that.
 */
function folderItself(into: string): void {
  const above = dirname(into)
  mkdirSync(dirname(above), { recursive: true })
  for (const folder of [above, into]) {
    try {
      mkdirSync(folder)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    const kind = lstatSync(folder)
    if (kind.isDirectory()) continue
    throw new RequestError(
      'invalid',
      kind.isSymbolicLink()
        ? `${shortHome(folder)} is a link. Vecdo adds skills only into a folder itself, because a link can lead anywhere on this computer: make it a folder, or add the skill by hand where the link leads.`
        : `${shortHome(folder)} is no folder`,
    )
  }
}

/** Whether two folders are on the same disk, so that a folder can be moved from one to the other as a whole. */
function sameDisk(one: string, other: string): boolean {
  try {
    return statSync(one).dev === statSync(other).dev
  } catch {
    return false
  }
}

/** A folder of the user: one skill when it has a SKILL.md, else the skills in its folders. */
function folderOf(folder: string): Looked {
  if (!isAbsolute(folder) || !statSync(folder, { throwIfNoEntry: false })?.isDirectory())
    throw new RequestError('not_found', `There is no folder ${folder}`)
  const root = realpathSync(folder)
  const folders = skillFolders(root)
  if (folders.size === 0) throw new RequestError('not_found', `There is no SKILL.md in ${shortHome(folder)}`)
  return { root, kind: 'folder', from: shortHome(root), git: null, folders }
}

/**
 * The folders with a SKILL.md, by the name of their skill, like `npx skills` finds them: the top, or the folders below,
 * also hidden ones like `skills/.curated`, but not inside a skill, `.git` or `node_modules`.
 */
export function skillFolders(root: string): Map<string, string> {
  const found = new Map<string, string>()
  const walk = (folder: string, depth: number) => {
    if (existsSync(join(folder, 'SKILL.md'))) {
      // Never from a pipe, which would hold the engine up for good.
      const name = frontMatter(readFileItself(join(folder, 'SKILL.md'), { links: true }) ?? '').name || basename(folder)
      // With "/" on every system, like git and the list of `npx skills` write a folder of a repository.
      if (!found.has(name)) found.set(name, relative(root, folder).split(sep).join('/') || '.')
      return
    }
    if (depth >= MAX_DEPTH) return
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === '.git' || entry.name === 'node_modules') continue
      walk(join(folder, entry.name), depth + 1)
    }
  }
  if (statSync(root, { throwIfNoEntry: false })?.isDirectory()) walk(root, 0)
  return found
}

/**
 * Where a repository is: `owner/repo` of GitHub, an address of GitHub with `/tree/<branch>/<folder>`, or any address
 * git can clone.
 */
export function gitSource(
  source: string,
  ref: string | null = null,
): { url: string; from: string; github: string | null; ref: string | null; sub: string | null } {
  const text = source.trim()
  const short = /^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(text)
  if (short)
    return {
      url: `https://github.com/${short[1]}/${short[2]}.git`,
      from: `github.com/${short[1]}/${short[2]}`,
      github: `${short[1]}/${short[2]}`,
      ref,
      sub: null,
    }
  const github = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^/]+)(?:\/(.+?))?)?\/?$/.exec(
    text,
  )
  if (github) {
    const [, owner, repo, branch, sub] = github
    return {
      url: `https://github.com/${owner}/${repo}.git`,
      from: `github.com/${owner}/${repo}`,
      github: `${owner}/${repo}`,
      ref: ref ?? branch ?? null,
      sub: sub ?? null,
    }
  }
  if (/^(https?:\/\/|git@|ssh:\/\/|file:\/\/)/.test(text))
    return { url: text, from: hostPath(text), github: null, ref, sub: null }
  throw new RequestError('invalid', 'Give owner/repo of GitHub, or the address of a repository')
}

/** Like "github.com/vercel/ai", for an address of a repository. */
export function hostPath(url: string): string {
  const ssh = /^git@([^:]+):(.+?)(?:\.git)?$/.exec(url)
  if (ssh) return `${ssh[1]}/${ssh[2]}`
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'file:') return shortHome(parsed.pathname)
    return `${parsed.host}${parsed.pathname.replace(/\.git$/, '').replace(/\/$/, '')}`
  } catch {
    return /^[\w.-]+\/[\w.-]+$/.test(url) ? `github.com/${url}` : url
  }
}

const entryGit = (entry: LockEntry): NonNullable<Looked['git']> => ({
  source: entry.source,
  type: entry.sourceType === 'github' ? 'github' : 'git',
  url: entry.sourceUrl ?? '',
  ref: entry.ref ?? null,
  commit: entry.commit ?? '',
})

/** The hash of git for the folder of a skill, which `npx skills` compares to see whether it changed. */
async function treeHash(root: string, folder: string): Promise<string | null> {
  const spec = folder && folder !== '.' ? `HEAD:${folder}` : 'HEAD^{tree}'
  return (await runGit(['rev-parse', spec], root).catch(() => '')).trim() || null
}

/**
 * Unpacks a zip file into a folder, like a .skill file of Claude. Refuses what could reach outside it or fill the disk:
 * absolute paths, "..", links, encryption, ZIP64 and more than 20 MB or 2000 files unpacked.
 */
export function unzip(data: Buffer, into: string): void {
  const bad = (why: string) => new RequestError('invalid', `This is not a skill file Vecdo can open: ${why}`)
  let end = -1
  for (let at = data.length - 22; at >= Math.max(0, data.length - 65_557); at--) {
    if (data.readUInt32LE(at) === 0x06054b50) {
      end = at
      break
    }
  }
  if (end < 0) throw bad('it is no zip file')
  const count = data.readUInt16LE(end + 10)
  if (count > MAX_FILES) throw bad(`it has more than ${MAX_FILES} files`)
  let at = data.readUInt32LE(end + 16)
  let total = 0
  for (let n = 0; n < count; n++) {
    if (at + 46 > data.length || data.readUInt32LE(at) !== 0x02014b50) throw bad('its list of files is broken')
    const flags = data.readUInt16LE(at + 8)
    const method = data.readUInt16LE(at + 10)
    const compressed = data.readUInt32LE(at + 20)
    const size = data.readUInt32LE(at + 24)
    const names = data.readUInt16LE(at + 28)
    const extras = data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32)
    const mode = (data.readUInt32LE(at + 38) >>> 16) & 0o170000
    const local = data.readUInt32LE(at + 42)
    const name = data.subarray(at + 46, at + 46 + names).toString('utf8')
    at += 46 + names + extras
    if (name.startsWith('__MACOSX/') || basename(name) === '.DS_Store') continue
    if (flags & 1) throw bad('it is encrypted')
    if (mode === 0o120000) throw bad(`it holds a link, ${name}`)
    if (compressed === 0xffffffff || size === 0xffffffff) throw bad('it is too large')
    const path = resolve(into, name)
    if (isAbsolute(name) || name.includes('\\') || !path.startsWith(`${resolve(into)}${sep}`))
      throw bad(`${name} would land outside its folder`)
    if (name.endsWith('/')) {
      mkdirSync(path, { recursive: true })
      continue
    }
    total += size
    if (total > MAX_UNPACKED) throw bad('it is larger than 20 MB unpacked')
    if (data.readUInt32LE(local) !== 0x04034b50) throw bad('a file in it is broken')
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28)
    const raw = data.subarray(start, start + compressed)
    const content = method === 0 ? raw : method === 8 ? inflateRawSync(raw, { maxOutputLength: MAX_UNPACKED }) : null
    if (!content) throw bad(`${name} is packed in a way Vecdo does not know`)
    if (content.length !== size) throw bad(`${name} is broken`)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content, { mode: 0o644 })
  }
}

/** The name of the folder of a skill, from its own name, safe as the name of a folder. */
const installName = (name: string) => name.replace(/[^\w.-]+/g, '-').replace(/^\.+/, '') || 'skill'

function countFiles(folder: string): number {
  return filesOf(folder).length
}

function filesOf(folder: string, base = folder): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '.git' || entry.name === '.DS_Store') return []
    const path = join(folder, entry.name)
    return entry.isDirectory() ? filesOf(path, base) : [relative(base, path)]
  })
}

const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false

const shortHome = (path: string) => (path.startsWith(homedir()) ? `~${path.slice(homedir().length)}` : path)

const timeOf = (iso: string | undefined) => {
  const at = iso ? Date.parse(iso) : Number.NaN
  return Number.isFinite(at) ? at : null
}

/** A description as YAML, in quotes when it needs them. */
function yamlText(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return /^[\w(][^:#]*$/.test(line) && !/^(true|false|null|yes|no)$/i.test(line) ? line : JSON.stringify(line)
}

/** Runs the git that the engine runs itself (`gitProgram`), in `cwd`. */
function runGit(args: string[], cwd: string): Promise<string> {
  return new Promise((done, fail) =>
    execFile(
      gitProgram(),
      args,
      {
        ...{ cwd, timeout: CLONE_TIMEOUT_MS, maxBuffer: 10_000_000 },
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: sshCommand() },
      },
      (error, stdout, stderr) => (error ? fail(new Error(String(stderr || error.message))) : done(String(stdout))),
    ),
  )
}
