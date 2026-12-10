import { basename, dirname, join, resolve } from 'node:path'
import type { TurnInput } from '../adapter.ts'
import { samePath } from '../platform.ts'

// When an agent uses a skill, which the chat shows on a line of its own, as the owner asked on 2026-12-10: Claude Code
// with a tool of its own for it, Codex and Antigravity by reading the SKILL.md of a skill they were given.

/**
 * The skill whose SKILL.md `path` is, when it lies in one of the folders of skills `roots`, by the name of its folder.
 * `null` for any other file, also for a SKILL.md of a repository that the agent only works on.
 */
export function skillOfFile(path: string, roots: string[], cwd: string): string | null {
  const file = resolve(cwd, path)
  if (basename(file) !== 'SKILL.md') return null
  const folder = dirname(file)
  // A pattern of the shell, like ".agents/skills/*/SKILL.md", reads many files and names no skill.
  if (/[*?[\]{}]/.test(basename(folder))) return null
  return roots.some((root) => samePath(resolve(root), dirname(folder))) ? basename(folder) : null
}

/**
 * The folders of skills that the agent of a turn was given: the user's, the repository's and those Vecdo brings along, and
 * those that its CLI reads itself, like `.agents/skills` of the repository.
 */
export function skillRoots(input: Pick<TurnInput, 'skills' | 'cwd'>, own: string[] = []): string[] {
  const { user, project, builtin } = input.skills
  return [user, project, builtin, join(input.cwd, '.agents', 'skills'), ...own].filter(
    (root): root is string => root !== null,
  )
}
