import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Skill, SkillOrigin } from '@vecdo/protocol'
import type { SkillSource } from './adapter.ts'
import { readItself, readOwn, renameOver } from './own-files.ts'
import { linkFolder } from './platform.ts'

/**
 * Skills follow the open format of agentskills.io: a folder with a `SKILL.md`. Those of the user are in one folder for
 * all projects, those of a project in `.agents/skills` of its repository, those of the user's other agents in the
 * folders of their CLIs, and Vecdo brings some along. Every adapter shows them to its CLI.
 */
export interface SkillFolders {
  /** The folder of the user's skills, or a folder of links to those that are on when the user turned some off. */
  user: string | null
  /** The same for the skills of the repository. */
  project: string | null
  /**
   * Links to the skills of the user's other agents and to those Vecdo brings along, without those the user has turned off
   * or has a skill of the same name for.
   */
  builtin: string | null
  /**
   * The SKILL.md of each skill of the user or of the repository that the user turned off, for a CLI that reads their
   * folders itself, like Codex, and turns them off by their files.
   */
  off: string[]
}

/** The skills Vecdo brings along, next to its sources. */
export const BUILTIN = fileURLToPath(new URL('../skills/', import.meta.url))

const PROJECT_FOLDER = '.agents/skills'
const DESCRIPTION_LENGTH = 1_024

export class Skills {
  readonly #user: string | null
  readonly #builtin: string
  readonly #linkDir: string | null
  readonly #off: () => string[]
  readonly #others: () => SkillSource[]
  readonly #origin: (path: string, scope: 'user' | 'project') => SkillOrigin | null

  /**
   * `user` is the folder with the skills of the user, usually `~/.agents/skills`. `linkDir` is where the folders of links
   * to the skills of other agents and of Vecdo are made; without it they are left out. `off` says which of them the user
   * turned off. `others`: the folders of the CLIs with skills of the user's other agents.
   */
  constructor(
    user: string | null,
    {
      builtin = BUILTIN,
      linkDir = null as string | null,
      off = (): string[] => [],
      others = (): SkillSource[] => [],
      origin = (_path: string, _scope: 'user' | 'project'): SkillOrigin | null => null,
    } = {},
  ) {
    this.#user = user
    this.#builtin = builtin
    this.#linkDir = linkDir
    this.#off = off
    this.#others = others
    this.#origin = origin
  }

