# What the engine needs for the screens

The screens of the app are drawn in the Figma file "VECDO Code" (file key `L5dben5B25w0p9We5ZZmss`), page "Screens". The parts they are made of are on the page "Components". This file lists what the engine and `packages/protocol` must give, so that a client can draw those screens. All screens on the page are confirmed by the owner: 1 to 5 on 2026-12-04, the rest on 2026-12-05 (3 was drawn again and confirmed that day too). The app UI itself is built only when the owner says so. This work is only the engine, the protocol, the adapters and their tests.

Written on 2026-12-05 against `main` at `d00a51b` (pull request 7, Antigravity). Brought up to date on 2026-12-05 against `main` at `636d808` (pull request 13): each part says whether it is **done**, **partly done** or still **to build**, and the decisions of the owner from that day are in it. The same state is in the system design (`.context/artifacts/system-design/` of the bujumbura workspace, tab "ထပ်ဖြည့်ရန်") and in `.context/plan.md` there. Check the code again before you start, it may have moved on.

**Built and merged on 2026-12-05 and 2026-12-06, after the owner said to start:** #15 part 5 and `Decision.accountId`, #16 part 7 without "Use Chrome" and AI credits, #17 part 8, #18 folders without git (part 11) and the last used login (part 4), #19 a test that waited too briefly, #20 parts 3 and 4, #21 part 2, #22 part 9 without the terminal, #23 `keyHint` (part 6) and `chat.rename` (part 10), #24 the terminal of part 9 with `node-pty`, #25 the first chat titles by the agent (part 10) and #26 the `spend` decision for keys (part 6), all merged on 2026-12-06. Then #27 a fix of the terminal (a closed one is reported as closed, a shell that ignores the hangup is killed, the engine waits for every shell), #28 the branches of part 11, and #29 "Connect git" and undoing an apply, the last parts of part 11, all merged on 2026-12-06. The same day the owner said to start the desktop app (`apps/desktop`, Electron and React), screen by screen, beginning with screen 9 First launch. It uses `agent.list`, `import.scan`, `account.add`, `account.login`, `project.add` and `settings.set` as they are; the only change to the protocol is `AGENT_NAMES`, the program names like "Claude Code". "Spends money" is always on there, like "Deletes files or data", as AGENTS.md says, though the screen draws a box that can be unticked.

**Order proposed to the owner** (the owner said to start): 1. live updates and chat status (part 5, with `Decision.accountId`), 2. accounts: remove, rename, "Working on", CLI paths (part 7), 3. the Decision Box: "Always allowed" and the switches (part 8), 4. folders and branches, folders without git (part 11, after the owner chooses A or B), 5. the limits popover and the model menu (parts 3 and 4), 6. the context window (part 2), 7. the rest of the tool panel (part 9), 8. the rest of API keys, chat titles (parts 6 and 10). Then the desktop app, screen by screen. No code is written for any of this until the owner says to start.

## Rules that still count

From `AGENTS.md`, and what the owner decided:

- Clients only talk to the engine through `packages/protocol`. Everything below that a screen shows must come from a method or an event there.
- `packages/*` use web APIs only. A pure function that every client needs (like `percentLeft`) goes in `packages/protocol`.
- `apps/engine` runs on Linux too and does not import Electron.
- An event is stored before it is sent. `seq` has no gaps inside a chat.
- Clients create the ids. Repeating a request must not repeat the work.
- No Claude, ChatGPT or Google login tokens are read or stored. Sign-in stays in the official CLIs.
- Plans, models, effort levels, limits and context sizes come from the official CLIs. Do not write a list of models or levels into the engine.
- Going on with another account at a limit stays off until the user turns it on. Another family, another model or an API key is never chosen without asking. Nothing that costs money is used without asking.
- Agents start only through `apps/engine/src/guard.ts`. Adapters call `permit` before every command and `ask` for every question. The user can always answer in their own words.
- Everything specific to one CLI stays in its adapter in `apps/engine/src/adapters`.
- After a change to `apps/engine/src/schema.ts` run `pnpm --filter @vecdo/engine db:generate --name <what>`. Never edit a migration that is on `main`.
- Before saying something is done, check it as the beginning of `AGENTS.md` says.
- Tests never use the real data in `~/vecdo`.
- Commits and pull requests are by Myat Min Lu. Merging to `main` needs the owner's yes.

## What the engine gives already

