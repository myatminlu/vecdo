import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Skill } from '@vecdo/protocol'

/**
 * Skills follow the open format of agentskills.io: a folder with a `SKILL.md`. Those of the user are in one folder for
 * all projects, those of a project in `.agents/skills` of its repository, and Vecdo brings some along. Every adapter
 * shows them to its CLI.
 */
export interface SkillFolders {
  user: string | null
  project: string | null
  /** Those Vecdo brings along that the user has not turned off and has no skill of the same name for: links to them. */
  builtin: string | null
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

  /**
   * `user` is the folder with the skills of the user, usually `~/.agents/skills`. `linkDir` is where the folders of links
   * to the skills Vecdo brings along are made; without it they are left out. `off` says which of them the user turned off.
   */
  constructor(
    user: string | null,
    { builtin = BUILTIN, linkDir = null as string | null, off = (): string[] => [] } = {},
  ) {
    this.#user = user
    this.#builtin = builtin
    this.#linkDir = linkDir
    this.#off = off
  }

  /** The folders that exist, for a workspace or a repository. */
  folders(root: string): SkillFolders {
    const project = join(root, PROJECT_FOLDER)
    const own = {
      user: this.#user && isFolder(this.#user) ? this.#user : null,
      project: isFolder(project) ? project : null,
    }
    const taken = new Set(
      [own.user, own.project].flatMap((folder) => (folder ? skillsIn(folder, 'user') : [])).map(({ name }) => name),
    )
    return { ...own, builtin: this.#builtinFolder(taken) }
  }

  /**
   * The skills Vecdo brings along, also those turned off, those of the user, and those of the repository when there is
   * one. Of the same name, the user's wins over Vecdo's, and the project's over both.
   */
  list(root: string | null): Skill[] {
    const { user, project } = root ? this.folders(root) : { user: this.folders('/').user, project: null }
    const all = new Map<string, Skill>()
    for (const [scope, folder] of [
      ['builtin', isFolder(this.#builtin) ? this.#builtin : null],
      ['user', user],
      ['project', project],
    ] as const) {
      for (const skill of folder ? skillsIn(folder, scope) : []) all.set(skill.name, skill)
    }
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  /** A folder of links to the skills Vecdo brings along that count now. The same choice gives the same folder. */
  #builtinFolder(taken: Set<string>): string | null {
    if (!this.#linkDir || !isFolder(this.#builtin)) return null
    const off = new Set(this.#off())
    const chosen = skillsIn(this.#builtin, 'builtin').filter(({ name }) => !off.has(name) && !taken.has(name))
    if (chosen.length === 0) return null
    const names = chosen.map(({ path }) => basename(path)).sort()
    const key = createHash('sha256')
      .update(JSON.stringify([this.#builtin, names]))
      .digest('hex')
      .slice(0, 16)
    const folder = join(this.#linkDir, key)
    if (isFolder(folder)) return folder
    // Made aside and moved in one step, so that a turn that starts at the same time never sees half of it.
    mkdirSync(this.#linkDir, { recursive: true, mode: 0o700 })
    const making = mkdtempSync(join(this.#linkDir, '.making-'))
    for (const name of names) symlinkSync(join(this.#builtin, name), join(making, name))
    try {
      renameSync(making, folder)
    } catch {
      rmSync(making, { recursive: true, force: true }) // made by another turn meanwhile
    }
    return folder
  }
}

/** The skills in a folder, for those who cannot be shown a folder, like Codex. */
export const skillsOf = (folder: string | null): Skill[] => (folder ? skillsIn(folder, 'builtin') : [])

function skillsIn(folder: string, scope: Skill['scope']): Skill[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name)
    const file = join(path, 'SKILL.md')
    if (name.startsWith('.') || !existsSync(file)) return []
    try {
      const about = frontMatter(readFileSync(file, 'utf8'))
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
