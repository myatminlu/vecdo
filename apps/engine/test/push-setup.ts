import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fateOfLine } from '../src/full-permission.ts'
import { moreIn } from '../src/full-permission-lines.ts'
import { concernsOf, takingDatabases } from '../src/policy.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

/**
 * A task on its own branch `task/one` of a repository that knows one server, `origin`, whose main branch is `main`.
 * `isCopy`: it works in the repository itself, as in a copy of a folder, and not in a worktree of it.
 */
export function taskOfShop(address = 'https://github.com/shop/app.git', { isCopy = false } = {}) {
  const repository = temporaryRepository()
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' })
  git('remote', 'add', 'origin', address)
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  const task = isCopy ? repository : join(temporaryFolder(), 'task')
  if (isCopy) git('switch', '--quiet', '-c', 'task/one')
  else git('worktree', 'add', '--quiet', '-b', 'task/one', task)
  /** What becomes of a line with full permission: for what nobody lets go, which kind it is. */
  const fateIn = (line: string) => {
    const { judged, starts } = takingDatabases(() => concernsOf(line, task, task, 0, false, 'sh'))
    const all = [
      ...judged.filter(({ told }) => !told),
      ...moreIn(line, { folders: task, folder: task, held: true, starts }),
    ]
    const fate = fateOfLine(all, true)
    return fate.does === 'critical' ? fate.kind : fate.does
  }
  /** Whether a line only pushes the branch of the task itself. */
  const own = (line: string) => {
    const concerns = concernsOf(line, task, task)
    return concerns.length > 0 && concerns.every((concern) => concern.own === true)
  }
  return { task, git, own, fateIn }
}
