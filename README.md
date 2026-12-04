# Vecdo

A local-first desktop app that runs many coding agents at once, on several accounts, and moves work between accounts without losing it.

**Status:** early development. The engine starts, stores chats and streams events. Real agents and the desktop app come next.

## Development

Needs Node 26 and pnpm.

```bash
pnpm install
pnpm check      # lint, types, tests
pnpm check:all  # the same here and in a Linux container, needs Docker
pnpm dev        # engine with a test account called "echo", data in .data/
```

## Layout

| Folder | What it is |
|---|---|
| `apps/engine` | Runs the agents and stores everything. Plain Node, no Electron. |
| `packages/protocol` | Messages between the engine and its clients, as Zod schemas. |
| `packages/client` | Connects to an engine. Web APIs only, for desktop and mobile. |

The engine listens on this computer only. It writes its address and a one-time token to `engine.json` in its data folder (`~/.vecdo`, or `VECDO_HOME`).
