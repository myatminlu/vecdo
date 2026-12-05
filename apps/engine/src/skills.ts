import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Skill } from '@vecdo/protocol'

/**
 * Skills follow the open format of agentskills.io: a folder with a `SKILL.md`. Those of the user are in one folder for
 * all projects, those of a project in `.agents/skills` of its repository. Every adapter shows both to its CLI.
 */
export interface SkillFolders {
  user: string | null
  project: string | null
}

const PROJECT_FOLDER = '.agents/skills'
const DESCRIPTION_LENGTH = 1_024

export class Skills {
  readonly #user: string | null

  /** `user` is the folder with the skills of the user, usually `~/.agents/skills`. */
  constructor(user: string | null) {
    this.#user = user
  }

  /** The folders that exist, for a workspace or a repository. */
  folders(root: string): SkillFolders {
    const project = join(root, PROJECT_FOLDER)
    return { user: this.#user && isFolder(this.#user) ? this.#user : null, project: isFolder(project) ? project : null }
  }

  /** The skills of the user, and those of the repository when there is one. A skill of the project wins. */
  list(root: string | null): Skill[] {
    const { user, project } = root ? this.folders(root) : { user: this.folders('/').user, project: null }
    const all = new Map<string, Skill>()
    for (const [scope, folder] of [
      ['user', user],
      ['project', project],
    ] as const) {
      for (const skill of folder ? skillsIn(folder, scope) : []) all.set(skill.name, skill)
    }
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name))
  }
}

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