| On the screen | Comes from |
|---|---|
| Accounts with name, plan, email, signed in | `account.list`, `Account.info` (`plan`, `email`, `signedIn`) |
| "Left now", "Left this week", "resets 4:10 pm" | `AccountInfo.limits` (`LimitWindow`: `period`, `model`, `usedPercent`, `resetsAt`), filled by `account.check` |
| The percent in the account button | `percentLeft(limits, model)` in `packages/protocol` |
| The models of an account | `AccountInfo.models` |
| Going on with another account at a limit | `Settings.autoSwitch`, the runner picks the same family with the most left |
| "Claude Personal reached its limit…" | the `account.switched` event |
| The chat, tool lines, timestamps | `chat.watch`, `ChatEvent.at`, `tool.started` and `tool.finished` with `ToolKind` |
| Questions and permissions in the chat and the Decision Box | `decision.list`, `decision.answer`, `decision.asked` and `decision.answered` events |
| Undo | `turn.undo` |
| Branch in the title bar | `Workspace.branch` |
| Rules and notes | `context.read`, `context.write` |
| Check again, sign in again | `account.check`, `account.login` |
| Effort of a model and a message (part 1) | `Model.efforts`, `Model.defaultEffort`, `turn.start` with `effort`, `Turn.effort` |
| Changes of a task (part 9) | `Workspace.base`, `workspace.changes`, `workspace.diff` |
| Checks under the changes (part 9) | `check.waiting`, `check.started`, `check.finished`, `checks.get`, `checks.set` |
| Why a command of an agent has not begun yet: it waits for the tests and builds of others, for the computer, or for a place among the agents that the user allows at once | `Chat.held` (`what`, `since`, `waitsFor`). No screen has it yet: the owner sees it first |
| A review in a clean session | `Settings.review`, `Settings.reviewer`, `review.started`, `review.finished` |
| API keys with a budget (part 6) | `Account.kind`, `Account.budget`, `Account.spent`, the `cost` event |
| Skills and tools | `skill.list`, `mcp.list`, `mcp.add`, `mcp.login`, `mcp.remove` |
| First launch (part 10) | `agent.list`, `import.scan`, `import.chats`, `import.open`, `Chat.continues` |
| What the work of a task left running, like a server: that Vecdo or the user stopped it, or that it still runs | `programs` of a `notice` (`name`, `ports`, `ended`, `id`, `loses`, `byUser`), whose words the chat shows. "Start again" is a reply of the user to that notice, with the words of `startAgain` |
| "Stop" in that line and in the tab Computer, and whether any of it ends by itself | `leftRunning.stop` with the ids, which the tab has from `own` in `computer.look`, also in a row with the `count` 0, whose task left only containers or simulators, and `isSameLeft` for two of them, because a later look may say a little differently when the same thing began; `Settings.leftRunning` |
| The charts of the tab Computer | `history` of `computer.now`, `cpu.user`, `cpu.name` and `graphics`, and `holds` of `computer.look` |

## What to add

The parts are in the order the screens need them. Each part says what the screen shows, then what to add. Where a CLI was not tried yet, it says so. Try it on a real account (`apps/engine/test/live.test.ts`), then write what it answered into the fake CLI in `apps/engine/test/fakes`, so the normal tests cover it.

### 1. Effort

**Done** in pull request 9, as written below.

**Screens:** the account and model button in the composer ("Opus 5.5, high"), the menu "Menu / Effort" (Low, Medium, High, Extra high, Max, with the line "More effort gives better answers, but uses up the plan faster"), the effort next to each model in "Menu / Models" (screens 2, 2b, 2c, 6b), and "Effort" in "12 Settings, Antigravity".

**Protocol:**

- `Effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max'])`. The screen says "Extra high" for `xhigh`.
- `Model` gets `efforts: Effort[]` (empty when the model has no choice) and `defaultEffort: Effort | null`.
- `turn.start` gets `effort: Effort.nullable().optional()`. Without it the model's default is used.
- `Turn` and the `turn.started` event get `effort`, so the chat can show which effort a message used.

**Per CLI:**

- Claude Code 2.1.337: the flag `--effort low|medium|high|xhigh|max`. The answer to `initialize` (already read in `claudeInfo`) has `supportsEffort` and `supportedEffortLevels` for each model. These names are in the CLI, but the real answer was not looked at yet.
- Codex 0.174.0: `turn/start` takes `effort` ("for this turn and the turns after it"). `model/list` gives `supportedReasoningEfforts` and `defaultReasoningEffort` for each model. Run `codex app-server generate-json-schema --out <folder>` to see the exact shapes.
- Antigravity 1.5.24: the flag `--effort low|medium|high|xhigh|max`. Not tried: whether `agy acp` can change it within a session, and whether `agy models` says which levels a model has. If it cannot change within a session, the adapter starts the agent again with the new flag, and goes on with the same conversation.

**Done when:** a turn runs with the effort that was asked for, on all three CLIs, and the levels of each model come from the CLI.

### 2. Context window of a chat

