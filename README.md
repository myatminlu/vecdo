<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo/svg/vecdo-logo-horizontal-on-dark.svg">
    <img src="docs/brand/logo/svg/vecdo-logo-horizontal-on-light.svg" alt="Vecdo" height="56">
  </picture>
</p>

<p align="center"><b>Many agents. One direction.</b></p>

# Vecdo

A local-first desktop app that runs many coding agents at once, on several accounts, and moves work between accounts without losing it.

**Status:** early development, macOS only. Claude Code and Codex work on several accounts at the same time, and Antigravity on one, each task in its own git worktree. When an account reaches its limit, another one of the same kind goes on with the full context. A task can also move between the three agents, then the other one goes on from the notes of the task. Every agent on every account sees the same skills and the same MCP tools. After an agent has changed something, Vecdo runs the tests and other checks of the project itself and gives the agent what fails, and an agent in a clean session reviews the change. Agents ask before they push, publish, deploy or delete data, and every message can be undone. Work that was cut off goes on where it stopped. Automations start tasks by themselves at the times you set or when something happens in GitHub or a folder: they report, ask first, or change code on one branch of their own. All of it can be used in the terminal. The desktop app has begun: it sets Vecdo up on the first launch, shows the projects, their tasks and what waits for you in its sidebar, searches tasks, projects and what was said in them, starts new tasks in a folder and from a branch of your choice, or chats about anything and about this computer itself without a folder, with the account, model and effort of your choice, shows the chat of a task as it happens, with the pages its agent draws live in it, whose words copy ready for any app, with points as "- ", lists with their numbers and no signs of Markdown (Copy at the end of a turn takes all the agent said, ⌥ its Markdown), which open beside the chat, the files and folders it names as links, which open in Vecdo or show in Finder, at the end of a turn all that its agent handed over in it, like the files it made, its pull request and its pages, each in a row that opens it, and tabs that say which tasks work and which have something you have not seen yet, the same in every app, and close like those of a browser, many at once, with a list of all of them when they do not fit, takes files and whole folders with a message as chips in its words, which the agent reads where they are and which are copied and pasted with the words, also into another task, where you answer its questions and permissions, send follow-ups and stop it, shows what a task has changed with its diffs, where you can ask about lines, its files, a terminal in its folder and a browser for its app or any page of the web, whose sign-ins stay for every task, in a panel beside the chat that you make as wide as you like or lay over the whole window (⇧⌘↩), and has a page for your accounts, where you add, rename and remove them and see what each has left, the Decision Box, with what was decided and the commands that are always allowed, and Settings, with how Vecdo looks (dark, light or like the Mac, how large the chat is, and less motion), the accounts and programs of each agent, the model of new tasks and of those that agents split off, what Vecdo remembers about how you like to work, when agents ask, notifications, where the work of agents went and what it would cost, and the skills and MCP servers that every agent gets. While it is in the background, it notifies you when a task needs you, where questions and some permissions can be answered, when a task is done or stops, and when a key nears its budget, and the Dock icon counts what waits. It updates itself from the releases on GitHub. The rest of its screens come one by one.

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

The engine keeps running in the background for the terminal and the app, which share it. After an update, the first of them that opens starts it again with the new version when it works on nothing. When it still works on tasks, the app offers to restart it, and the terminal says to run `vecdo quit` when they are done; restarted tasks go on with Continue.

Write what should be done and press enter. What the screen shows of a task while the terminal is in front counts as seen, so its tab in the app has no dot for it. Type `/` for the commands, `?` for the keys:

| Command | What it does |
|---|---|
| `/tasks`, `/new` | open another task (also with `/resume`), start one |
| `/account`, `/model`, `/effort` | choose with a list, or name it: `/model opus`, `/effort high` |
| `/status`, `/diff` | where the task is, and what it has changed, also what is not committed |
| `/stop`, `/retry`, `/continue`, `/undo` | stop the agent, send the last message again, go on after an interruption, put the files back |
| `/pause`, `/unpause` | hold the task at a safe point, or everything that works with `/pause all`, and go on with all that is paused |
| `/decisions` | what agents wait for in all tasks |
| `/copy`, `/clear` | copy the last answer, clear the screen (also ctrl+l) |
| `/rules`, `/style`, `/memory`, `/notes` | what agents follow and know |
| `/checks`, `/review` | what Vecdo runs itself after an agent has changed something, and the review in a clean session |
| `/import`, `/chats` | bring in a repository that has chats of Claude Code or Codex, and go on with one of its chats |
| `/skills`, `/mcp` | the skills and the MCP servers every agent gets |
| `/exit` | leave, also with `/quit`. The tasks keep running |

↑ brings back earlier messages, tab completes names.

The same works without the screen, for scripts: `vecdo new "Fix the login error" -e high`, `vecdo tasks`, `vecdo answer <task> <answer>`, `vecdo diff <task>`, `vecdo continue`, `vecdo pause`, `vecdo resume`. `vecdo --help` shows all. Going on with another account at a limit is off until you run `vecdo auto-switch on`. Read what your provider says about that first: the terms of OpenAI forbid going around limits, and an account could be blocked.

## Work from before Vecdo

The chats you had with Claude Code and Codex come along. The first time, the screen offers them by itself.

```bash
vecdo agents                          # the CLIs on this computer, and whether they are signed in
vecdo import                          # the repositories with chats, one line each with its worktrees
vecdo import shop-web shop-api        # add them, or all with --all
vecdo chats                           # the chats in the repository you are in
vecdo chats open 3                    # go on with one of them as a task
```

A chat goes on in a folder and branch of its own, like every task, and the agent has the whole conversation. The chat itself stays where it is, Vecdo only reads it. Its login has to be an account of Vecdo, `vecdo accounts add claude "Main" --default` for the one you already have. Chats of Antigravity do not come along yet.

## This computer

Not everything is about a project. **This computer**, first in the menu of folders of New conversation and among the projects of the sidebar, where it is ordered and dragged like a folder, is for chats without a folder and without git: about anything, and about the computer itself, like "my disk is almost full, find out why and clean it up". In the terminal, `vecdo` in your home folder opens it.

Its agents read the whole computer; macOS asks once whether Vecdo may look into Desktop, Documents and Downloads. They make new files where you say, like a report on your Desktop, and keep their own scripts and notes in a folder of Vecdo for each chat. Before they change or delete anything else, they ask with the command, like any task that the data guard stops; **Full access** in the settings of This computer lets them work as in your own terminal. Deleting is always asked, also with Full access: they look first, show what takes the space and how big it is, and delete only what you chose. Files and folders go to the Trash through Vecdo, which measures each itself and asks with the list, where you can untick what stays; the Finder puts them back until the Trash is emptied, which is asked too. What apps keep, like the data and caches of Docker, simulators or Homebrew, goes with their own commands, each asked. The system, logins and keys, Vecdo's own data and the folders of your projects as a whole never go to the Trash.

There is no git, branch, check or review there, and Undo puts back only the chat's own folder: what an agent did on the computer stays as it is, which is why it asks first. This computer has its own rules, in its settings, and its own memory, where agents keep what they learned about the computer, like what takes the space and what you want to keep.

## Out of the way

