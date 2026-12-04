# Vecdo

A local-first desktop app that runs many coding agents at once, on several accounts, and moves work between accounts without losing it.

**Status:** early development, macOS only. Claude Code and Codex work on several accounts at the same time, each task in its own git worktree. When an account reaches its limit, another one of the same kind goes on with the full context. Agents ask before they push, publish, deploy or delete data, and every message can be undone. There is a terminal command, but no app to click on yet.

## Try it

Needs Node 26, pnpm, and the CLIs you want to use (`claude`, `codex`).

```bash
pnpm install
ln -s "$PWD/apps/cli/bin/vecdo.js" ~/.local/bin/vecdo   # any folder in your PATH

vecdo accounts add claude "Main" --default   # the login you already have
vecdo accounts add claude "Second"           # another one, opens the browser
vecdo accounts                               # what is left on each

cd your-repository
vecdo new "Fix the login error"
vecdo decisions                              # what agents wait for, in all tasks
vecdo answer fix-the-login-error 2           # a number, or your own words
vecdo undo fix-the-login-error               # the files as they were before the last message
```

`vecdo --help` shows the rest. Going on with another account at a limit is off until you run `vecdo auto-switch on`. Read what your provider says about that first: the terms of OpenAI forbid going around limits, and an account could be blocked.

## Development

```bash
pnpm check      # lint, types, tests
pnpm check:all  # the same here and in a Linux container, needs Docker
pnpm dev        # the engine, with its data in .data/
```

`apps/engine/test/live.test.ts` runs real accounts. It explains how to start it. Do that after a CLI was updated.

## Layout

| Folder | What it is |
|---|---|
| `apps/engine` | Runs the agents and stores everything. Plain Node, no Electron. |
| `apps/cli` | The `vecdo` command. Starts the engine when it is not running. |
| `packages/protocol` | Messages between the engine and its clients, as Zod schemas. |
| `packages/client` | Connects to an engine. Web APIs only, for desktop and mobile. |

The engine listens on this computer only. It writes its address and a one-time token to `engine.json` in its data folder (`~/vecdo`, or `VECDO_HOME`).

## What agents may do

Agents work without asking in their own workspace, which is a git worktree with its own branch. Three things protect the rest:

- **A system sandbox** keeps them from changing or deleting existing files outside their workspace, the commits of the project, caches and temporary folders. It only exists for macOS so far, so the engine does not start real agents on other systems.
- **Questions before commands that matter.** Pushing, publishing, deploying, deleting database data, deleting git history and changing your own checkout wait for your answer. The rules are in `apps/engine/src/policy.ts`. They read the command, the scripts behind `npm run` and shell files. They catch what an agent does openly, not a command that is hidden in a program, so do not give agents passwords of production systems.
- **A copy before every message.** The files and all branches are saved in `~/vecdo/backups`, outside the project. `vecdo undo` puts the files of a task back. Ignored files, like `node_modules` or `.env`, are not part of it.
