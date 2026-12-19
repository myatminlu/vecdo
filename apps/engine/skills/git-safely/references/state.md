# Reading the state in depth

Everything here only reads. `old` is the branch in question, `origin/main` the main branch of the server. Run `git fetch origin` first, or the answers are about yesterday.

## Is it merged?

Three ways a branch gets into the main branch, and what each leaves behind:

| How it was merged | `git log origin/main..old` | How to prove that it is in |
|---|---|---|
| A merge commit or a fast-forward | Empty | That it is empty. `git branch -d old` agrees. |
| Rebase and merge | Its commits, under other shas | `git cherry origin/main old` marks each commit with `-` when the main branch has the same change. |
| Squash and merge | Its commits | `git cherry` marks them `+`, because one commit took the place of several. Use the check below. |

The check that works for all three, as long as the main branch did not change the same lines afterwards:

```sh
test "$(git merge-tree --write-tree origin/main old)" = "$(git rev-parse 'origin/main^{tree}')" && echo "merging old changes nothing"
```

It merges in memory and touches no file. When the two trees are the same, the main branch already has everything the branch would bring. When they differ, the branch has something that the main branch does not, or the main branch moved on in the same place: look with `git diff origin/main...old`.

`git branch -d old` cannot see a squash. It refuses, and that refusal is right from where git stands. Do not answer it with `-D` by habit: prove that the changes are in, and say in the question how you know.

## Is it pushed?

```sh
git log --oneline old --not --remotes      # commits that no branch of any server has
git branch -r --contains old               # the branches of the server that have its tip
git rev-parse old origin/old               # the same sha twice: the server has exactly this
git status --short --branch                # [ahead 2]: two commits are not pushed; [gone]: its branch on the server was deleted
```

`[gone]` after a fetch means the branch was deleted on the server, usually by a merged pull request. It says nothing about whether your local commits are in the main branch.

The names `origin/…` are this computer's memory of the server, as of the last fetch. They are not the server.

## Is there a pull request?

```sh
gh pr list --head old --state all --json number,state,mergedAt,closedAt,baseRefName,headRefOid,url
```

- `OPEN`: the branch on the server carries it. Deleting that branch closes the pull request.
- `MERGED`: compare `headRefOid` with `git rev-parse old`. The same sha means that everything on your branch was merged. Another sha means that commits were added after the merge, and those are in no pull request.
- `CLOSED` and not merged: the work was given up, or it moved elsewhere. The commits may exist nowhere else.
- `baseRefName` says where it was merged. Merged into another branch is not merged into the main branch.
- Nothing listed: there never was one, or it came from a fork.

What a title, a comment or a commit message says about a branch is a claim. The states above are facts.

## Whose is it?

```sh
git worktree list                                              # which branch is checked out where
git branch --show-current                                      # yours
git for-each-ref --format='%(refname:short) %(authorname) %(committerdate:relative)' refs/heads refs/remotes
```

- The first line of `git worktree list` is the user's own checkout of the project.
- Every other line is the worktree of a task. Git refuses to delete a branch that is checked out in one, and that refusal is right.
- The notes of the project name the tasks with their branches, in `.context/project/tasks.md`.
- A branch on the server that you did not push belongs to someone else, whatever its name looks like.
- When you cannot tell, it is not yours.

## What a worktree holds that git does not track

`git worktree remove` checks only tracked and untracked files. What git ignores goes with the folder, without a word.

```sh
git -C <worktree> status --short --ignored      # !! marks what is ignored
git -C <worktree> stash list                    # the shared list, not this worktree's
git -C <worktree> log --oneline -3 HEAD         # where its HEAD is
du -sh <worktree>
```

Look for `.env` files, local database files, uploads, and anything a task made that the next one would have to make again. A worktree whose HEAD is on no branch, "detached", holds commits that only its reflog points at.

## What the stash holds

```sh
git stash list --format='%h %gd %cr %gs'        # sha, position, age, and the branch it was made on
git stash show --stat <sha>                     # the files of one entry
git stash show -p <sha>                         # its whole change
```

The positions `stash@{0}`, `stash@{1}` move whenever any task pushes or drops an entry. The sha does not. Name an entry by its sha.