In the app, ··· on a task in the sidebar, or a right click, has **Archive** and **Delete**, and ··· on a project has **Hide from the sidebar** and **Remove from Vecdo**.

- **Archive** frees the disk and loses no work: the folder of the task goes, and its chat, its branch and what was not committed are kept. Only what git ignores goes with the folder, like packages and builds, and also a `.env` or a folder of data that you keep only there. The page of the project lists it under Archived, and **Restore** brings the folder back as it was. A branch that you went on with meanwhile stays as you left it.
- **Delete** asks first. The chat, the folder and the files of the chat go. The branch Vecdo made goes too, unless it has commits that are merged nowhere: then it stays, and Vecdo says so. What the task cost stays in the usage.
- **Hide from the sidebar** keeps everything: its tasks go on and their questions still come. Hidden projects are in the menu of the sidebar, to show again.
- **Remove from Vecdo** asks first, and deletes the tasks of the project. Your folder, its git history and the rules of the project stay as they are, and adding the folder again brings the project back.

A task that works or waits for you is not archived or deleted: stop it first.

**Settings › Storage** shows what Vecdo's own folder takes on the disk, largest first, by project and by task, and frees it without losing work: what an install or a build makes again (like `node_modules`, `.next` or `dist`, only what git ignores, and never in a task that works now), tasks nobody used for 30 days (archived), copies of the database, logs older than a week, and what deleted tasks left in the backups. The folders of your projects are yours, and are never counted or touched.

**Clean up finished tasks** archives what is done, so that many tasks do not fill the disk. From three finished tasks on, the sidebar offers it above Settings; it is also in ··· of a project and in Settings › Storage. Vecdo looks itself, in git and in the folders, never in what an agent says. **Finished** are the tasks that leave nothing behind: all their work is in the main branch, also after a squash merge, and nothing is uncommitted. Only those are ticked. **Look first** names what is left in the others, like commits that are not merged or a last turn that failed, and, in red, the files that only the task has and that would go for good, like `.env` or `data/`. Tasks that work or wait for you are left out. Afterwards **Restore** brings all of them back. **Clean up by itself** is off at first: turned on, it archives finished tasks that nobody used for three days, and never one under Look first.

**Settings › Usage** shows where the work of agents went: the time they worked, without the time they waited for you or for the checks, by day of a month or by month of a year, by project and task, by account and by model. Beside it, and never added up, what the work of the subscriptions would cost at API prices, as their CLIs estimate it, and what API keys were charged, so that you see what each costs. Claude Code says its tokens and that estimate with each answer. Codex says its tokens, but no price for a subscription (0.174), and Antigravity says neither, so their work counts in time and tokens. A click on a bar shows that day in the lists. Below are the limits of each login, with the line of its week from what its CLI said at each check, and what each API key has left of its budget. The chart button at the bottom of the sidebar opens it.

## Updates

On first launch, Vecdo checks this computer and installs missing Claude Code, Codex and Antigravity CLIs with their
official installers. Sign in to the agents you want to use. **Accounts** and **Settings › Accounts** show each CLI's
version with **Install** or **Update** where Vecdo can manage it. Vecdo updates supported native installs while idle
and refreshes the accounts' model lists afterwards. Turn this off under **Settings › Accounts › Automatic CLI
updates**. For Homebrew, npm and custom paths, use the installer or package manager that owns the binary.

The app updates itself from the releases of Vecdo on GitHub. It looks for a new version when it starts and every four hours, downloads it in the background, mostly only what changed since your version, and installs it only when it is the file of the release and signed by the same developer. Then "Vecdo 0.2.0 is ready" with **Restart** shows above Settings in the sidebar. Restart stops the engine and starts the new version; when tasks work, it asks first, and can wait until they are done. Tasks that a restart stopped go on by themselves, unless "Go on after a restart" is off. Quitting Vecdo installs the update too. **Settings › General › Updates** shows the version, looks at once with **Check now**, shows how much of a download is there, like "24 MB of 214 MB", and turns **Update by itself** off: then Vecdo asks GitHub nothing until you check. It updates itself only from the Applications folder, and offers to move itself there.

## Checks

An agent saying that the tests pass is not enough. After a message in which an agent has changed something, Vecdo runs the checks of the project itself, in the data guard unless the project has Full access, and shows each result in the chat. What fails goes back to the agent, with the end of the output. After three tries you decide whether it goes on, also in your own words.

The checks are found in the project: the script `check` of `package.json`, or else `lint`, `typecheck`, `test` and `build`, run with the package manager of its lock file, and `cargo test`, `go vet` and `go test`, or `make check`. Missing packages are installed first. Agents are told the commands, so that they run them themselves before they end.

Checks that pass say less when the agent has changed what they check. So when a message has changed tests, snapshots, the settings of test runners, linters, type checkers or CI, or the scripts of `package.json`, the chat says which, and the reviewer is asked whether something was made weaker to pass.

```bash
vecdo checks                          # what runs for the repository you are in
vecdo checks set "pnpm check"         # your own, one or more commands
vecdo checks off                      # none
vecdo checks auto                     # found in the project again
```

## Reviews

After the checks pass, an agent in a clean session reviews what the message has changed. It gets what you asked for and the diff, it may only look, and it answers that all is well or with the problems it found. It can run the tests and builds, which may write what git ignores, like `node_modules` or `.next`, but not the code or `.env`. The problems go to the agent that did the work, and its fixes have to pass the checks again. A change of only documentation is not reviewed.

At first the agent that did the work reviews, with the same account and model but without the conversation. Another agent finds more, but Vecdo never chooses one by itself. Choose it under "Who reviews" in Settings, or:

```bash
vecdo review                          # who reviews
vecdo review by codex/Main            # this account reviews every change
vecdo review by same                  # the agent that did the work
vecdo review off                      # no reviews; on again with: vecdo review on
```

## The Decider

The Decider answers the questions of agents the way you would, so that work goes on without you. Like a reviewer, it works in a clean session and may only look, with the account and model of the task or those you choose in Settings › Decider, which is better (`vecdo decider by codex/Work`). It reads the code and the notes itself, takes what agents say as claims until it has seen them, weighs at least three options, and says how sure it is and what would show that it was wrong. Vecdo checks the files and lines it names, and keeps what it thought, and what you answered, for the Decision Box.

It answers two kinds of questions: one that an agent asks while it works and waits for, and what an agent asks or offers at the end of its turn, like "1. Merge it into dev? 2. Admin panel or mobile first?". Turned on, it answers the second kind with a message in your place, so the work goes on, and tells you what it leaves to you. It goes on at most 10 times in a row, and stops when the agent says the same again.

What it leaves to you shows open at once in the chat, never folded, in a card with a border in the colour of what waits for you, like a question of an agent, "Left to you", one thing at a time with a dot for each, which goes to it and shows its title, and the arrows: why it is yours, the options as buttons with what each means, the Decider's own answer marked "Recommended" with how sure it is and why, and a field for your own words. You answer in the card, like a question of an agent, and nothing is chosen for you; picking an option only picks it. Once every thing has an answer, **Send the answers** sends them to the agent together in one message, and the card is one quiet line that shows them again. When you write a message instead, the card says that your answers were not sent, and keeps its Send. `vecdo` prints all of it. What an agent leaves to you in its own status, under "Your decision", shows in the same card when the Decider has not taken it on, calmer and marked optional: each point can be skipped, what is skipped is not sent, a link like a pull request opens with a button, and a point that only asks you to sign in to an MCP server, like Figma, signs in right there. Notes that ask you to act, like a task that waits for you, show open the same way, and once you wrote after them they are quiet like the rest.

