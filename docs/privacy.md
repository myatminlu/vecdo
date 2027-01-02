# Where your code and your data go

Vecdo runs on your computer, but the models that do the work do not. This page says what leaves your computer, where it goes and when, what stays on your computer, and how to turn it off or delete it.

It was written from the code on `main` on 30 December 2026, and what it says of the copies for Undo on 1 January 2027, so another version of Vecdo can differ. It describes what the code does. It is not a contract, and no lawyer wrote it.

Four things to know first:

- **Your code goes to the company whose agent you use:** Anthropic for Claude Code, OpenAI for Codex, Google for Antigravity. Their programs send it themselves, as they do without Vecdo.
- **There is no server of Vecdo and no Vecdo account.** Nothing in the code sends your code, your messages or your files to the author of Vecdo.
- **There is no telemetry, analytics or crash report in the code of Vecdo.** A search of the code for them, and for the names of known services, found none. The programs that Vecdo starts can have their own, see the next part.
- **Vecdo does connect to the internet by itself**, for example to look for a new version. Up to version 0.1.11 that also sends a random number, which stays the same for your installation. Newer versions send none. [Each connection that was found](#what-vecdo-itself-connects-to) is in a table below.

## What the agents send

With each message, an agent sends its company what you wrote, what was said before in the conversation, and what it read for the work: files, what commands printed, web pages, answers of tools. Vecdo adds its own instructions, your rules and notes about the project and the task, so these go there too. [An agent can read most of your files](sandbox.md#what-it-does-not-block), and what it reads, it sends.

When you move a task to another agent, or let another one review it, that company gets it as well. So does the company of an account with which [Vecdo starts a model by itself](#when-vecdo-starts-a-model-by-itself).

Agents also use your git sign-in. They push the branch of their task to the server of your repository and open its pull request there without asking you, also when you chose **Ask me first** instead of [full permission](../README.md#full-permission). To be asked then, turn on **Pushing its own branch and opening its pull request** in Settings › When to ask.

Read on 30 December 2026:

| Agent | Goes to | What the company says | Telemetry of the program itself |
|---|---|---|---|
| Claude Code | Anthropic | [Data usage](https://code.claude.com/docs/en/data-usage), [privacy policy](https://www.anthropic.com/legal/privacy) | On by default, says Anthropic: usage metrics, without code, prompts or file paths, and error reports with a Pro, Max or Ultra account. Some of it goes to services of others that Anthropic uses. Releases after 0.1.11 have a switch for it, see below. |
| Codex | OpenAI | [How your data is used](https://help.openai.com/en/articles/5722486-how-your-data-is-used-to-improve-model-performance), [privacy policy](https://openai.com/policies/privacy-policy/) | Vecdo starts it as `codex app-server`. There it is off by default, says the help of Codex 0.180.0, unless `[analytics]` in the `config.toml` of that account turns it on. |
| Antigravity | Google | [Terms](https://antigravity.google/terms), [privacy](https://antigravity.google/privacy) | Google says that it records how you use it, and has a switch for telemetry. Vecdo gives it a settings folder of its own, and it was not checked whether your switch counts there. |

**Training.** With a personal plan, each of the three says that it may use your data to improve its models, and each has a setting for that in your account or its program. Vecdo cannot see or change that setting. Plans for companies and API keys have other rules. Look at the pages above.

**The telemetry of Claude Code.** Releases after 0.1.11 have a switch for it. It is on at first, as in Claude Code itself. To turn it off: Settings › Accounts › Claude Code › **Usage metrics and error reports**, or `vecdo agents telemetry off` in a terminal, which asks for your yes in the app. 0.1.11 and older releases have no switch.

- **What it does.** Vecdo then starts every Claude Code with the two variables that Anthropic names for this, `DISABLE_TELEMETRY` and `DISABLE_ERROR_REPORTING`. That is for all your Claude accounts, and also for checking limits, signing in and updating.
- **From when.** At once for each Claude Code that starts after it. An agent that works at that moment follows it from its next turn.
- **What you lose.** Claude Code then cannot ask Anthropic which newer features are on, so [some of them are missing](https://code.claude.com/docs/en/env-vars#features-that-need-feature-flag-fetching). With Claude Code 2.1.358 and one account, we saw 5 models in place of 15, without the older ones, and 7 commands fewer, like `/ultrareview`.
- **What it does not do.** Your messages and the code that Claude Code reads still go to Anthropic. It changes nothing for Codex and Antigravity, or for a `claude` that you start yourself in a terminal.

What you set for Claude Code elsewhere may not count in a task:

- Vecdo starts Claude Code without your own `~/.claude/settings.json`, so that every account works the same. What you set there does not count.
- Vecdo drops variables whose names begin with `CLAUDE`, so `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` does not count.
- `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING` and `DO_NOT_TRACK` are passed on when the engine of Vecdo was itself started with them. Vecdo does not turn on again what they turn off, and the switch says so. On a Mac, an app that you open from the Dock takes only the `PATH` from your shell.

On 1 January 2027 we tried the variables with Claude Code 2.1.358: with them, it says itself that its analytics are off. We did not look at what it sends over the network.

## When Vecdo starts a model by itself

These runs use your accounts and your limits, and they send what they need to the same companies. **The account of the run says which company gets it**, also when another agent works on the task: a review with a Codex account sends the change of Claude Code to OpenAI.

| What | What it gets | Which account | At first | Turn it off |
|---|---|---|---|---|
| The title of a new chat | The start of your message, the start of the answer when the first try did not work, and how you want to be talked to | That of the task, never an API key | On | There is no switch |
| The review of a change | What you asked for, the change, and what it reads in the folder of the task. Before a merge by Vecdo, all that the pull request changes | That of the task, or the one that you choose | On | Settings › General › **Review what a task changed** |
| Checks that fail | The end of what they printed goes back to the agent, up to three times | That of the task | On | `vecdo checks off` in the project |
| Whether you stopped a task, or let it go on | What you wrote there, also as an answer, with the question or the end of what an agent wrote before that, the names of the task, of its project and of the tasks below it, and how it stands. When you said it to Vecdo Bot or in another chat, also the names of your other tasks. When an agent would go on there for you, like Vecdo Bot, also what it would tell that task | As for the independent check, below | When you write while Vecdo checks or reviews the work, when a limit, an error or a restart cut off the answer to what you wrote, when an agent says that you stopped it, after an answer behind which something would go on by itself, and in a task that you stopped | There is no switch |
| Telling a chat about the tasks that it started | How these tasks ended, what they ask, with the command that waits for you, and the end of their last answers | That of the chat. Its API key only when you gave that a budget for the month, and only as far as that | On | Settings › General › **Tell a chat about the tasks it started** |
| Reading a command that Vecdo cannot read by its rules | The command, the text of the scripts that it runs, the folders of the task and the name of its branch, without what looks like a password or a key. **So code of yours can be in it** | That of the task, with its Sonnet and its Opus, or another Claude account that you ticked for Vecdo Bot, where the task works with an API key or its account has nothing left. Only for Claude Code, so it goes to Anthropic, which has the rest of the task too. Never an API key | On, where you would be asked about that command, or it would be left out | There is no switch |
| The independent check | What you wrote or said by voice, the pictures that you added to it, what you answered with it and what was said there before, and the exact step that an agent wants to take. For a script that Vecdo cannot read first, also the text of the files that it runs, what the task was given to do, and what ran there before. For a pull request that changes what agents may do, also the files that decide it, with what changes in them. **So code of yours can be in it** | A Claude account that you ticked for Vecdo Bot, so this goes to Anthropic, also from a task that Codex or Antigravity works on. Without one, that of the task, or the check does not run. Never an API key | Runs only with [full permission](../README.md#full-permission), Vecdo Bot or a merge by Vecdo | Turn these off |
| [The Decider](../README.md#the-decider) | The question or the answer of an agent, what you asked for, what the agent did before, and the code and notes that it reads for it | That of the task, or those that you choose. A second opinion comes from another company only when you choose that | Off | |
| [Vecdo Bot](../README.md#vecdo-bot) | What Vecdo knows of your tasks in all projects, also of those that Codex or Antigravity works on: what was said and done in them, and how this computer is. It can also read their files and what changed in them, and it gets the text of a script that it may let run | A Claude account that you tick, never an API key, so this goes to Anthropic. The tasks that it leads work with the accounts that you tick, and with the API keys that you tick beside them, as far as their budget | Off | |
| [Automations](../README.md#automations) and [follow-ups](../README.md#follow-ups) | What stands in them | An automation: the account that it was made with, never an API key. A follow-up: that of its chat, or its API key as far as the budget that you gave it | None. An agent can plan a follow-up itself | The page Automations |

## What Vecdo itself connects to

The last three, MCP servers, the browser and your voice, can carry what is in your code or your tasks. The others carry none of it, but for the names of your repositories and branches, which go to their own server, and your commits when **Undo** puts back a push. Each host also sees your IP address, as with every connection.

| What | Where | When | Turn it off |
|---|---|---|---|
| A new version of Vecdo | The [releases on GitHub](https://github.com/myatminlu/vecdo/releases) | When the app starts, every four hours and when the computer wakes. It downloads by itself. Up to version 0.1.11 it also sends random numbers that stay the same for your installation: on Windows `x-user-staging-id`, which the updater makes, and the cookie `_octo`, which GitHub gives. Newer versions send neither, and delete what was kept | Settings › General › Updates › **Update by itself** |
| Installing and updating the programs of the agents | `claude.ai`, `downloads.claude.ai`, `chatgpt.com`, `releases.openai.com`, `antigravity.google`, and where their own installers go from there | When you install one, or press an account whose program is missing, and once a day | Settings › Accounts › **Automatic CLI updates** |
| Git, on a computer without it | GitHub: Git for Windows, or the git of GitHub Desktop for a Mac. On Windows also `winget` | On Windows once, when it is needed. On a Mac only when you press **Install git**. A newer version of it comes with a newer Vecdo | Install git yourself before |
| The GitHub CLI, `gh`, on a computer without it | GitHub | When you press **Connect GitHub**. A newer version of it comes with a newer Vecdo | Install `gh` yourself before, or do not connect GitHub |
| What your accounts have left, and their models | The company of each account, asked through its own program | When the app opens, every ten minutes while it is open, when you come back to it, and at a limit. Less often while the company wants to be left alone | Remove the account |
| Whether the internet is there | `api.anthropic.com`, `chatgpt.com` or `antigravity.google`, or your proxy. The connection is opened and closed, and nothing is sent in it | Before a task goes on, like after a lost connection | Start the engine with `VECDO_NET_PROBE=off` |
| Cloning a repository | The address that you give or choose, with your own git sign-in | When you clone one in the app | Clone it yourself and add the folder |
| Asking the server of a repository what is new, mostly with `git fetch` | That server, with your own git sign-in | When you choose a project for a new conversation, start a task, open or sync the branches, bring main into a task or look for finished tasks. To see what a task changed, like while the panel beside it is open: at most every two minutes. Before a merge by Vecdo, and before a command that rewrites or deletes a branch there. Now and then when **Clean up by itself** is on | There is no switch |
| Writing to that server | The same | Vecdo itself pushes only when you press **Undo** for a push that it kept. It also merges pull requests, with `gh`, see the next row. What agents push is [above](#what-the-agents-send) | Do not press it. When Vecdo merges is under [Full permission](../README.md#full-permission) and [The Decider](../README.md#the-decider) |
| The GitHub CLI, `gh`, with your GitHub account | GitHub | For how the pull requests of your tasks stand: every few minutes, and each time that an agent ends its answer, it asks for those of the branches of your tasks, also when Vecdo Bot is off. For the list of your repositories, before some commands that change branches on the server, and for the Decider, Vecdo Bot, automations that watch GitHub, and a merge that you asked for or let Vecdo do. All of it reads there, but the merge. `gh` has [telemetry of its own](https://docs.github.com/en/github-cli/github-cli/github-cli-telemetry), which Vecdo does not turn off | Do not sign in to `gh`. For its telemetry: `gh config set telemetry disabled` |
| Packages of your project | Where your package manager gets them, like npm | Before the checks, when they are missing | `vecdo checks off` in the project |
| The image of a container | Where Docker gets it | Only when you set one with `vecdo ci set` | Do not set one |
| Skills | GitHub, or the git server that you name | When you add or update one | Do not add one from there |
| English spelling | On a Mac nowhere: macOS checks. On Windows, Electron [gets its dictionaries from a server of Google by default](https://www.electronjs.org/docs/latest/tutorial/spellchecker), and Vecdo names no other. Your words are not sent | Not checked on Windows | Settings › Voice and spelling › **Underline English words that are not right** |
| MCP servers | Those that you add. Those that you already have in Claude Code, Codex or Antigravity for all projects come in by themselves | Vecdo connects to all of them when it starts. After that they get what an agent calls them with | Settings › MCP and skills |
| The browser in the app | The pages that you or an agent open. Each site sees that the browser is Vecdo, with the first two numbers of its version. What you type in its address box and is no address goes to a search at Google | When it is used | Do not use it. An agent can open pages in it too |
| Your voice | `generativelanguage.googleapis.com`, with your own key of Google AI Studio | Only when you gave a key, and while the microphone is on. See the next part | Remove the key |

The window of the app itself loads no fonts, pictures or scripts from the web. [Its policy](../apps/desktop/src/renderer/index.html) allows it to connect only to this computer.

What agents, your checks and local MCP servers run can connect to anything else. On a Mac the sandbox does not close the network, and on Windows it lists the hosts and stops none. See [what it does not block](sandbox.md#what-it-does-not-block).

### Your voice

The voice is off until you give a key of your own. Then Google gets:

- what the microphone hears while it is on,
- the names of your projects and tasks, so that it hears them right. **The names of my work** in Settings › Voice and spelling turns this off,
- in Talk also what it reads of your tasks to answer you, and how you want to be talked to.

Vecdo stores no sound. With a free key, Google may use what it gets to improve its products and people may read it, say [its terms](https://aistudio.google.com/docs/terms#data-use-unpaid) (read on 30 December 2026). They say that this is not so with a key that has billing.

## What stays on this computer

Nearly all of it is in the folder `vecdo` in your home folder, `~/vecdo` on a Mac, or where `VECDO_HOME` says. Vecdo does not encrypt the chats, logs, notes and copies itself. Whoever can use your account on this computer can read them, and so can other programs of yours. For agents, [some of it is closed](sandbox.md#what-it-blocks).

| What | Where | How long |
|---|---|---|
| Chats, questions, projects, settings, costs | `data.db` | Until you delete the task. Its words go then. Its name, the questions and permissions of its agents, and what it cost stay. Older copies that lie beside it, `data.db.…`, go with a button in Settings › Storage |
| When you last did something in the app, as three times and never what, so that **While you were away** is of when you really were away. Only while Vecdo Bot has something to tell you of a time in which you handed everything over | `data.db` | Until that time is over and you press **Got it** |
| All that the agents said in each run, with what they read | `logs` | Until you delete the task, or press the button for logs older than a week in Settings › Storage |
| The folders of the tasks | `workspaces` | Until you archive or delete the task |
| Copies before each message, for Undo: the files of the task, also those that were never committed, and all branches of the repository, but not what git ignores | `backups` | Until you delete the task. Then nobody can put them back, and what only they had goes from the disk. That happens in the background, a few seconds later, and takes longer for a large project. When the disk has too little room for it, it waits and tries again each hour. Archiving a task takes none of them. Vecdo 0.1.11 and older left them on the disk. A newer one takes those away too, soon after it starts. The branches of the repository stay until you press **Remove from Vecdo** on the project. Those of another repository that you linked to the project stay even then |
| What a command took away, and `.env` files as they were before an agent changed them, for Undo | `backups/kept` | 7 days, also when you delete the task. Branches and commits are in the git folder of the row above, and go from there after that |
| Vecdo's own history of a project folder that has no git: a second copy of its files with earlier versions, but not of folders like `node_modules` | `folders` | Until you press **Remove from Vecdo** on the project. **It stays when you delete a task** |
| Temporary files of Claude Code, like what its commands in the background printed | `claude-tmp` | Vecdo removes those of a task when its engine starts and nothing in them changed for a week. A folder with very many files can stay |
| Which containers a task started, and when, so that Vecdo can [stop them](../README.md#what-tasks-leave-running) once nobody uses them | `docker/started` | Until Vecdo sees that the container ended |
| Notes, your rules, what agents learned, pages that they showed | `context` | Those of a task until you delete it. Rules and memory of a project also stay after **Remove from Vecdo** |
| What Vecdo Bot, or you, took out of its notes or changed there, and when each entry was written | `data.db` | What went 30 days, and the time of an entry as long as it is there |
| Files that you add to messages | `attachments` | Until you delete the task |
| Passwords and keys of a task | `secrets`, readable only by your account | Until you delete the task |
| The conversations that the agents keep themselves | Claude Code: `history`. Antigravity: `antigravity`. Codex: `~/.codex`, or the folder of the account | **Vecdo does not delete these with a task** |
| Accounts that you added | `accounts` | **The folder stays when you remove the account** |
| The log of the engine | `engine.log` | It is not deleted by itself |
| The window, drafts, and the cookies and sign-ins of the browser in the app | `~/Library/Application Support/Vecdo`, on Windows `%APPDATA%\Vecdo` | Cookies and sign-ins until **Clear browsing data** in the ··· menu of the browser |
| The API keys of your accounts, and the sign-ins of MCP servers | The keychain of macOS under "Vecdo", or the Credential Manager of Windows under "Vecdo/" | Until you remove the key or the server |
| Your key of Google AI Studio for the voice | A file in `device-keys`, sealed with what macOS or Windows keeps for the app. Where the system cannot seal it, it is not written down | Until you remove it in Settings › Voice and spelling |

In your own project, Vecdo makes branches for its tasks and entries for their worktrees in its git, and a line in `.git/info/exclude`. The copies before each message go through its git too, so files of a task that were never committed can stay in your `.git` until your own git cleans up there. Deleting the task does not take them away there. The sign-ins of Claude, ChatGPT and Google are kept by their own programs, not by Vecdo.

On a Mac and on Linux, Vecdo also looks at the programs of your account that run, to find what a task [left running](../README.md#what-tasks-leave-running). It looks for its own marks in the variables that each was started with, and a password can be beside them there. It keeps nothing but these marks, writes nothing of it down and sends nothing. How busy the computer was in the last ten minutes, which the tab **Computer** shows as charts, are numbers without names: Vecdo has them in the memory alone, and they are gone when its engine ends.

**Save diagnostics** in Settings › General makes a file for somebody who helps you. Vecdo sends it nowhere. It has parts of the newest task and its log unless you leave the task out, and Vecdo hides the secrets that it finds. Look through it before you send it.

## Delete all of it

Taking the app away does not delete your data. The uninstaller on Windows says so, and on a Mac nothing is deleted when you move the app to the Trash.

First look whether a task has work that is in no other place: `~/vecdo/workspaces` has all that was not pushed or merged. Nothing brings it back.

1. Remove your API keys and MCP servers in the settings, so that they leave the keychain. Turn off **Start with your computer** in Settings › General.
2. Quit Vecdo, and stop its engine with `vecdo quit` where you have that command. Restarting the computer does it too.
3. Delete `~/vecdo` and the folder of the app from the table above. Then delete what still says "Vecdo" in the keychain.
4. In your projects, `git worktree prune` takes away the entries of the folders that are gone.

The programs of the agents, and what they keep in folders like `~/.claude`, `~/.codex` and `~/.gemini`, stay. What was sent to a company is there, and only that company can delete it.

## What was not checked

- **No traffic was recorded**, but for the look for a new version of Vecdo. All else comes from the code and from the pages of others. A connection that the search did not find would not be on this page.
- **Electron**, with which the app is made, is a browser inside. Whether it connects to something by itself was not checked.
- **What stands in each request**, like the version of the app or the system, was looked at only when Vecdo looks for a new version and downloads it. After version 0.1.11 no number of your installation is in it, and a test checks that. What it does say is which program asks, and mostly your system and your language. On a Mac, macOS downloads a new version itself when Vecdo cannot. What it sends then was not looked at.
- **What the programs of the agents send** is what their companies say. It was not checked.
- **Windows:** nothing on this page was tried there, but for the look for a new version and its download.
- **Deleted data:** the table says what Vecdo itself leaves behind. Whether a file that it did remove can still be found on the disk was not checked.
- **The steps to delete all of it** come from the code and were not tried from start to end.

Is something missing or wrong here? Please [open an issue](https://github.com/myatminlu/vecdo/issues). A security problem you [report privately](../SECURITY.md).