**Built** (pull request after #20): the event `context.updated { usedTokens, windowTokens }` and `Chat.context { usedTokens, windowTokens, at }`, as written below. Clients that watch get a chat change with every new number, also in the middle of a turn. The events of a reviewer are not part of the chat, so its clean session does not change the numbers. `context.compacted` is not built, because no screen draws it yet. In the terminal, `/status` has a row "Context", like "180k of 1M used, 82% left". What each CLI gives:

- Codex: `thread/tokenUsage/updated` after every request, with `last.totalTokens` of `modelContextWindow`. These are the two numbers that the Codex screen uses too (`last_token_usage` and `model_context_window` in `codex-rs/tui`). Its percentage first takes 12,000 tokens off both, which it always has, so it can read a few points higher than "used of window" here.
- Claude Code: at the end of a turn, what the last request of the main agent sent and got back (input, cache creation, cache read and output tokens), of the `contextWindow` of its model in `modelUsage` of the `result` (the largest one when the name is not there). Subagents, and messages that the CLI makes itself (`<synthetic>`), do not count. `get_context_usage` is not needed for it.
- Antigravity: `usage_update { used, size }`.

**Screens:** the top part of the popover "Menu / Limits" on screen "2d Limits and context": "This conversation · Context · 82% left · 180k of 1M used · Summarized when full".

**Protocol:**

- A new agent event `context.updated { usedTokens: int, windowTokens: int | null }`. It is stored and numbered like every other event.
- `Chat` gets `context: { usedTokens, windowTokens, at } | null`, the newest one, so the sidebar and the button do not have to read the whole chat.
- If you add an event for "the CLI summarized the conversation", call it `context.compacted`, so the chat can show a quiet line. It is not drawn yet.

**Done when:** after a turn the chat has a `context.updated` event from each CLI, and a client that starts watching late still sees the newest numbers through `Chat.context`.

### 3. The limits popover

**Built** (pull request after #19): `LimitWindow.minutes` from every adapter (Claude 300 and 10,080, Codex `windowDurationMins`, Antigravity 5h, weekly and the calendar month before the reset), `runsOutAt(window, now)` with the average speed of the whole period (the engine keeps no earlier checks), and one rule for "Then" and for the menu of "Used up": `loginsByLeft(accounts, family, model)` and `nextAccount(accounts, from, model, tried)` in `packages/protocol`, which the runner and the CLI use as well. No `account.next` request: a client has the accounts with their limits already, and knows `Settings.autoSwitch` and whether an account is a key. The engine checks the account a turn ended on (at most once a minute, always after a failure) and every five minutes while it works, so limits stay fresh, and clients hear it through `engine.watch`.

**Screens:** "2d Limits and context", and the three variants of "Menu / Limits":

- Two limits: "Claude Work · Max plan · 5 hours · 12% · Runs out 3:30 pm · Resets 4:10 pm", then "Week · 54% · Lasts until it resets · Resets Tue 8:00 am", then "Then · Claude Personal · 79%".
- One limit (only a weekly one, like the Codex Free plan): "Week · 36% · Lasts until it resets", then "Then · Codex Work · 65%".
- Budget (an API key, see part 6): "This month · $31 · $19 used so far · Resets 1 January · Then Vecdo asks you".

- Used up (screen "2e Out of usage"): the account is at 0% and Send was pressed. Nothing is sent. The usage button bounces and this menu opens with "Ran out 3:30 pm" and "Send it with another account", followed by the other accounts of the same family and what each has left. They are sorted by `percentLeft` for the model in use, most left first, and the first one is suggested. Accounts with the same percent keep the order of the Accounts page. Use the same rule as `#nextAccount`, so the suggestion here and the automatic switch never disagree. A click sends the message with that account, through the normal `turn.start` with another `accountId`. The line in the chat ("Claude Work reached its 5-hour limit at 3:30 pm") is the `turn.failed` event with the reason `limit`. With `autoSwitch` on, nothing bounces and no menu opens: the message goes on with the next account by the same rule, and the chat shows the quiet line about the account.

All numbers say what is left, never what is used. The usage button sits right before Send, apart from the account button. Its ring shows the limit with the least left, which is what `percentLeft` gives already. A client must be able to tell that the account is at 0% before it sends anything, from `account.list` and without a request that uses the plan.

**Protocol:**

- `LimitWindow` gets `minutes: int | null`, the length of the window. The screen makes "5 hours", "Week" or "This month" from it. Codex gives `windowDurationMins`. For Claude Code the adapter knows that `session` is 300 minutes and `weekly` is 10080. For Antigravity the `usage --json` buckets are named 5h, weekly and monthly.
- A pure function `runsOutAt(window, now): number | null` next to `percentLeft`. It takes the speed so far (`usedPercent` since the window began at `resetsAt - minutes`) and says when it reaches 100%. `null` means it lasts until it resets. If the engine keeps earlier checks, a speed from the last hour is better than the average of the whole window. Write in its comment which one it is.
- A way to know "Then": which account would go on when this one reaches its limit. Either a method `account.next { accountId, model } → { account: Account | null, why: 'switch' | 'auto_switch_off' | 'none_left' | 'ask' }`, or a pure function with the same rule as `#nextAccount` in `apps/engine/src/runner.ts`. There must be one rule, not two copies. `accountWithMostLeft` in `apps/cli/src/tasks.ts` is nearly a second copy already. Let the CLI use the shared one too. With `autoSwitch` off the screen says that the task stops and asks. For an API key it says "Then Vecdo asks you".

**Engine:**

- Keep the limits fresh without the client asking all the time. Check an account after each turn that ended on it, and at most every few minutes while it works. A check uses nothing of the plan.
- Tell clients when an account changed (see part 5), so the ring moves by itself.

### 4. The model menu

**Built:** `Settings.lastUsed` in #18 (for each family the login, model, effort and time of the last message, only logins; that is `lastAccount` below, with the model and effort as well), and in the pull request after #19 `Settings.modelOrder` (keys made by `modelKey`, like `claude:opus`), `Settings.defaults` for "Model for new tasks", and one rule for the model of a new task, `newTaskModel(account, defaults)` in `packages/protocol`, which the CLI uses instead of its own (`vecdo models`). A new task starts with the login that the user set for new tasks (`Settings.startsOn`), else with the last used one, and with the "Model for new tasks" of its agent when the account offers it, else with the model that the user last used with that agent. `newTaskStart(accounts, settings)` says it all.

**Screens:** "Menu / Models" on screens 2, 2b ("Moving a model"), 2c ("Searching models and accounts") and 6b. One list with the models of all signed-in families (for example Opus 5.5, Fable 5.2, Sonnet 5.5, GPT-6.2 Sol, Antigravity default, Haiku 5.5). Each row has a drag handle, the effort and a shortcut (⌃⌘2, ⌃⌘3 …). The row "Account" opens "Menu / Accounts" (accounts by family with what is left, API keys with the dollars left, "Add account"). The row "Effort" opens "Menu / Effort". One search finds both models and accounts.

**Protocol and engine:**

- `Settings` gets `modelOrder: string[]`, keys like `claude:opus`. The shortcut is the place in this order, the client works it out. The order never makes the system choose a model by itself.
- When the user picks a model of another family, the composer takes the account of that family that was used last. Keep it in `Settings` (`lastAccount: Partial<Record<Family, Id>>`) or work it out from the turns. Both are fine, but it must not need a scan of all chats.
- `Settings` gets `defaults: Partial<Record<Family, { model: string, effort: Effort | null }>>`, for "Model for new tasks" on the settings screens 10, 11 and 12. That row in each agent tab is the only place for it; the settings menu has no "Default models" page any more.
- The `setting` table keeps JSON by key, so new settings need no migration. `Settings` and `settings.set` in the protocol must still be changed.
- The CLI already has a default model and a default account (`vecdo accounts add … --default`, `defaultModel` in `apps/cli/src/tasks.ts`). Move that rule to where the app can use it too, do not write a second one.

### 5. Changes that clients hear about by themselves

**Built in #15.** `engine.watch {}`, then `change` messages with the whole object: `settings`, `account`, `project`, `workspace`, `chat`, `mcp`, `allowed` (#17) and `removed { what, id }`. Decisions come as `decision` messages to every client as before, now before the events and chats that name them. `Chat.status` uses the names of a turn plus two: `new`, `running`, `waiting`, `finished`, `failed`, `stopped`, `interrupted` (not `working` and `done` as first written below), and `waitingFor` and `updatedAt` are as written.

**Screens:** the sidebar on every screen (component set "Shared sidebar components"): "Accounts 9", "Skills and tools 12", "Decision Box 4", the list "Open" with each chat, what it waits for ("Push and open a pull request", "Which dark background?", "Spend about $4") and how long ago ("2m"), and "Projects" with the number of chats.

Today only one chat can be watched (`chat.watch`). A sidebar would have to ask again and again.

**Protocol:**

- A method like `engine.watch {}` that sends changes as they happen: an account changed (new check, signed out, removed), a chat changed (new turn, ended, waits for a decision), a decision was asked or answered, a setting changed. These are not chat events, so they need no `seq`. A client that connects again reads the lists again first.
- `Chat` gets `status` (`working`, `waiting`, `done`, `failed`, `stopped`), `waitingFor: { decisionId, title, category } | null` and `updatedAt`.

### 6. API keys with a monthly budget

**Screens:** "4 Accounts" (API keys: "Main · Up to $50 a month · $31 · resets 1 January"), "13 Settings, API keys" ("Claude API, ends in 7Qx2", "$31 left", "Kept in the Keychain on this Mac", "Monthly limit: $50, then the task stops and asks you", "Replace key", "Remove key", "Ask before a task uses a key: Always on", "Monthly limit for new keys"), "Menu / Accounts" and the Budget variant of "Menu / Limits". In the Decision Box: "Spend about $4 to translate 38 pages?" with "Don't spend" and "Spend up to $4".

**Partly done** in pull request 8, for Claude: `Account.kind` (`login` or `key`), `budget` (dollars a month) and `spent` (this month), the key in the keychain (`security`), never in SQLite or a log; the money comes from `cost` events (Claude Code's `get_usage` while it works), the runner stops a turn that goes over the budget, and `--max-budget-usd` is a second net. A key is never chosen by the runner. `keyHint`, the last 4 letters of a key, is built in the pull request after the one of part 9, also when a key is replaced (`account.change`); the terminal says "API key …7Qx2". The decision category `spend` is built in the pull request after the one of the chat titles, as the owner decided on 2026-12-06: before a task spends anything with a key it asks "Use the key \"Main\" for this task, up to $5?" (`Spend up to $5`, `Don't spend`, or another amount in the user's own words, also with Burmese digits). The cap is $5, or what is left this month when that is less; more than is left this month is not allowed, and a notice says so. Each answer is kept (`key_allowance`), and a task spends with that key only what was allowed, across its turns: the CLI gets the rest as `--max-budget-usd`, and the engine stops it at the cap and asks "This task has spent the $5 allowed with \"Main\". Spend up to $5 more?" More goes on with the same turn; `Don't spend` ends it as stopped, with a notice. Still to build: keys for Codex, keys on Linux (Secret Service; until then the engine says clearly that secrets only work on macOS), and a test with a real key (only a pretended API on this computer so far). The shape below (`budget: { monthlyUsd, spentUsd, resetsAt }`) was the first idea; what is built has `budget` and `spent` as numbers, and the month is the calendar month.

**Protocol and engine:**

- An account is either a login or a key: `Account.kind: 'login' | 'key'`. A key account has `keyHint` (the last 4 characters), `budget: { monthlyUsd, spentUsd, resetsAt }` and the agent that runs it (Claude Code for a Claude key).
- The key itself is kept in the system keychain (`security` on macOS), never in SQLite, never in a log, never sent to a client. The engine must run on Linux too: there use the Secret Service (`secret-tool`), or say clearly that keys are not ready on Linux yet.
- Count the money per key and month. Claude Code's `result` message should have `total_cost_usd`. The fakes do not have it yet, so look at a real answer first. `--max-budget-usd` can stop a turn at a sum.
- A new decision category `spend`. Using a key always asks first. The runner never moves to a key by itself, also not with `autoSwitch` on. (Built, see above.)
- **Answered by the owner on 2026-12-06:** no estimate. The decision asks for a cap, like "Use the key Main for this task, up to $X?", the user can change X, it becomes `--max-budget-usd` of the task, and the task stops there and asks again.

### 7. Accounts and agents

**Partly done:** `agent.list` in pull request 13, as `{ family, path, version, defaultLogin }` (`path: null` means not installed, `defaultLogin: { signedIn, email, plan } | null`). Built in #16: `account.rename`, `account.remove` (refused while it works; only marked as `removedAt`, `account.list { removed: true }` for names in old chats; its login folder stays so that its chats can go on with another account; a key leaves the keychain), `Settings.cliPaths` (a whole path to a program, used for runs, checks, sign-ins and `agent.list`). "Working on" needs no field: the chats that are `running` or `waiting` with the account in `lastTurn`. Still to build: "Use Chrome", and how AI credits are kept from being used.

**Screens:** "4 Accounts" ("Working on: 2 tasks"), "10 Settings, Agents", "11 Settings, Codex", "12 Settings, Antigravity", "5 Add account", "9 First launch".

**Protocol and engine:**

- `account.remove { id }` and `account.rename { id, label }`. Remove keeps the turns of the past readable (they keep the account id), and never deletes the CLI's own login folder of a login the user had before Vecdo.
- "Working on": which chats an account works on now. Either a field on `Account`, or work it out from `Chat.lastTurn`. It must not read every chat.
- "Its own folder: ~/vecdo/accounts/claude-work" is `Account.home` already. "Signs in with Claude Code, in your browser" is a text of the client.
- The CLIs on this computer: `agent.list → [{ family, installed, path, version, defaultLogin: { signedIn, email, plan } | null }]`. The screens show "Claude Code on this Mac: ~/.local/bin/claude, version 2.1.336" with "Choose another", and on the first launch "Signed in, Max plan", "Not signed in" or "Not installed". The adapters find the CLI with `findCli` in `apps/engine/src/agent-process.ts` now. "Choose another" needs a stored path per family (`Settings.cliPaths`) that `findCli` reads first.
- Codex shows "Models: 8 with this plan". That is `info.models.length`.
- "Ask before a task uses AI credits: Always on" on "12 Settings, Antigravity". AI credits of Antigravity cost money, so a task never uses them by itself, the same rule as for API keys: it asks first, as a `spend` decision (part 6). How Antigravity is told not to use them, and how Vecdo sees that it would, is not known yet. Find out on a real account first.
- "Use Chrome" for Claude Code is the flag `--chrome`. Keep it per family in `Settings`. "Use a browser" for Codex is drawn, but how Codex does it is not known. Find out first, or leave it out.

### 8. The Decision Box

**Screens:** the Decision Box block in the sidebar of every screen, the decision card in a chat (screens 1 and 8b), and "3 Decision Box". The owner decided and confirmed on 2026-12-05:

- A chat that waits for a decision moves from its project in the sidebar into the Decision Box block, with what it waits for ("Push and open a pull request"). When the decision is answered, it moves back to its project. A chat is never shown in both places.
- The decision is answered in the chat, with the card above the composer. "1 of 4 ›" in the card goes to the next waiting chat.
- "3 Decision Box" (the "Open" of the block) has no waiting list: only the tabs "Decided 37", grouped by day ("Today 4", "Yesterday 3"), and "Always allowed 3".
- For this, a client needs `Chat.status` and `Chat.waitingFor` (part 5), and the decisions of the past with their outcome ("Allowed", "Not allowed", "Allowed up to $2", "Answered 'MMK'").

A decision shows who asks ("Claude Work"), the chat and the project ("Upgrade Next.js in shop-web"). Answered ones show "Allowed", "Not allowed" or "Answered 'MMK'" and the time. The first launch screen and the settings tab "When to ask" have switches: "Deletes files or data: always on", "Pushes, merges or deploys", "Publishes something", "Spends money". Everything else runs without asking.

**Built in #15 and #17.** `Decision.accountId` (#15). In #17: the fourth answer `PERMISSION.always` ("Always allow in this project"), stored commands named `allowed` instead of `rule` (rules are the coding rules of the user in Vecdo), so `allowed.list { projectId? }` and `allowed.remove { id }`, a `notice` in the chat when a stored command lets something run, `Settings.askBefore { push, publish }`, a policy that finds every concern of a line (`concernsOf`) so that a switch only lets through what it covers, and the narrowed "Allow for this task" (the owner said ok on 2026-12-05). Below is how it was planned; the names above are the real ones.

**Protocol and engine:**

- `Decision` gets `accountId`, so the box does not have to read the turn.
- **The owner decided (2026-12-05): "Always allowed" is this one command in this project.** A permission gets a fourth answer for it. It stores a rule `{ projectId, category, command }` with the whole command as the user saw it (`detail`, without the shell around it), and later only exactly the same command in the same project runs without asking; another branch, another option or another file asks again. For a tool of an MCP server the rule is that one tool in this project, because its arguments differ every time. `rule.list` and `rule.remove` serve the tab "Always allowed". `apps/engine/src/decisions.ts` reads the rules before it asks. A rule can never be made for the categories `data` and `history`, so that answer is not offered there.
- The switches of "When to ask" as settings that `policy.ts` reads: "Pushes, merges or deploys" and "Publishes something" can be turned off. Deleting files, data or git history and spending money are always asked (`AGENTS.md`: nothing that costs money is used without asking), so "Deletes files or data" and "Spends money" have no off switch. "Spends money" must look like "Deletes files or data" (always on), as the API key and AI credit rows of screens 12 and 13 do ("Always on"). Where the first launch screen or "When to ask" draws it as a switch that can be turned off, the screen has to change.
- **The owner said ok (2026-12-05), built in #17:** "Allow for this task" compares the question (category and title), not only the category, so allowing "Push to the server?" no longer lets "Merge the pull request?" pass.

### 9. The tool panel: changes, files, terminal

**Partly done:** `Workspace.base`, `workspace.changes` and `workspace.diff` in pull request 9, and the checks the engine runs itself in pull request 11 (`check.started { name, command }`, `check.finished`, `checks.get`, `checks.set`, found in the scripts of the project or set by the user). In the pull request after the one of part 2:

- `about { path, from, to }` for `turn.start`, kept by the `turn.started` event and by `Turn.about`. The agent gets "The user has selected lines 5 to 8 of src/page.tsx, numbered as the file is now, and writes: …" (`askedAbout` in `instructions.ts`), and `brief.md`, `progress.md` and `conversation.md` say "(About lines 5 to 8 of src/page.tsx)" before the message. The path has to be inside the task, and the first line comes before the last. The terminal shows "src/page.tsx 5–8" above the message, and `/retry` keeps it.
- `workspace.files { id, path? } → [{ name, kind, changed }]`, folders first, and `workspace.read { id, path } → { text, isCut }`. Both read the same tree of the task as `workspace.changes`, so what `.gitignore` leaves out (like `.env`), `.git` and anything outside of the task cannot be listed or read, also when a client asks for it by name. For a folder without git, what its history leaves out (like `node_modules`) is not there either. `text` is `null` for a file that is not text and for a link, and a file over 400 KB is cut after its last whole line.

- The terminal, after the owner chose `node-pty` on 2026-12-06 (pull request after the one of `keyHint`): `terminal.open { id, workspaceId, cols, rows } → { output }`, `terminal.write { id, data }`, `terminal.resize`, `terminal.close`, and the messages `terminal.output { id, data }` and `terminal.exited { id, exitCode }` (`null` when it was closed or a signal ended it; a shell that ignores the hangup of a close is killed after 3 seconds, and the engine waits for every shell when it stops) for the clients that have opened it; `EngineClient.onTerminal` gets them. A login shell of the user in the folder of the task, with the environment of the engine without the settings of the agents (like `cleanEnv`), `TERM=xterm-256color`, and `LANG` UTF-8 when none is set. Opening the same `id` again, from any client and also after a lost connection, gives the same shell and the last 100 KB of what it showed (kept in memory only, never stored). A terminal that no client has open ends after 10 minutes, and all end with the engine. A client that falls 1 MB behind makes the shell wait instead of filling the memory. The pinned version is `1.2.0-beta.19`, the one VS Code uses: the stable 1.1.0 ships `spawn-helper` for macOS without the executable bit, which fails with pnpm (node-pty issues #850 and #919). The beta has ready binaries for macOS, Linux and Windows, on x64 and arm64; its install script only compiles on other systems, which needs python3, make and g++.

**Screens:** "8 Review changes", "8b Asking about lines", "8c Terminal in the panel", "8d Files in the panel" and "8e Opening a tool". The owner chose this layout and confirmed the screens on 2026-12-05 (option A of three, like the panel of Claude Code):

- The panel button at the right of the title bar opens one panel on the right of a task. There is no "files changed" button and no terminal icon in the title bar any more.
- Each tool that is open is a tab in the panel: "Changes 3", "Files", "Terminal". The "+" opens "New tab", the list of tools with their shortcuts: Changes ⇧⌘D, Files ⇧⌘F, Terminal ⌘J, and Browser ⇧⌘B.
- Changes lists each file with its folder and the lines added and removed ("+4 −3"), with "3 files changed +11 −8" above, and the checks under them ("The build passes", "All 212 tests pass", "No type errors").
- A click on a file (in Changes or Files) opens it as a tab next to "Chat" inside the task ("Chat", "page.tsx ×"). The chat is always one click away.
- Lines of a diff can be selected. "Ask about these lines" puts a reference ("page.tsx 5–8") into the composer above the text. The question is sent like any message, the answer comes in the chat, and the sent message shows the same reference.
- Decisions are asked in the chat, as on screen 1 ("Push the branch and open a pull request?"), and in the Decision Box. The panel never asks.
- Which tabs are open is the client's own state. The engine does not keep it.

**Protocol and engine:**

- `Workspace` gets `base`, the commit it started from.
- `workspace.changes { id } → [{ path, added, removed, status }]` compared with `base`, and `workspace.diff { id, path }` with the lines of one file. Both read git only (for a folder without git, Vecdo's own history, see part 11).
- Checks run by the engine, not claimed by an agent: stored chat events `check.started { name }` and `check.finished { name, ok, summary }`. Which commands to run comes from the project (its scripts, its `AGENTS.md`) and is kept per project. This is the "quality gate" of `.context/plan.md`.
- A question about lines is a message with a place: `turn.start` gets `about: { path, from: int, to: int } | null` (new line numbers of the diff), and the `turn.started` event keeps it, so the chat can show the reference again. The instructions tell the agent which file and lines the message is about.
- Files: `workspace.files { id, path } → [{ name, kind: 'file' | 'folder', changed: boolean }]`, one folder at a time, and `workspace.read { id, path }` for the text of one file. Read only; leave out what `.gitignore` leaves out. `changed` comes from the same comparison as `workspace.changes`, so a folder is changed when a file under it is.
- Terminal: a shell of the user in the task's folder, run by the engine, because clients only talk to the engine. Something like `terminal.open { id, workspaceId, cols, rows }`, `terminal.write { id, data }`, `terminal.resize { id, cols, rows }`, `terminal.close { id }`, and output as `terminal.output { id, data }`. This output is not a chat event: it has no `seq` and is not stored. It is the user typing, not an agent, so it does not go through `permit`. It needs a pseudo terminal on macOS and Linux; choose the library with the owner first, as it is a new dependency.
- Browser: the app shows the pages itself (`apps/desktop/src/main/browser.ts`), one for each task, with one store of cookies kept for all of them. The engine needs nothing for the user's own browsing. Agents are to reach the same pages through tools of the hub, which come next.

### 10. Later: teams, first launch (done), titles

These screens are drawn, but need larger parts of the engine that are not planned in detail yet. Write down what they need, build them later.

- **The router** (chat line "One agent and a review. The upgrade touches the same files, so it does not split", screen "6c Team suggestion"). Built in pull request 12 is only the part after the work: when a turn changed only documentation, there is no review (a `notice` says so), otherwise an agent in a clean session reviews (`review.started`, `review.finished`). The team route needs a scout before the work and comes with teams: an event like `plan.chosen { mode: 'one' | 'review' | 'team', reason }`. A team is suggested as a decision (a new category `team`) with the parts, the account for each part and what that account has left, a reviewer, and the answers "Use one agent", "Start the team" or the user's own words.
- **Teams** (screen "7 Team"): members with their account, role (leads the team, works, reviews), what each does now ("Building the empty state"), their branch and number of changed files, why one waits ("Starts when saving and loading is done"), and the to-dos ("2 of 7 done"). Messages to one agent with `@name`. The composer of a team looks like every other composer: it shows the account, model and what is left of the agent the message goes to, the lead by default ("Claude Client, Opus 5.5, high, 100%"), and the agent named after `@` while one is named. The to-dos the screen shows must come from the database, not from what an agent claims.
- **One agent of a team** (screen "7b One agent in a team", chosen and confirmed by the owner on 2026-12-05): a click on a member card opens that agent as a tab next to "Team chat". The tab shows only that agent's messages and activity, a line with its account, branch and files, and "Pause" and "Stop this part" for that agent alone. Its composer writes only to that agent and shows its account, model and what is left, so changing the account or model of one part uses the normal button. For this, every chat event of a team needs the part it belongs to (`partId`), `turn.start` needs a `partId` to write to one part, and there are methods to pause, go on with and stop one part (for example `part.pause`, `part.resume`, `part.stop { partId }`). Stopping a part keeps its branch and changes; the lead hears that the part was stopped.
- **First launch** (screen "9 First launch"): **done** in pull request 13. `import.scan` finds the git repositories that have Claude Code and Codex chats, with their path, worktrees, families, number of chats and the last time they were used, and whether they are a project of Vecdo already; Vecdo's own workspaces are left out. `project.add` brings in those the user picks. `import.chats` lists the chats of a project, and `import.open` continues one as a task in a workspace of its own (`Chat.continues`). The old chats stay where they are, so this only reads them. Not yet: chats of Antigravity, and the "Ask me before" switches of that screen (part 8).
- **Terminal**: it is a tab of the tool panel now, not a button in the title bar. See part 9.
- **Chat titles:** the sidebar shows short titles ("Upgrade Next.js") made from the first message. `chat.rename { id, title }` is built in the pull request after the one of part 9; the branch and folder of the task stay as they are. Today the client makes the first title, the terminal from the first line of the first message. The owner decided on 2026-12-06 that the agent of the chat writes a short first title after the first answer, although it uses a little of the plan. Built in the pull request after the terminal: after the first turn that finishes, while nobody has given the chat a title, the same account and model (effort `low` when the model has it) answer `titleRequest` in a clean session that may only answer, without the hub and without commands. The title is the first line of the answer without marks around it, at most 60 letters, in the language of the user. Its words are not part of the chat; clients hear the chat change. Never with an API key, which costs money, and never after a title of the user (`chat.rename`) or one of the agent. Only the real engine does it (`titles: true` in `main.ts`), not tests whose agents are pretended.
- **Search** in the sidebar, and the settings tabs "Usage", "Notifications", "Skills and tools": not drawn in detail yet.

### 11. Folders and branches of a new conversation

**Screens:** the line under the composer on "6 New conversation" and "6b" ("shop-web", "New branch from main"), "6d Choosing a folder" ("Menu / Folders"), "6e Choosing a branch" ("Menu / Branches") and "6g Folder without git" ("Monthly reports · No git · Vecdo keeps the history"). A repository has the icon Icon/Repository, a folder without git has Icon/Folder, also in the sidebar. The owner confirmed these screens on 2026-12-05.

**Folders without git built in #18**, with way A, which the owner chose on 2026-12-05: `Project.git`, `project.add { create }`, the history in `~/vecdo/folders/<projectId>.git` (not `~/vecdo/history`, which Claude's shared conversations use), a worktree for each task from the folder as it is then, `workspace.apply { id, keep }`, agents told that they work in a copy, `vecdo apply` and `/apply`. The home folder, the root, Vecdo's data and folders that hold it cannot be projects. **Branches built** in the pull request after #26 and the fix of the terminal: `Project.branch` (read again from git whenever projects are listed or added, and clients hear when it is another one) and `Project.usedAt` (when a task of it was made or got a message; older projects get the time of their newest task or message from the migration). `project.branches { projectId }` gives the local branches newest first, as `{ name, current, updatedAt, checkedOutIn, workspaceId }`: `checkedOutIn` is the folder that has the branch, so "Or work on a branch" lists those where it is `null`, and `workspaceId` names the task whose folder has it, like the branches Vecdo makes for tasks. `workspace.create { from, branch }` as written below: a branch that is checked out somewhere is refused with the folder or the task that has it, also one whose folder is gone (with the hint to run `git worktree prune`), and a name that git could read as an option is refused by the protocol. In the terminal: `vecdo new "…" --from <branch>`, `vecdo new "…" --branch <name>` and `vecdo branches`.

**"Connect git" and undoing an apply built** in the pull request after the branches. `project.connectGit { id, anyway }` runs `git init` and one first commit of the folder as it is, with the user's own git name (when git does not know it, the answer says how to set it), and leaves out packages like `node_modules` through `.git/info/exclude`, so no file is added to the folder. Nothing happens while a task of the folder works (`busy`), or while tasks have changes that are not in the folder yet: then the result names them and their files in `left`, so that a client can ask to put them in first or to connect `anyway`. A task made before stays a copy: `Workspace.copy` says so (the migration sets it for the tasks of folders without git), the agent still hears that it works in a copy, and `workspace.apply` still puts its changes into the folder. New tasks get branches. `workspace.unapply { id, keep }` takes the last apply of a task out again: the files it wrote or removed get back what they were before it, and a file that was changed in the folder since is a conflict until `keep` says `folder` or `before`. In the terminal: `vecdo git connect` (`--anyway`), `vecdo apply <task> --undo` (`--keep before` or `--keep folder`), and `/apply undo` in the screen.

**What the engine did before #18:** `project.add` only took a git repository that has a commit (`apps/engine/src/workspaces.ts`). `workspace.create` always makes a new branch in a folder of its own, from the commit the project is on now. Changes, undo and backups use git.

**The owner decided (2026-12-05):** the user does not choose where a task works. In a repository every task keeps getting a folder and branch of its own, as now, so that tasks running at the same time never touch each other's files. There is no "This checkout" choice and no button for it.

**Protocol and engine:**

- `Project` gets `git: boolean`, `branch: string | null` (the branch the folder is on now, "main" in the menu, `null` without git, which the menu shows as "No git") and `usedAt: int | null`. "Recent" in the menu is sorted by `usedAt`, newest first.
- `project.branches { projectId } → { name, current: boolean, updatedAt: int }[]`, the local branches with the time of their last commit ("Yesterday", "5 days ago"). The menu shows them under "New branch from". Branches that are not checked out anywhere are shown again under "Or work on a branch".
- `workspace.create` gets:
  - `from: string | null`: the branch a new branch starts from. `null` is the branch the project is on now, which is what happens today.
  - `branch: string | null`: go on with a branch that is there already, in the task's own folder, without a new branch. Git does not let two folders have the same branch. Do not offer a branch that is checked out somewhere else, or say which folder has it.
- The name of a new branch comes from the task, like `coupon-codes`, as now. Renaming it later from the title bar is for later.
- "Open a folder" is `project.add` with a folder the user picks. "New empty folder" makes the folder first.
- **The owner decided (2026-12-05): a new empty folder does not start with git.** It is a folder without git, like any other, and Vecdo never runs `git init` by itself. Only when the user says so ("Connect git", a button of the project and a command of `vecdo`) does Vecdo connect it: when no task of the folder runs and nothing of a task is left that is not in the folder yet (else it asks first to put it in or to drop it), it runs `git init` and a first commit with the user's own git name, following a `.gitignore` if there is one. From then on the project is a repository, and new tasks get a folder and a branch of their own.

**A folder without git:**

- `project.add` takes a folder that is not a git repository. The screen shows no branch button.
- Vecdo keeps the history of such a folder outside it, in a git directory under `~/vecdo` (for example `~/vecdo/history/<projectId>.git`), used with `--git-dir` and `--work-tree`. Nothing is written into the folder itself. Changes, the diff, undo and backups then work as they do for a repository. Leave out what a `.gitignore` in the folder leaves out, and large folders like `node_modules`.
- Agents still start only through the guard, and `permit` and `ask` work as for any task.
- **Two tasks in the same folder at the same time: the owner chose A (2026-12-05), built in #18.** If both changed the folder itself, they would write over each other's files, and the checks and undo of one would see the other. Two ways were put to the owner on 2026-12-05:
  - **A, recommended: every task gets a copy of its own.** When a task starts, Vecdo saves the folder as it is now in its history and makes a worktree of that under `~/vecdo/workspaces`, as for a repository, with a branch that only the history has. The agent works in the copy, and the guard keeps the existing files of the real folder from being changed or deleted (it may create new files anywhere, by its design). Checks, review and undo belong to that task alone. The changes go into the folder only when the user says so ("Put into the folder", like a merge): only the files the task changed are written, compared three ways (the folder when the task started, the copy, the folder now); a file that changed on both sides is shown both ways and the user decides. The folder is saved in the history before, so this can be undone too. Good: tasks run at the same time, the engine has one way for every project, an agent cannot change the user's existing files, and Vecdo writes nothing into the folder. Not so good: the user sees the changes in the folder only after "Put into the folder" (until then in Changes and Files).
  - **B, simpler: one task at a time.** A task works in the folder itself. While a turn of another task of the same folder runs, the next message waits in a queue and the chat says so. Undo turns back only the files of that turn, and asks when a later turn changed them too. The notes are given with their real paths, because nothing may be linked into the folder. Good: simple, and the changes are in the folder at once. Not so good: no tasks at the same time, the agent changes the user's real files directly, and the engine has a second way next to the worktrees.

## Not checked yet

- The effort fields of Claude Code's `initialize`, and the answer of its `get_context_usage`, which the context window does not need. The names were found in the CLI, the answers were not looked at.
- Whether `agy acp` can change the effort within a session, and whether Antigravity says which levels a model has.
- How Codex uses a browser ("Use a browser" on screen 11).
- The cost fields in Claude Code's `result` message when it runs with an API key.