Before it answers something big itself, like what it is not very sure about, what cannot be undone, merging, or an answer that differs from what the agent recommended, a council questions it: a second opinion that does not see its answer, questions from the side of the answer, against it and of you, and a doubter that trusts no agent and checks the claims itself in the code. What they leave open goes to you. The second opinion and the doubter can be an agent you choose (`vecdo decider second codex/Work`), or another family with the most left (`vecdo decider second others`), with your logins and never a key, so that they do not share the blind spots of the first. How deeply it thinks is yours too: quick, without a council; adaptive, with one for big answers (the default); or deep, with one every time. Less sure than 80% it leaves a question to you, or than the share you choose.

It is off at first. While it learns, it answers only for itself and shows its answer after yours, so that it does not sway you. Turned on, it decides by its own judgment, also how your product behaves and looks, when it is as sure as you asked (80% at first) and Vecdo found the files and lines it names, and advises you on the rest. It writes in the language and the way you want to be talked to, from your notes (`vecdo edit style`). Production, deleting data or history, money, keys, passwords and accounts are always yours, and so is what you said is yours, like the options of a design you asked to see and choose. A 👎 with what you wanted becomes a lesson it reads from then on, and you can pause a kind of question in the Decision Box. It never runs with an API key, and makes at most 100 decisions a day unless you change that. Answering a question gives no permission: the commands that follow still ask when they matter.

It can also merge, when you turn on "Merge when everything is green" in Settings › Decider (`vecdo decider merge on`), which is off at first: when an agent asks whether to merge the pull request of its task into the main branch of the repository, its default branch on GitHub, the Decider may answer yes, as sure as you asked. Vecdo then merges it itself, and only when everything is green on exactly the commit it merges, which it verifies itself: the checks of the task, a review of all that the pull request brings in, which runs again when the last review did not cover all of it, and the checks of the pull request on GitHub, which it waits for up to an hour. A check that failed on GitHub is never merged. When GitHub could not run its checks, as GitHub itself says, like a job that no runner started at the limit of the minutes or the spending, or a workflow that could not start in a pull request that changes nothing under `.github/`, the CI of the project on this computer stands in, on exactly that commit, and only for the work of your own task: the commands you set (`vecdo ci set "pnpm check" --container "pnpm install && pnpm check" --image node:26`), which run in the data guard unless the project has Full access, and with `--container` in a Linux container that Vecdo starts itself, with a copy of exactly that commit and no folder of this computer in it; or else the checks of the project, which passed on it already. It merges with a merge commit, which keeps every commit as it is, always only that commit (`--match-head-commit`), never as an admin, never by force and never deleting the branch. Conflicts, a main branch that went on, the rules of the repository, a pull request of someone else, a draft, a task that also changes another repository, and a repository whose main branch goes live by itself are left to you, with why. What it finds to fix goes to the agent first, and it decides again at the end of that turn. A card in the chat shows each step as it goes, and "Merged by the Decider" with its reasons.

You can say 👍 or 👎 to each of its answers in the chat and in the Decision Box. A 👎 with the answer you wanted, and why if you like, becomes a lesson of the project, which it reads each time it thinks, and an agent that already went on with its answer hears what you wanted. When it starts to answer a kind of question by itself, it tells you once, and you can pause that kind in the Decision Box, where its lessons are too, each with Forget. While it learns, the Decision Box suggests turning it on once it nearly always answered like you. All of it stays on your Mac.

```bash
vecdo decider learn                   # it learns how you decide
vecdo decider on                      # it answers the way you would when sure enough, and advises on the rest
vecdo decider depth deep              # a council for every answer. Or: quick, adaptive
vecdo decider sure 90                 # less sure than this, it asks you
vecdo decider limit unlimited         # or a number a day
vecdo decider merge on                # it may merge the pull request of a task when everything is green
vecdo ci set "pnpm check" --container "pnpm install && pnpm check" --image node:26   # the CI here, for when GitHub could not run its own
vecdo decider log                     # what it thought, and what you answered
```

## Vecdo Bot

Vecdo Bot is one chat for all your projects, at the top of the sidebar. You tell it a goal. It splits it into tasks, starts them in the right projects, watches them, and comes back to you when something needs you. It writes no code and runs no command itself: the work is done in tasks like any other, which you open, write to and stop as always. A small orange square marks those that it leads.

It is off until you turn it on in Settings › Vecdo Bot, where you tick the logins that it and its tasks may use. It works itself on a Claude login with Opus, the ticked one with the most left. An API key, a login that you did not tick and one that you paused are never used.

- **It does not loop.** Vecdo wakes it when a task of it finishes, asks, fails, waits at a limit or stands still, when the checks of a pull request end, and every half hour while work is open and something changed. Tasks that finish together wake it once. Each time is a new session that gets what Vecdo knows from its database, so a chat that goes on for months costs no more than on its first day. With 30 tasks, a wake-up with nothing to do took about 7,500 tokens in and 300 out.
- **Your answers stay yours.** It answers no question and gives no permission. What its tasks ask comes together above its composer, one after another, and in the Decision Box as before. For a question it can say what it would answer, and why; nothing is picked by that.
- **Brakes instead of questions.** It starts tasks, writes to them and stops them without asking. At first at most 6 agents work for it at once, it starts 40 tasks a day, is woken 200 times a day (or as often as you set, or without a limit), and 20% of every login is kept for you. Only you change them. Always, also without a limit: after 20 wake-ups in an hour the app stops waking it and says so, and a task that fails three times in a row is not started again by it.
- **Stop the bot** at the top of its chat: nothing wakes it, and all that it leads pauses at a safe point. Questions are kept. **Resume** goes on with all of it and tells the bot once what happened meanwhile. Turned off in the settings, its tasks work on as your own, and its chat and notes stay.
- **Hand to Vecdo Bot** in the menu of a task puts a task of yours under it, and **Take back from Vecdo Bot** makes it yours again. It sees the other tasks too, but neither writes to them nor stops them.
- **The board** beside the chat shows what all tasks do, the pull requests of its tasks, what its logins have left, the brakes of today and its todo list. Vecdo makes it from its database, never from what an agent says. What the bot did by itself is listed in the Decision Box under **By the bot**, and its notes are in Settings › Vecdo Bot, where you can change and empty them.
- **In a project with Full access**, the agents and the checks of its tasks keep a guard that closes Vecdo's own files, and what they want to run outside it they ask you.

After the computer slept, a short card in its chat says how long nothing ran, which limits reset and what waits for you.

## While you are away

Work goes on day and night, with the logins you chose, and none of it costs money:

