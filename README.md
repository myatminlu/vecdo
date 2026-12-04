# Vecdo

A local-first desktop app that runs many coding agents at once, on several accounts, and moves work between accounts without losing it.

**Status:** early development. The engine runs Claude Code and Codex on several accounts at the same time, each task in its own git worktree, and another account of the same kind can continue a chat with its full context. There is no app to click on yet.

## Development

Needs Node 26 and pnpm.

```bash
pnpm install
pnpm check      # lint, types, tests
pnpm check:all  # the same here and in a Linux container, needs Docker
pnpm dev        # the engine, with its data in .data/
```

`apps/engine/test/live.test.ts` runs real accounts. It explains how to start it. Do that after a CLI was updated.

## Layout

| Folder | What it is |
|---|---|
| `apps/engine` | Runs the agents and stores everything. Plain Node, no Electron. |
| `packages/protocol` | Messages between the engine and its clients, as Zod schemas. |
| `packages/client` | Connects to an engine. Web APIs only, for desktop and mobile. |

The engine listens on this computer only. It writes its address and a one-time token to `engine.json` in its data folder (`~/vecdo`, or `VECDO_HOME`).

## What agents may do

Agents work without asking. On macOS a system sandbox keeps them from changing or deleting existing files outside their workspace, the commits of the project, caches and temporary folders. It does not protect databases, remote services or the git history of the project. Other systems are not supported yet, so the engine does not start real agents there.
