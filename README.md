# Vecdo

A local-first desktop app that runs many coding agents at once, on several accounts, and moves work between accounts without losing it.

**Status:** early development, macOS only. Claude Code and Codex work on several accounts at the same time, and Antigravity on one, each task in its own git worktree. When an account reaches its limit, another one of the same kind goes on with the full context. A task can also move between the three agents, then the other one goes on from the notes of the task. Agents ask before they push, publish, deploy or delete data, and every message can be undone. Work that was cut off goes on where it stopped. All of it can be used in the terminal, there is no app to click on yet.

## Try it

Needs Node 26, pnpm, and the CLIs you want to use (`claude`, `codex`, `agy`).

```bash
pnpm install
ln -s "$PWD/apps/cli/bin/vecdo.js" ~/.local/bin/vecdo   # any folder in your PATH

vecdo accounts add claude "Main" --default   # the login you already have
vecdo accounts add claude "Second"           # another one, opens the browser
vecdo accounts add antigravity "Google"      # the login of the Antigravity CLI, there is only one
vecdo accounts add claude "Key" --key --budget 20   # an API key with 20 US dollars a month
vecdo accounts                               # what is left on each

cd your-repository
vecdo                                        # the interactive screen
```

Write what should be done and press enter. Type `/` for the commands, `?` for the keys:

| Command | What it does |
|---|---|
| `/tasks`, `/new` | open another task, start one |
| `/account`, `/model`, `/effort` | choose with a list, or name it: `/model opus`, `/effort high` |
| `/status`, `/diff` | where the task is, and what it has changed, also what is not committed |
| `/stop`, `/retry`, `/continue`, `/undo` | stop the agent, send the last message again, go on after an interruption, put the files back |
| `/decisions` | what agents wait for in all tasks |
| `/copy`, `/clear` | copy the last answer, clear the screen (also ctrl+l) |
| `/rules`, `/style`, `/memory`, `/notes` | what agents follow and know |
| `/exit`, `/quit` | leave. The tasks keep running |

↑ brings back earlier messages, tab completes names.

The same works without the screen, for scripts: `vecdo new "Fix the login error" -e high`, `vecdo tasks`, `vecdo answer <task> <answer>`, `vecdo diff <task>`, `vecdo continue`. `vecdo --help` shows all. Going on with another account at a limit is off until you run `vecdo auto-switch on`. Read what your provider says about that first: the terms of OpenAI forbid going around limits, and an account could be blocked.

## Development

```bash
pnpm check      # lint, types, tests
pnpm check:all  # the same here and in a slow Linux container, like the computers of GitHub, needs Docker
pnpm dev        # the engine, with its data in .data/
```

`apps/engine/test/live.test.ts` runs real accounts. It explains how to start it. Do that after a CLI was updated.

## Layout

| Folder | What it is |
|---|---|
| `apps/engine` | Runs the agents and stores everything. Plain Node, no Electron. |
| `apps/cli` | The `vecdo` command and the interactive screen. Starts the engine when it is not running. |
| `packages/protocol` | Messages between the engine and its clients, as Zod schemas. |
| `packages/client` | Connects to an engine. Web APIs only, for desktop and mobile. |

The engine listens on this computer only. It writes its address and a one-time token to `engine.json` in its data folder (`~/vecdo`, or `VECDO_HOME`).

## What agents may do

Agents work without asking in their own workspace, which is a git worktree with its own branch. Three things protect the rest:

- **A system sandbox** keeps them from changing or deleting existing files outside their workspace, the commits of the project, caches and temporary folders. It only exists for macOS so far, so the engine does not start real agents on other systems.
- **Questions before commands that matter.** Pushing, publishing, deploying, deleting database data, deleting git history and changing your own checkout wait for your answer. The rules are in `apps/engine/src/policy.ts`. They read the command, the scripts behind `npm run` and shell files. They catch what an agent does openly, not a command that is hidden in a program, so do not give agents passwords of production systems.
- **A copy before every message.** The files and all branches are saved in `~/vecdo/backups`, outside the project. `vecdo undo` puts the files of a task back. Ignored files, like `node_modules` or `.env`, are not part of it.

Antigravity can pay with AI credits when the plan is used up. Vecdo turns that off for its tasks, whatever is set in the Antigravity app.

An API key costs money with every message, so Vecdo never picks one by itself, also not at a limit. The key is kept in the keychain of macOS, and the CLI reads it from there, so it is not in the environment of what the agent runs. All tasks together stop when the budget of the month is used up. What was spent is the estimate of the CLI, so set a spend limit in the Claude Console as well.

The settings of a repository count for the agents, as in the CLIs themselves, so only add repositories you trust. One of these settings could send a login or a key to another server; Vecdo stops that for Claude Code.

## What agents know

Every task has notes in `.context`, next to the code but never in a commit. They are files, so that work goes on on another account, after a crash, or when the conversation is gone.

| File | Written by | What it is |
|---|---|---|
| `project/memory.md` | agents, you | What tasks have learned about the project. |
| `project/decisions.md` | Vecdo | What you have decided in any task. |
| `project/tasks.md` | Vecdo | All tasks with their branches and results. |
| `task/brief.md` | Vecdo | What you asked for in this task. |
| `task/progress.md` | Vecdo | What was done, with commits, commands and results. |
| `task/conversation.md` | Vecdo | Everything that was said, for an agent that was not there. |
| `task/plan.md`, `task/todo.md` | the agent | How it works on this task, and what is left. |

Your own rules count for every agent: `/rules` for this project, `/rules all` for all, `/style` for how agents talk to you. The `AGENTS.md` and `CLAUDE.md` of a repository count as well, for every agent. Everything is in `~/vecdo/context`.
