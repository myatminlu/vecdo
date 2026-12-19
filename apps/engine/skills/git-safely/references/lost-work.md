# Lost work, and how long the way back lasts

## First: stop

When work seems lost, the commands that feel like tidying up are the ones that finish it off. Until you have found it, run nothing that cleans, prunes, expires or resets. Everything below only reads, until the last step of each part.

## What can be found, and what cannot

| What happened | Is it still there? | Where |
|---|---|---|
| A commit left behind by a reset, a rebase, an amend or a checkout | Yes | The reflog of HEAD and of the branch |
| A branch that was deleted | Its commits, yes, for a while | The sha that git printed, the reflog of HEAD of the worktree that made them, or `git fsck` |
| A stash entry that was dropped | Yes, for a while | The sha that git printed, or `git fsck` |
| A branch deleted on the server | Only when a clone has its commits | That clone. On GitHub, the page of its pull request can restore the branch |
| Changes that were staged with `git add` and then overwritten | The file contents, without their names | `git fsck --lost-found`, as blobs |
| Changes that were never staged or committed | No | Nowhere in git. An editor or a backup of the computer may have them |
| Files that git ignores, in a worktree that was removed | No | Nowhere in git |

## Finding a commit

```sh
git reflog --date=iso                       # every place HEAD of this worktree was, newest first
git reflog show <branch> --date=iso         # the same for one branch
git log -g --grep='<words of its message>'  # search the reflog by commit message
git log --all --oneline -S'<a line of the code>'   # commits that added or removed that text, on every branch
```

Each worktree has its own HEAD reflog. A commit made in another task's worktree is in that worktree's reflog, not in yours: `git -C <its folder> reflog`.

When no reflog has it, because the branch was deleted or the worktree is gone:

```sh
git fsck --lost-found                       # "dangling commit": a commit that nothing points at
git fsck --unreachable --no-reflogs         # also those that only a reflog still holds
git show --stat <sha>                       # look at each candidate
```

## Bringing it back

Give what you found a name first. A name is what keeps git from cleaning it up:

```sh
git branch found/<name> <sha>               # a commit or a deleted branch
git stash store -m "<what it is>" <sha>     # a dropped stash entry, back in the list
git stash apply <sha>                       # or straight into the working tree
git cat-file -p <sha> > <file>              # a blob that fsck found
```

Then look at it, and only then move your branch or merge. `git reset` and `git checkout -B` are not the way to look.

## How long the way back lasts

Git keeps no promise here, only habits. With its settings as they come:

- An entry of the reflog lasts about 90 days, and about 30 days when its commit is no longer part of the branch.
- A commit that nothing points at, not even a reflog, may go at the next cleanup that git starts by itself, once the commit is some weeks old. A cleanup can happen after any command.
- The reflog of a branch goes with the branch. The HEAD reflog of a worktree goes with the worktree.
- `git reflog expire` and `git gc --prune=now` end all of it at once. That is why Vecdo asks about them every time.

So "it can be found again" is true today and not a plan. In Vecdo the weak spot is a branch whose worktree is already gone: its commits are in no HEAD reflog any more, so once the branch is deleted, only the sha that git printed leads back, and only until the next cleanup.

## Making a way back that lasts

**A kept branch** costs nothing and lasts until someone deletes it:

```sh
git branch keep/<name> <sha-or-branch>
git rev-parse keep/<name>                   # check it
```

It lives in the repository that all worktrees share, so it is still there when your worktree is not. Deleting it later needs `-D`: that is the moment the work is really given up, whether Vecdo asks about it or keeps it first for the user's Undo.

**A bundle** is a file with the commits in it, for what should outlive the repository or travel to another computer:

```sh
git bundle create <file>.bundle <branch>
git bundle verify <file>.bundle             # is it whole, and can this repository read it
git bundle list-heads <file>.bundle         # what is in it
git fetch <file>.bundle <branch>:restored/<branch>   # bring it back
```

Put the file where it will stay: not in a worktree that will be removed, and not in a temporary folder. Say in your answer where it is.

**For a branch on the server**, fetch before you delete, and keep what you fetched: `git fetch origin <branch>` then `git branch keep/<branch> origin/<branch>`. The moment the server's branch is deleted, your `origin/<branch>` goes with it.

**For uncommitted work**, the only way back is a commit: `git add -A && git commit -m "WIP: <what>"` on your own branch. It can be changed or taken apart later.

A way back counts only after you checked it. Write it into a question as a fact only then.
