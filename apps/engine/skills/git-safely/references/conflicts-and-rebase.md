# Conflicts and rebasing

## Before a merge or a rebase

1. Commit what you have. A merge or a rebase with uncommitted changes mixes two things that you then cannot tell apart.
2. Keep the tip: `git branch keep/<name>`. It costs nothing and makes every outcome undoable.
3. Choose between the two:

| | `git merge origin/main` | `git rebase origin/main` |
|---|---|---|
| What it does | Adds one commit that joins both | Writes your commits again on top |
| Your earlier commits | Stay as they are | Are replaced, the old ones only in the reflog |
| After it, a push | A normal push | A forced push, when the branch was pushed before |
| Conflicts | Once, for the whole | Once per commit that touches the same place |

In Vecdo, bring the main branch into your branch with a merge: your branch is usually pushed and has a pull request, and a merge needs no forced push. Rebase only what was never pushed, or when the user asks for a linear history.

## Solving a conflict

A conflict means that both sides changed the same place, each for a reason. The job is to keep both reasons, not to pick a winner.

```sh
git status                                  # which files, and what state the merge or rebase is in
git diff --name-only --diff-filter=U        # only the files with conflicts
git log --merge --oneline -- <file>         # the commits of both sides that touched it
git log --merge -p -- <file>                # with what each changed
git checkout --conflict=diff3 <file>        # writes the markers again, with the common ancestor in the middle
git show :1:<file>                          # the ancestor; :2: is yours, :3: is theirs
```

With `diff3` markers each conflict shows three parts: what you have, what both started from, and what comes in. Compare each side with the middle to see what that side meant to do, then write the text that does both.

- In a merge, "ours" is the branch you are on and "theirs" the one that comes in. In a rebase it is the other way round: "ours" is what you rebase onto, and "theirs" is your own commit.
- Never run `git checkout --ours .` or `--theirs .` over a folder to be done with it. It throws one side's work away silently, and the result still builds often enough to go unnoticed.
- A file that one side deleted and the other changed is a question, not a formality: find out why it was deleted.
- Generated files, like a lockfile, are made again by their tool after you solved the source they come from. Do not edit their markers by hand.
- After solving: no markers left (`git diff --check`), then the checks of the project. A conflict that is solved in text and broken in meaning passes git and fails the tests.
- Then `git add <file>` and `git merge --continue` or `git rebase --continue`.

## Getting out

| Where you are | The way out | What it gives back |
|---|---|---|
| In a merge with conflicts | `git merge --abort` | The state before the merge |
| In a rebase | `git rebase --abort` | The branch as it was before the rebase |
| In a cherry-pick or a revert | `git cherry-pick --abort`, `git revert --abort` | The state before |
| A merge that is committed, not pushed | `git reset --keep ORIG_HEAD` | The tip before the merge. `--keep` refuses instead of overwriting a change that is not committed |
| A rebase that finished | `git reset --keep <branch>@{1}`, or the kept branch | The commits before the rebase. `ORIG_HEAD` works only right after it |
| An amend, not pushed | `git reset --soft HEAD@{1}` | The commit before the amend, with your files as they are. Not `ORIG_HEAD`: an amend does not set it, so it points at some earlier rebase, merge or reset |
| A merge that is pushed, on a branch others have | `git revert -m 1 <merge>` | A new commit that takes the merge back, with no history rewritten |

Aborting loses the solutions you already made in that merge or rebase. When they took effort, copy the solved files aside first.

`git reset` moves your branch. In the worktree of your task Vecdo does not ask about it, so check twice which branch you are on: `git branch --show-current`.

## After a rebase of a branch that was pushed

The server has the old commits, you have the new ones. The only way to push is a forced one. For the branch that Vecdo made for your task, Vecdo keeps what the server had first and lets it run; for any other branch it asks every time.

- Compare what changed before you push: `git range-diff origin/<branch>...<branch>` shows commit by commit whether the rebase kept the content.
- `git push --force-with-lease` refuses when the server has commits that you have not fetched. A fetch in between, also one that a tool did for you, makes the lease pass: fetch, look at what came in, then push.
- In the question, say how many commits are replaced and that their old tip stays in `git reflog show origin/<branch>` on this computer.
- When anyone else has the branch, do not rebase it. Merge.

## Rebasing in steps

`git rebase -i` opens an editor, which an agent cannot use. The same without one:

- Squash the last commits into one: `git reset --soft <base>` then `git commit`. The earlier commits stay in the reflog.
- Fix an earlier commit: `git commit --fixup <sha>`, then `git rebase --autosquash <base>`. A git before 2.44 needs `-i` for that, with `GIT_SEQUENCE_EDITOR=true` in front so that no editor opens.
- Take single commits elsewhere: `git cherry-pick <sha>` onto a new branch from the right base.