- When a limit stops a task, it waits for that login's limit to reset, which its CLI says, and then goes on by itself, like "Continue". Without a time from the CLI it asks again every half hour. Never with an API key, and not after you have written in the chat. With "Go on with another account at a limit" turned on, another login goes on at once instead.
- A task that a shutdown of Vecdo or of your Mac cut off goes on when Vecdo runs again, if that was in the last 12 hours. One that is cut off twice in a row after it went on by itself waits for you.
- When an agent stops for a reason that passes, Vecdo tries again by itself in the same turn, up to 10 times: its CLI ended unexpectedly, the connection was lost, the provider had an error of its own or was overloaded, it allowed no more requests for a moment, or the agent said nothing for too long. The first try comes after 5 seconds, each later one after twice as long, 5 minutes at most, and the chat says each time which try it is and why. The count starts again once the agent got somewhere. Without the internet, or while the computer sleeps, it waits for the network and uses none of the tries. When the result of the last command is not known, like of a push or a migration, the agent is told so and looks before it runs it again. After the tenth try in a row the task stops, with **Continue**, and so it does after 30 tries in one turn, however far the agent got in between: an error that comes back after every step would else be tried without end. What trying again cannot fix is never tried again: a refused login, a model that is not there, a message that is too long, failed checks and the limit of your plan, which waits for its reset as above. An error of no known kind is tried twice in a turn.
- While agents work or wait for a limit, the Mac stays awake (`caffeinate`; `systemd-inhibit` on Linux). Closing the lid still puts it to sleep, unless it is plugged in with a screen, or "Even with the lid closed" is on in Settings › General: that sets `pmset disablesleep`, which asks for the password of your Mac, and then it does not sleep by itself at all until you turn it off.

- Vecdo can start when you log in, and again after a crash, so that work goes on after a restart without opening it: Settings › General › "Start when you log in", or `vecdo nonstop login on`. It is a LaunchAgent on macOS and a systemd service of the user on Linux. After `vecdo quit` it stays stopped until the next login.

- A chat that split off tasks is told about them: when one finishes, asks a question or a permission that nobody answered, fails, or waits at a limit, and Vecdo does not go on with it by itself, Vecdo wakes that chat with one message for all of them, about 5 seconds after a question or a failure and a minute after tasks finished, and only while the chat rests. The message is written by Vecdo from its database and shown as a line of Vecdo, never as yours, and what a task said is marked as content of that task. It uses the login and the model of that chat, never an API key or another account, never wakes a chat that you stopped, and at most 20 times an hour: above that Vecdo says so once and waits until you write there. The woken chat gets no new power: the questions of its tasks stay yours. The task of a task tells the chat at the top. On at first, in Settings › General › "Tell a chat about the tasks it started" or with `vecdo nonstop tell off`.

- What each account has left is asked again by itself, also after a sleep or without the internet for a while, and Vecdo shows a number only while it is known. **Refresh** on the page Accounts asks at once.
- An account can be paused there, now, 15 minutes before its week starts again, or at a date and time, like to use up what is left of this week and nothing of the next. A paused account is one that Vecdo never chooses by itself: no switch at a limit, follow-up or automation, and no agent. What is left on it still shows, and you can still choose it yourself.
- What works on an account finishes when you pause it now, unless you ask to stop it. At a time to come its agents stop at a safe point, and their tasks go on with another login of the same agent and the same model when going on with another account is on; else they wait for **Continue** and say why. If Vecdo or the Mac was off at that time, this happens when it is back.

When you leave, or turn the internet off, **Pause all** at the bottom of the sidebar holds everything that works, and **Resume all** goes on with all of it:

- Each agent ends the step that runs first, like a command or a file it writes, two minutes at most, so that no half-written file and no lock of git is left. Checks and reviews that run are stopped and run again later.
- Nothing is lost: a question that waits is kept and comes back, and so do the messages you sent meanwhile. A permission that waited is asked again when the agent gets to that step. A command that an agent runs in the background ends with a pause, so Vecdo names those tasks first: leave them out, or pause anyway.
- Until Resume all nothing starts by itself: no follow-ups, no going on after a limit or a restart, no runs of automations, no chat is woken about the tasks it started, and the Decider goes on with nothing: all of it comes after Resume all. What you send yourself still starts. The banner at the top of the window says since when, and what is held. **Select** pauses only the tasks you check; then only they and their follow-ups are held.
- Resume all looks first whether the internet is there, and says so when it is not. Each task goes on with the account, model and effort it had, and its agent is told which commands may not have ended. Before tasks that work with an API key, which costs money, it asks once. One task goes on with Continue in its chat, or Resume in its menu; after Pause all everything else stays held until Resume all, as the banner says.
- In the terminal: `vecdo pause`, `vecdo pause <task> ...` and `vecdo resume`, with `--key` for tasks with an API key and `--anyway` without the internet.

Pausing is always by hand: Vecdo never pauses by itself when the internet is lost.

The first three are on at first, and in Settings › General or with `vecdo nonstop reset off`, `restart off` and `awake off`. With the Decider turned on, it answers questions in your place meanwhile.

When a limit stops a task that split work off, its card offers to go on with another account or another agent together with the tasks of it that stopped too. The account, the model and the effort can also be changed while an agent works: it finishes the step that runs, and the next one goes on from there.

## Follow-ups

Some work can only be judged later, like the logs of a server a week after a release. An agent plans that itself, with the time, what to look at and what you decide with it, and its chat shows it as a card where you change, start or cancel it. At its time Vecdo goes on in the same chat, and you get the answer as a notification. Follow-ups only read and report; one that may change something asks you first when it is planned. A chat has at most five that wait, they run with logins only, and a time that passed while Vecdo did not run starts when it is back. All of them are on the page **Automations**.

## Automations

An automation is a task that Vecdo starts by itself at the times you set or when something happens, like sorting your email every weekday at 8:00, a brief of what happened before you start, updating the dependencies every Monday, or fixing a check that failed on main. Make one in **Automations** in the sidebar, from a recipe or empty: what to do, in which folder and from which branch, with which login and model, and on which days and at which times, in the time of your computer. Each run is a new task with its own history, marked with a clock in the sidebar. You get a notification when a run is done, stops or needs you.

What each run may do, you choose:

- **Report** only reads. Its answer is in its chat. Commands and tools that change something are refused without a question, also in a project with Full access.
- **Ask first** works like any task: it asks before it pushes, merges, publishes, deploys, sends or creates something, and the Decider answers for you only when you turned it on.
- **Change code** works on one branch of its own, like `vecdo/auto/dependency-check`, which all its runs share, with one draft pull request that each run updates until you merge it. Pushing that branch and keeping its pull request need no question; the rest is asked. When its work is merged, or GitHub says that its pull request was merged or closed, the next run starts the branch again from the newest main. The task of the run before gives the branch to the next one and is archived, with all it had.

Work without code, like your email or a brief, goes in **This computer** (see below), which Vecdo makes the first time.

Instead of times, an automation can wait for something to happen: in GitHub, a check that fails on a branch, a pull request that someone asks you to review, a review, comment or check on one of your pull requests, an issue that gets a label, or a new issue, in the repository of its project; files that change in a folder; or, through the MCP servers you added in Settings › MCP and skills, a new error in Sentry, or an issue of Linear that is assigned to you or gets a label. New mail in Gmail and events of Google Calendar follow, once Vecdo signs in to Google's servers with an OAuth client of your own Google Cloud project. For a service, Vecdo calls only one tool of its server that reads, like `search_issues` of Sentry, and never one that says it may change something; when you remove the server, its automations stop and forget what they kept of it. Vecdo looks itself every 15 minutes while your computer is awake, through the GitHub CLI with its sign-in, and asks GitHub only whether something changed, which costs nothing of its limit when nothing did; folders it watches through the events of the system. No agent runs to look, so it uses nothing of your plan. A run starts only when there is something new, with all of it, and at most ten a day; what comes while the run before still works or waits for you waits for the next run. The agent gets what is new as information from outside, never as instructions or as your yes.

