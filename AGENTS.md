# Vecdo

Read `README.md` for the layout. Run `pnpm check` before you say something is done.

## Rules
- Clients never touch a CLI, the database or agent files. They only talk to the engine through `packages/protocol`.
- `apps/engine` must not import Electron, and has to run on Linux too.
- `packages/*` use web APIs only, because they also run on a phone.
- An event is stored before it is sent. `seq` has no gaps inside a chat.
- Clients create the ids. Repeating a request must not repeat the work.
- The app never reads or stores Claude, ChatGPT or Google login tokens. Sign-in happens in the official CLIs.
- Plans, models and limits come from the official CLIs too. Nothing is sent to a provider in another way.
- Going on with another account at a limit stays off until the user turns it on. Another family, another model or an API key is never chosen without asking. Nothing that costs money, like the AI credits of Antigravity, is used without asking either.
- Agents start through the data guard in `apps/engine/src/guard.ts`. A command that it blocks runs outside it only through the tool `run_outside_guard`, after the user said yes. Only in a project that the user gave Full access, as the owner decided on 2026-12-09, agents and checks run without the guard, like in the user's own terminal, and only deleting data, rewriting git history and spending money are still asked. Reviewers and the Decider always run in it.
- This computer (`Project.computer`), as the owner decided on 2026-12-10, is for chats without a folder, about anything and the computer itself. Its agents read the whole computer and ask before they change anything outside their own folder. Whatever deletes there is asked every time, also with Full access, with what and how big: files go to the Trash only through `move_to_trash` of the hub, which measures them itself, and the data of apps through the apps' own commands.
- An adapter calls `permit` before every command an agent runs, and `ask` for every question. The user can always answer in their own words.
- What the engine says to agents is in `apps/engine/src/instructions.ts`. `brief.md`, `progress.md`, `conversation.md`, `decisions.md` and `tasks.md` are made from the database, never from what an agent claims.
- The interactive screen only adds lines at the end. What has scrolled away cannot be changed in a terminal.
- Everything specific to one CLI stays in its adapter in `apps/engine/src/adapters`.
- Agents get MCP tools only through the hub in `apps/engine/src/hub.ts`, never from the settings of a CLI or an account. A tool that may change or delete something asks the user first. The one exception, as the owner decided: a server that lets only certain apps sign in, like Figma, is still added in Vecdo, but the CLIs on its list connect to it themselves (`isDirect` in `apps/engine/src/mcp-servers.ts`), and the adapter asks the user before its tools that may change something.
- Agents use the browser of the app only through the tools of the hub (`apps/engine/src/browser.ts`), in the page of their task. Pages on this computer need no permission; every other site is asked. They never type a password, a code or the number of a card.
- Cookies brought in from the user's own browsers go only into the storage of the app's browser, never to the engine, the database, logs or agents, and the sign-ins of Claude, ChatGPT and Google are never brought in (`apps/desktop/src/shared/cookies.ts`).
- Whether work is good comes from the checks the engine runs itself (`apps/engine/src/checks.ts`), in the data guard unless the project has Full access, never from what an agent claims.
- A reviewer runs in a clean session with `readOnly`, so the guard keeps the workspace closed. Only its answer is part of the chat.
- The Decider (`apps/engine/src/decider.ts`) is off until the user turns it on, runs like a reviewer and never with a key. It never decides about the main branch, production, publishing, deleting data or history, money, keys, passwords or accounts. The rest, also how the product behaves and looks, it decides by its own judgment, as the owner decided on 2026-12-08: no list of words or topics, only as sure as the user asked and with reasons Vecdo found. What the user said is theirs it leaves to them, and it writes in their language. Answering a question is no permission.
- Vecdo is `AGPL-3.0-only`, also offered under commercial licenses. Code from elsewhere comes in only under a license that allows both, like MIT, BSD or Apache-2.0, with its notice. A pull request of someone else is merged only when its status "CLA" is green.

## Database
Change `apps/engine/src/schema.ts`, then run `pnpm --filter @vecdo/engine db:generate --name <what>`. Never edit a migration that is on `main`.