  /** The skills of the user's other agents. Of the same name, the first folder wins. */
  #ofOthers(): Skill[] {
    const all = new Map<string, Skill>()
    for (const { folder, from } of this.#others()) {
      for (const skill of isFolder(folder) ? skillsIn(folder, 'agent') : []) {
        if (!all.has(skill.name)) all.set(skill.name, { ...skill, from })
      }
    }
    return [...all.values()]
  }

  /**
   * The folders that exist, for a workspace or a repository. Those of the user and of the repository are given as they
   * are, or as folders of links without the skills the user turned off, as the owner chose on 2026-12-10 (7A).
   */
  folders(root: string): SkillFolders {
    const project = join(root, PROJECT_FOLDER)
    const own = {
      user: this.#user && isFolder(this.#user) ? this.#user : null,
      project: isFolder(project) ? project : null,
    }
    const off = new Set(this.#off())
    const skills = {
      user: own.user ? skillsIn(own.user, 'user') : [],
      project: own.project ? skillsIn(own.project, 'project') : [],
    }
    const taken = new Set([...skills.user, ...skills.project].map(({ name }) => name))
    const without = (folder: string | null, list: Skill[]) =>
      folder && list.some(({ name }) => off.has(name))
        ? this.#linkFolder(list.filter(({ name }) => !off.has(name)).map(({ name, path }) => ({ name, path })))
        : folder
    return {
      user: without(own.user, skills.user),
      project: without(own.project, skills.project),
      builtin: this.#builtinFolder(taken),
      off: [...skills.user, ...skills.project]
        .filter(({ name }) => off.has(name))
        .map(({ path }) => join(path, 'SKILL.md')),
    }
  }

  /**
   * The skills Vecdo brings along and those of the user's other agents, also those turned off, those of the user, and
   * those of the repository when there is one. Of the same name, another agent's wins over Vecdo's, the user's over
   * both, and the project's over all.
   */
  list(root: string | null): Skill[] {
    const user = this.#user && isFolder(this.#user) ? this.#user : null
    const project = root && isFolder(join(root, PROJECT_FOLDER)) ? join(root, PROJECT_FOLDER) : null
    const all = new Map<string, Skill>()
    for (const skill of isFolder(this.#builtin) ? skillsIn(this.#builtin, 'builtin') : []) all.set(skill.name, skill)
    for (const skill of this.#ofOthers()) all.set(skill.name, skill)
    for (const [scope, folder] of [
      ['user', user],
      ['project', project],
    ] as const) {
      for (const skill of folder ? skillsIn(folder, scope) : [])
        all.set(skill.name, { ...skill, origin: this.#origin(skill.path, scope) })
    }
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  /**
   * The names of the skills Vecdo brings along that the agents of a workspace or repository have now, as Vecdo wrote
   * them: not turned off, and not replaced by one of the same name of the repository, of the user or of another agent.
   * What the engine itself says about a skill, it says only about these: the text of the others is not Vecdo's, and one
   * of a repository can be written by an agent or come with a clone.
   */
  own(root: string | null): Set<string> {
    const off = new Set(this.#off())
    return new Set(
      this.list(root)
        .filter(({ name, scope }) => scope === 'builtin' && !off.has(name))
        .map(({ name }) => name),
    )
  }

  /**
   * A folder of links to the skills of the user's other agents and to those Vecdo brings along that count now, each
   * named like its skill. The same choice gives the same folder.
   */
  #builtinFolder(taken: Set<string>): string | null {
    if (!this.#linkDir) return null
    const off = new Set(this.#off())
    const others = this.#ofOthers()
    const theirs = new Set(others.map(({ name }) => name))
    const own = isFolder(this.#builtin) ? skillsIn(this.#builtin, 'builtin') : []
    return this.#linkFolder(
      [...others, ...own.filter(({ name }) => !theirs.has(name))].filter(
        ({ name }) => !off.has(name) && !taken.has(name),
      ),
    )
  }

  /** A folder of links to some skills, each named like its skill. The same skills give the same folder. */
  #linkFolder(skills: { name: string; path: string }[]): string | null {
    if (!this.#linkDir) return null
    const chosen = skills
      .map(({ name, path }) => ({ link: linkName(name), path }))
      .sort((a, b) => a.link.localeCompare(b.link))
    if (chosen.length === 0) return null
    const key = createHash('sha256').update(JSON.stringify(chosen)).digest('hex').slice(0, 16)
    const folder = join(this.#linkDir, key)
    if (isFolder(folder)) return folder
    // Made aside and moved in one step, so that a turn that starts at the same time never sees half of it.
    mkdirSync(this.#linkDir, { recursive: true, mode: 0o700 })
    const making = mkdtempSync(join(this.#linkDir, '.making-'))
    for (const { link, path } of chosen) linkFolder(path, join(making, link))
    try {
      renameOver(making, folder)
    } catch {
      rmSync(making, { recursive: true, force: true }) // made by another turn meanwhile
    }
    return folder
  }
}

/** A name for the link to a skill, from its own name, safe as the name of a file. */
const linkName = (name: string) => name.replace(/[^\w.-]+/g, '-').replace(/^\.+/, '') || 'skill'

/** The skills in a folder, for those who cannot be shown a folder, like Codex. */
export const skillsOf = (folder: string | null): Skill[] => (folder ? skillsIn(folder, 'builtin') : [])

function skillsIn(folder: string, scope: Skill['scope']): Skill[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name)
    const file = join(path, 'SKILL.md')
    if (name.startsWith('.') || !existsSync(file)) return []
    try {
      // Never waiting for a pipe. Those of a repository, which an agent writes, never through a link either; those of the
      // user may be links, like those that a tool for dotfiles keeps (the review of 2026-12-11).
      const text = scope === 'project' ? readOwn(file) : readItself(file, { follow: true })?.toString('utf8')
      const about = frontMatter(text ?? '')
      return [{ name: about.name || name, description: about.description.slice(0, DESCRIPTION_LENGTH), scope, path }]
    } catch {
      return [] // a link that leads nowhere, or a file that cannot be read
    }
  })
}

/** `name` and `description` from the YAML at the top. Enough YAML for these two, also folded over several lines. */
export function frontMatter(text: string): { name: string; description: string } {
  const [, yaml = ''] = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text) ?? []
  const lines = yaml.split(/\r?\n/)
  const value = (key: string) => {
    const at = lines.findIndex((line) => line.startsWith(`${key}:`))
    if (at === -1) return ''
    const first = lines[at]?.slice(key.length + 1).trim() ?? ''
    const more: string[] = []
    for (const line of lines.slice(at + 1)) {
      if (!/^\s+\S/.test(line)) break
      more.push(line.trim())
    }
    const words = /^[>|][-+]?$/.test(first) ? more : [first, ...more]
    return unquote(words.join(' ').trim())
  }
  return { name: value('name'), description: value('description') }
}

function unquote(text: string): string {
  const quoted = /^(["'])([\s\S]*)\1$/.exec(text)
  if (!quoted) return text
  return quoted[1] === "'" ? (quoted[2] ?? '').replaceAll("''", "'") : (quoted[2] ?? '').replace(/\\(.)/g, '$1')
}

function isFolder(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false
}