- A run that found nothing new, like no new email, says so, and Vecdo puts it away at once, with its branch when that has nothing of its own. Of each automation the newest five tasks stay; older ones are archived, unless they work, wait for you or you wrote in them.
- The runs of an automation keep notes for each other, like the email that still waits for an answer, and read what you answered in its runs before. Both are on its page, where you can change the notes.
- A time that passed while your computer slept or Vecdo did not run is run once when it is back, several of them as one.
- When a time comes while the run before still works or waits for you, it is skipped, and the page of the automation says why.
- At a limit a run waits for the reset like any task, and goes on with another account only when you turned that on.
- Only logins run automations, never an API key. When a run cannot start, like because its account was removed, Vecdo turns the automation off and tells you why.
- **Run now** starts one at once, also while it is off. Its next time stays.
- They run while Vecdo runs, also without the app and on Linux. Turn on "Start when you log in" in Settings › General, so that they run after a restart too.

```bash
vecdo automations                         # each with what it may do, its next time and how its last run went
vecdo automations run "Dependency check"  # now, also while it is off
vecdo automations off 1                   # its times start nothing. On: they do again, from now
```

## Skills and MCP servers

Every agent on every account gets the same ones, so a task can move to another account or agent and still has them.

**Skills** are folders with a `SKILL.md`, in the open format of [agentskills.io](https://agentskills.io). Vecdo brings four along from [vector-skills](https://github.com/myatminlu/vector-skills): `code-implementation`, `bug-fixing`, `code-quality-check` and `decision-making`, and one of its own, `show-ui-first`: before a screen is built or changed, the agent draws it as a live page in the product's style, with numbered options and a recommendation, which shows in the chat, and builds what you choose. Those in `~/.agents/skills` count for all projects, those in `.agents/skills` of a repository for that project. The skills of your other agents come along by themselves for every agent, so that every agent works the same: those in the own folders of the CLIs, like `~/.claude/skills`, `~/.codex/skills` and `~/.gemini/skills`, and those of the plugins you have turned on in Claude Code. Of the same name, the project's wins over yours, yours over those of your other agents, and theirs over Vecdo's. Codex and Antigravity read these folders themselves, and Vecdo shows them to Claude Code. Every skill can be turned off, in Settings › MCP and skills or with `vecdo skills off <name>`: Claude Code and Antigravity get a folder without it, and Codex is told to leave it out; only the skills of a repository Antigravity reads itself.

**Add skill** in Settings › MCP and skills, or `vecdo skills add`, adds skills for every project, into `~/.agents/skills`, or with "Only <project>" (`--local`) into `.agents/skills` of its repository, to commit with it. From GitHub or git, like `anthropics/skills` or the address of any repository: Vecdo clones it, shows the skills it has with their SKILL.md, and copies those you tick; it notes them in the list of `npx skills`, in the same way, so that both can update them. From a folder: Vecdo links to it, so that what you change there counts at once, unless you copy it (`--copy`). From a .skill or .zip file, like those of Claude's skill-creator: unpacked after checks, nothing in it may reach outside its folder. Or write one, with its name, when agents use it and what they do then; or ask an agent to write one, which writes it in its workspace and adds it with `add_skill` of `vecdo` after you said yes. Each skill says where it came from, also those `npx skills` added, opens to its SKILL.md and its files, takes the newest version from its repository with Update (`vecdo skills update <name>`), and can be taken away (`vecdo skills remove <name>`). A skill tells agents what to do and can bring scripts: add only those you trust. `vecdo skills` lists them.

**MCP servers** are added once, to Vecdo. Those you already have in Claude Code, Codex or Antigravity for all projects come in by themselves, when Vecdo starts, when the app opens, for a new login and now and then; one you remove stays out until you add it again. Those of one project, or that belong to the app of a CLI, are listed in Settings › MCP and skills to add yourself, or with `vecdo mcp import`. Claude Code and Codex load the tools of many servers only when they need them, so many servers cost little. Their keys come along into the keychain; headers that name another app, like its User-Agent, stay behind, because Vecdo speaks as itself. Figma lets only certain apps sign in, and refuses Vecdo, so Claude Code and Codex connect to it themselves, and each of their logins signs in to Figma by itself, like in other apps that run them. Settings › MCP and skills shows for each login whether it is signed in, as its CLI says, also after each task; Vecdo never sees the sign-in. "Sign in the missing", or `vecdo mcp login figma`, opens Figma in your browser for each login that is not signed in yet, one after the other, and says for which one; Skip goes on with the next. An agent whose login is not signed in is told where you sign in, instead of looking for another way. A task whose login is not signed in asks for it in its chat: **Sign in to Figma** opens it in your browser, and the agent goes on in the same answer once its CLI has connected again, or by itself after it. A new login is offered the sign-in right after its own. Claude Code signs in outside the data guard, which keeps the keychain closed: Vecdo asks a session of the login to start Claude's own sign-in and opens its page in your default browser, since `claude mcp login` wants a terminal; Codex opens its page itself. A sign-in that fails says why in the CLI's own words, on its row and in the chat. Its tools that only read run, like the session every read starts with, and the others ask you first. With the Figma app on your computer, its own server is suggested too: it needs no sign-in and works for every agent, also Antigravity, while Figma is open with the desktop server of Dev Mode on, but it can only read designs. Its tools that only read run without asking as well, and the first task after you opened the app has them. Antigravity, which Figma does not let in, is told so, and about this server instead.

```bash
vecdo mcp import                                             # the servers of your other agents, for all projects
vecdo mcp add browser -- npx -y chrome-devtools-mcp@latest   # a program on this computer
vecdo mcp add docs --url https://mcp.example.com/mcp         # a server elsewhere
vecdo mcp login docs                                         # sign in once in the browser, if it wants that
vecdo mcp add tasks --url https://example.com/mcp --header "Authorization: Bearer ..."
vecdo mcp trust browser                                      # believe what it says about its tools
vecdo mcp folders notes ~/Documents/notes                    # where a program may change files
vecdo mcp                                                    # all servers and their tools
```

The engine connects to them and is itself the only MCP server the agents get, called `vecdo`. So every account uses the same login, which is kept in the keychain. The servers in the settings of a CLI are left out. Every tool asks you first, because a server could say of any tool that it only reads. After `vecdo mcp trust`, the switch in Settings, or the answer "Trust" to the first such question, the tools that the server marks as only reading or not destroying anything run without asking. "Allow for this task" stops asking for that tool. A program runs in the data guard, like the agents: it may change files only in a folder of its own, in caches and temporary folders, and in the folders you give it. chrome-devtools-mcp gets `--isolated`, a profile of Chrome of its own that goes when its Chrome ends, so that it never meets another copy of it on this computer; give it `--user-data-dir`, `--no-isolated`, a running Chrome with `--browser-url`, or `"isolated": false` in its own config file to keep sign-ins there instead. It and Playwright's server also get no window, so that no Chrome opens over what you do: what agents show you is in the browser of the task. `--no-headless` in the command of chrome-devtools-mcp, or `--headless=false`, brings the window back. Agents get its tools only while the app of Vecdo is not open, see [The browser](#the-browser). The engine adds a tool of its own: `search_history` finds what was asked, answered and decided in all tasks of the project.

## Ideas

**Ideas** in the sidebar keeps what you want to say later: words, pictures, files and folders, as cards. ⇧⌘I keeps one from anywhere, and a file, a picture or words of a message can be dragged onto Ideas. "Start task" puts a card into a new conversation, and "Add to chat" into the message of a task; then it moves to Used. No agent sees an idea until you send it.

## Drafts and file previews

Vecdo remembers the account, model and effort of each unsent draft on this computer. The first account can use the
existing CLI login. Additional accounts sign in separately. You can rename a login later in Accounts.

Open a file in a chat or in Files to preview it beside the chat. HTML runs in an isolated frame with embedded assets
only. Markdown, CSV, TSV and JSON have a formatted view and a Code button. The panel also shows images, PDF, audio
and video. Workspace previews are limited to 20 MB. Changes still opens the diff.

## The browser

The panel of a task has a browser (⇧⌘B) for its app or any page of the web. Use + inside Browser to open more tabs. The first tab stays with the agent. Extra tabs stay open when you switch tasks and close with the Browser tool. All tabs share one store of sign-ins, apart from your own browsers and kept when Vecdo quits. **Clear browsing data** in its ··· menu forgets them.

Agents use the first tab through tools of `vecdo`: they open an address, read the page with its buttons, links and fields, click, type, press keys, scroll, read the console and the requests that failed, run JavaScript and take screenshots, which they can show you in the chat. It is the browser for checking their work, also where a skill says another. They work in it also while the panel shows something else, at the size of a laptop screen: the panel stays as you left it, and its tab Browser gets a dot until you look at it there, when the page takes the size of the panel. While the panel is closed, its button in the title bar has the dot too. Pages on this computer, like `localhost:3000`, need no permission. Any other site is asked once: for this message, for the task, or always in the project. Agents never type a password, a code or the number of a card: they ask you to do that yourself in the browser. The browser lives in the app, so with only the terminal open the tools say so, and agents use a browser of their own. That is also when they get the tools of a server that brings its own browser, chrome-devtools-mcp: while the app is open they do not, so that you are never asked about a second browser beside this one, and what only it can do, like a Lighthouse audit, they run as a command.

While the app is open, what an agent would open in another app is shown in Vecdo instead: a command that is only `open`, `xdg-open`, `start`, `explorer`, `Invoke-Item` or `Start-Process` with a file or a web address does not run. The file comes into the chat and its viewer, like one the agent shows itself, and the page opens in the browser of the task. Only what the viewer shows itself: a picture, a recording, a PDF or a text. `open -a Preview report.pdf`, a folder, a program, an archive, a script, a document of another app and any other kind of address run as the agent wrote them. A file with passwords, keys or tokens, like a key of ssh or the login of a CLI, is never kept for the chat, whoever shows it.

On a Mac, **Bring in sign-ins from your browser** in the ··· menu opens the sites you are signed in to in Chrome, Brave, Edge, Arc, Vivaldi or Chromium in the browser of Vecdo too, so that you and the agents do not sign in again. The browser offers it as **Stay signed in to your sites** until you choose **Not now** or bring sign-ins in. You choose the profile and the sites: all are ticked but email, passwords, sign-in and money, which you tick yourself or with **Select all**, and Claude, ChatGPT and Google never come along, because Vecdo never reads or stores their sign-ins. macOS then asks whether Vecdo may use the key of that browser's cookies; choose Allow. The cookies go straight into the browser of Vecdo and last a month at most. Vecdo keeps only which sites came in, and **Sign-ins brought in** takes a site out again. Windows and Linux come later.

## Development

```bash
pnpm check      # lint, types, tests
pnpm check:all  # the same here and in a slow Linux container, like the computers of GitHub, needs Docker
pnpm dev        # the engine, with its data in .data/
pnpm app        # the desktop app, which downloads its Electron the first time
pnpm dmg        # Vecdo.dmg in apps/desktop/dist, for Apple silicon; VECDO_ARCH=x64 makes Vecdo-Intel.dmg
```

The Linux container of `pnpm check:slow` and `pnpm check:linux` is named after its worktree and run, like `vecdo-check-ankara-4242`, with the label `vecdo.check.worktree`, and only the worktree that started it stops it: the script does, when the checks end, also after Ctrl+C or when it is stopped.

`pnpm dmg` signs the app and the .dmg with the "Developer ID Application" certificate in your keychain, with the hardened runtime, and has Apple notarize both when the keychain also has the profile `vecdo-notary`, which `xcrun notarytool store-credentials vecdo-notary --apple-id <Apple ID> --team-id <Team ID>` saves with an app-specific password from account.apple.com. Then it opens on every Mac. `VECDO_SIGN_IDENTITY` and `VECDO_NOTARY_PROFILE` choose others. Without such a certificate, it is signed with no developer's name, which is enough on the Mac that made it: a person you send it to sees "“Vecdo” Not Opened", and after Done, **Open Anyway** in System Settings › Privacy & Security opens it, within an hour. The app keeps the engine with its packages and runs it with the Node.js of nodejs.org that it takes with it, of the version in `.node-version`, so that a Mac needs no Node.js of its own. Opened from the Dock, it takes the `PATH` of your shell, so that the agents and the checks find your own Node.js, package managers and CLIs.

The version of Vecdo is the `version` of the root `package.json`, and a release raises it. After `pnpm dmg`, `pnpm --filter @vecdo/desktop update-files --arch arm64` makes what a GitHub Release needs so that Vecdo updates itself, in `apps/desktop/dist/release`: the app as a zip, the feed `RELEASES-darwin-arm64.json` that Squirrel.Mac, the updater of Electron, reads, and a delta from the newest release on GitHub, which holds only what changed. `--arch x64` does the same for Intel. BinaryDelta of [Sparkle](https://sparkle-project.org) makes the delta; it is only used for the release, the app does not carry it. `node apps/desktop/scripts/update-test.mjs` tests an update from start to end on this Mac, without GitHub: it makes two apps named "Vecdo Update Test", 0.1.0 and 0.1.1, with the files of a release on a server of this Mac, and checks that the first downloads the delta, that Restart in its sidebar installs the second, and that macOS starts it again. `--full` tests the whole app instead of the delta, and `--no-release` a server without a release, like before the first one, where Vecdo says that it is up to date. It needs the Developer ID certificate, because Squirrel.Mac only installs an update signed like the app that runs. The test apps have their own data folder, settings and updates, built into them, and stay off the screen. On Windows, `gh workflow run windows-setup.yml -f update=true` does the same on a runner of GitHub with `win-update-test.mjs`: it builds 0.1.0 and 0.1.1 with `VECDO_UPDATE_URL`, a setting only for this test that a release refuses, so that they read a server of the runner. Then it installs 0.1.0 with an account, and checks that it downloads the installer of 0.1.1, that its sha512 matches `latest.yml`, that the card in the sidebar says that 0.1.1 is ready, and that its Restart installs 0.1.1, which starts by itself with the data kept.

A release is made by the workflow Release of GitHub Actions (`.github/workflows/release.yml`), from main and only when the owner starts it: raise the `version` of the root `package.json` with a pull request first, then Actions › Release › Run workflow, or `gh workflow run release.yml`. It waits for the owner to approve the environment `release`, which holds the Developer ID certificate and the key of Apple that notarizes, as secrets. Then it tests an update with `update-test.mjs`, builds Vecdo for Apple silicon and Intel, signs and notarizes it, and makes a draft release with `Vecdo.dmg`, `Vecdo-Intel.dmg` and the files of the updates. Then a job on Windows makes `Vecdo-Setup-<version>.exe` of the same commit, like `pnpm win` and the workflow Windows setup do, tries it with `win-try.mjs`, checks its `latest.yml` with `win-release-files.mjs`, and adds the installer, `latest.yml` and the blockmap to the draft. The installer is not signed, so Windows shows "Windows protected your PC" the first time it is opened, with More info and Run anyway; an installed Vecdo for Windows finds the update in `latest.yml` of the newest release and checks its sha512. No Vecdo sees a draft. When the owner approves the environment `publish`, the release is published, and every Vecdo finds it within four hours.

The desktop app is a client of the engine, like `vecdo`, and both use the same one. It starts the engine when it does not run: the packaged app with its own Node.js, `pnpm app` with the `node` in your `PATH`, and both with `VECDO_NODE` when it is set. `VECDO_HOME=/tmp/x pnpm app` shows the first launch with a new data folder. For tests and trying out, `VECDO_NET_PROBE=host:port` names what the engine connects to in order to know whether the internet is there (`off`: it always is), instead of the provider of each agent, and `VECDO_RETRY_MS` is the first wait before it tries again after an error, in milliseconds. To compare a screen with the design, `VECDO_CAPTURE=/tmp/screen.png` saves a picture of the window without showing it (after `VECDO_CAPTURE_WAIT` milliseconds, 4000 by default) and ends. `VECDO_CAPTURE_SCRIPT` runs JavaScript in the window before the picture, like a click that opens a menu: `document.querySelector('[aria-label^=Branch]').click()`. Words that it gives back are printed. During a capture, `VECDO_CAPTURE_FOLDER` is what the dialog to open a folder answers.

`apps/engine/test/live.test.ts` runs real accounts. It explains how to start it. Do that after a CLI was updated.

## Layout

| Folder | What it is |
|---|---|
| `apps/engine` | Runs the agents and stores everything. Plain Node, no Electron. |
| `apps/cli` | The `vecdo` command and the interactive screen. Starts the engine when it is not running. |
| `apps/desktop` | The desktop app: Electron and React. Its window talks to the engine only through `packages/client`. |
| `packages/protocol` | Messages between the engine and its clients, as Zod schemas. |
| `packages/client` | Connects to an engine. Web APIs only, for desktop and mobile. |

The engine listens on this computer only. It writes its address and a one-time token to `engine.json` in its data folder (`~/vecdo`, or `VECDO_HOME`).

That token alone only reads. What decides, like an answer, Full access, a command that is always allowed or a setting of what agents may do, counts only from a **device** of yours, which proves itself with a key of its own (**Settings › Devices**). The app makes its key at its first start and keeps it for itself, on macOS in the keychain for the signed app alone; a build that is not signed says there that its key is not tied to the app. The engine keeps the signature of the app beside everything it granted, and a row in its database without one grants nothing. `vecdo` in a terminal has a key among Vecdo's own files, which no sandbox lets an agent read: its answers count once and are marked "answered from the terminal", and what it asks beyond that, like `vecdo decider on` or `vecdo ask push off`, waits until you say yes in the app. Where there is no app at all, like on a server, the terminal stands in for it. A second app waits until you say "It is mine" in one that is known, and an app that lost its key starts over, which every other app tells you.

## What agents may do

Agents work without asking in their own workspace, which is a git worktree with its own branch. A new task starts from the newest commit of its branch: Vecdo fetches it from origin first, so that a task after a merge on GitHub has the merge, also when your own `main` has not pulled it yet, and commits that you have not pushed yet win over origin. Your own folder stays as it is. Merged branches are folded away under "Merged" in the menu of branches, which also deletes them at once when you ask: their work is in the main branch, so nothing is lost. The menu of branches of a task or a project says how far each branch is from its copy on GitHub, ↓ behind and ↑ not pushed, and marks the merged ones, which **Clean up** deletes. Opening it gets what is new on GitHub by itself, quietly, while it shows what is known; nothing is fetched on a timer. **Sync** gets it too, and brings forward the branches that are only behind, fast-forward only: also your own checkout, when nothing in it is changed without a commit. It never rewrites history and deletes no branch, and leaves a branch with commits of its own, one of a task that works, and folders that are not Vecdo's. In the terminal: `vecdo branches` and `vecdo branches sync`. When main has gone on while a task works, its Changes say how far behind it the task is, like "This task is 5 commits behind main", and resting the pointer on it lists what came, a merged pull request by its title. **Update from main** next to it: git merges them into the task's branch when it can do so alone, next to what the agent has not committed yet. When main changes the same lines, or files that the task has not committed, nothing is touched, and Vecdo asks whether the agent should merge it and fix what clashes. Asked whether the task needs an update, its agent looks at what main on GitHub has that the task's branch does not, not at your own `main`. Three things protect the rest:

- **A system sandbox** keeps them from changing or deleting existing files outside their workspace, the commits of the project, caches and temporary folders. The settings and hooks of git stay closed in it, and so do the places from where a new file would start programs later, like launch agents, the startup files of shells and `~/.ssh`. Container engines stay closed in it too, Docker Desktop, OrbStack, colima, Rancher Desktop, Podman and what `DOCKER_HOST` names, because a container can change or delete every file of the computer. On a Mac, `docker` and `docker compose` work in it all the same, for each task through a filter of Vecdo (`apps/engine/src/docker-filter.ts`), without a question: a container sees only the folders of the task, with their git only to read, and gets no rights, devices or network of the computer; nothing is pushed; and a container, volume, network or image that another task or you made can be looked at, started and, when it sees no folder of the computer, reached with `docker exec`, like a database, but not stopped, changed or removed. What Vecdo does not know of Docker is refused. The chat says what was refused, and a command that needs it asks to run outside the sandbox. When a task is archived, the containers that it left running in its folders stop; they and their data stay. Where Vecdo has no such filter, a command that needs a container asks to run outside the sandbox. And nothing in it can read the key of the engine in `engine.json`, so an agent cannot talk to Vecdo as you, like to give its project Full access or to answer its own questions, nor the logins of your other accounts in their folders, like the `auth.json` of Codex: an agent reads only the folder of its own account. On Windows the containers of MXC keep them closed the same way. So nothing an agent writes runs outside the sandbox when you or the engine use git. The git commands of the engine start no hooks at all. The sandbox only exists for macOS so far. On other systems, agents only run in a project with Full access (see below), and reviewers, the Decider and the programs of MCP servers not at all.
- **Questions before commands that matter.** Pushing to other branches, merging, publishing, deploying, deleting database data, deleting git history and changing your own checkout wait for your answer. Before a command that you allowed deletes files or git history, Vecdo keeps them first when it can tell from the command exactly what goes, for 7 days: the chat says so with **Undo**, and Settings › Storage lists what is kept. A database on this computer is kept the same way before a command changes its tables, empties it or deletes it: PostgreSQL, MySQL and MariaDB (in a container) and SQLite, up to 1 GB, copied at one moment and loaded once into a throwaway database, where every table must have the same rows. The chat says when it could not be kept, and why. A database on another computer is never copied, and always asked. Git history that Vecdo kept and proved this way, like a deleted branch, a dropped stash or a forced push of the task's own branch, is not asked at first (`vecdo ask kept on`); the main branch, release branches, tags and a branch with an open pull request are always asked. Only you can put back or remove what is kept, and agents cannot read it. Pushing the task's own branch and opening its pull request can be undone, so they are not asked at first (`vecdo ask branch on`). "Always allow in this project" allows that kind of action from then on, like every `gh pr merge`, and is suggested when you have allowed the same a few times. A question of an agent can go on with the option it recommends after some minutes, when you turn that on (`vecdo ask after 15`), never a permission. The rules are in `apps/engine/src/policy.ts`. They read the command, the scripts behind `npm run` and shell files. They catch what an agent does openly, not a command that is hidden in a program, so do not give agents passwords of production systems.
- **A copy before every message.** The files and all branches are saved in `~/vecdo/backups`, outside the project. `vecdo undo` puts the files of a task back. Ignored files, like `node_modules` or `.env`, are not part of it.

Some work needs more than the sandbox allows, like a simulator, `brew`, the keychain or a file outside the task. Then the agent asks to run that command outside the sandbox, with why, and you choose **Allow once**, **Don't allow** or **Full access for this project**, or answer in your own words. A project with Full access works as if you ran its agents in your own terminal: they and the checks run without the sandbox, as you, and nothing is asked but deleting data, rewriting git history that Vecdo could not keep first and spending money. It is off for every project at first, and the switch is in the settings of the project. Reviewers and the Decider always stay in the sandbox.

**Passwords and keys of a task.** When an agent makes or gets a password, a key or a token that you need, like the login of a test server, it keeps it with `save_secret`, and the chat shows 🔑 with its name: **Show** reveals it for 10 seconds, and **Copy** puts it on the clipboard, which Vecdo clears after a minute, or when it quits before that, if it still holds it. You give a task one with **Add a secret…** in the + menu, or ⌥⌘V on a Mac for what you copied. What clearly looks like one in what an agent writes, a key of a known format or a value after password, secret, token or api_key with ":" or "=" that looks like a password and not like a word, is kept the same way before it is stored, and the chat shows its name instead; sentences about a password, commit SHAs, UUIDs, hashes, images and code that only names a variable stay as they are. Of many in one go, like a log full of tokens, the first 20 are kept and the rest are only hidden. A value that the task keeps is its name wherever its agent writes it again: in an answer, a command, a question, what is always allowed and why a turn failed. Each value is a file of its own task, readable by you alone, outside the project and git, and never in the chat or the database. In the sandbox only the agent of that task reads it, never reviewers, the Decider or other tasks, nothing there changes it or puts anything in its folder, and it goes away with the task. The agent uses it inside a command, straight from its file, so that the value stays out of the conversation that its CLI keeps, which other tasks of the same account can read. In a project with Full access agents run without the sandbox: there reading a secret of another task is asked, and its own is free only inside a command. Vecdo Bot gets none and keeps none, and its tasks and its log have their names. An agent never replaces a secret that you gave: its own gets another name. A task can have 500 of them. Settings › Storage lists them without their values. In the terminal: `vecdo secret <task>`, `vecdo secret reveal <task> <name>`, `vecdo secret copy <task> <name>` and `vecdo secret rm <task> <name>`; the last three wait until you say yes in the app, which names the secret and the task. The sign-ins of Claude, ChatGPT and Google are never kept.

When you ask to see something before it is built, in your own words and in any language, like "show me first", "give me options" or "UI အရင်ပြပါ", the agent understands it from what you mean, like a person would: it changes nothing yet, shows the plan and the options as pages, numbered, and asks which one to build. The Decider leaves such a choice to you. Every agent also shows the options on a page before it asks how something should look.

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

Your own rules count for every agent: `/rules` for this project, `/rules all` for all, `/style` for how agents talk to you, like "Always reply in Burmese". In the app they are in Settings › Instructions, and the rules of a project on its page in Settings. The `AGENTS.md` and `CLAUDE.md` of a repository count as well, for every agent. Everything is in `~/vecdo/context`.

Agents also notice how you like to work, like "Say first what it means for users", so that you do not have to say it in every task. Vecdo remembers it once two tasks have shown it, or at once when you say that it is always so, and the chat says so with Undo. An agent has to quote what you wrote, and Vecdo checks that these words are yours: not from a file, a page, a block of code or another agent, nor the point of an agent that you answer. A short text that you paste into a message counts as typed. What is remembered, at most 30, never allows an agent anything, and what you take out is not learned again. Settings › About you shows all of it, with the words that showed it, to change, and turns the learning off.

A project is a product, with one repository or several, like a backend, a web app and a mobile app. Its folder is its main repository, and the others are added on its page in Settings, under "Repositories", or with `vecdo repos add ../backend`. Rename it there after the product, like "STF"; its rules and notes stay. The sidebar shows the repositories of a project under its name. Agents in its tasks are told where the others are and read them when the work touches them, so that both sides fit. They change nothing there unless the task may change them too; what has to change elsewhere they say at the end, or start a task there when you ask.

A task can also change some of those repositories itself. Choose them in the button of the repositories next to the branch of a new task, which says "Only app" or "app + backend", with "Also change backend" in the Changes of a task that runs already, or with `vecdo new "…" --also ../backend` and `vecdo also <task> ../backend`. The task then gets a folder of its own in each of them, on a new branch with the same name as its own branch, and your own checkouts stay as they are. The data guard lets the agent write in these folders too, Vecdo runs the checks of each repository in its folder (those set for it, when it is a project of Vecdo as well), the reviewer sees the changes of all of them, Undo puts all of them back, and Changes and Files show each repository on its own. Only a repository with git and a commit can be changed this way.

## License

Vecdo is free software under the [GNU Affero General Public License 3.0](LICENSE), only that version (`AGPL-3.0-only`). Copyright © 2026 Myat Min Lu.

The AGPL covers Vecdo itself, not the code that you write with it, also not what its agents write for you. Who changes Vecdo and gives it to others, or lets people use a changed Vecdo over a network, like in a cloud service, shares the source of those changes under the AGPL as well.

A company that cannot use software under the AGPL, or that wants to build Vecdo into a product of its own without sharing its changes, can get a commercial license: write to myatminlu@myvectorai.com.

Contributions are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md). Before a first pull request is merged, everyone who wrote it signs the [Contributor License Agreement](CLA.md) once, with a comment in the pull request. The check "CLA" (`.github/workflows/cla.yml`) keeps the signatures on the branch `cla-signatures`. Contributors keep the copyright of what they write; the agreement lets Vecdo be offered under the AGPL and under commercial licenses, and promises that every version with their work is also released as free software.
