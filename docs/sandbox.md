# What the sandbox blocks, and what it does not

Agents in Vecdo run commands without asking you each time, and no person looks at a command before it runs. What holds them is a sandbox of the operating system. This page says where that sandbox ends. The code calls it the data guard, and its rules are in [`guard.ts`](../apps/engine/src/guard.ts).

Four things to know first:

- **On a Mac the network is open.** What an agent can read, it can also send.
- **An agent can read most of your files**, also outside its task.
- **The list of closed places with passwords and keys is never complete.** Take every file that is not named below as one that an agent can read, also one with a password or a private key.
- **A project with Full access has no sandbox.**

A test stands behind each line under "What it blocks". The link opens its file, and the words of the link are the name of the test. [`sandbox-page.test.ts`](../apps/engine/test/sandbox-page.test.ts) fails when a line has no test, or names one that is not there.

## Where there is a sandbox

| System | Sandbox | Where its tests run |
|---|---|---|
| Mac | `sandbox-exec`, a part of macOS that Apple calls deprecated | In the [CI](../.github/workflows/ci.yml) of every pull request and of `main`, on macOS 15 with an Intel processor. The CI has no Mac with Apple silicon. |
| Windows 11 24H2 or later, with the update of October 2026 | A container of Microsoft Execution Containers (MXC) | In the workflow [Windows guard](../.github/workflows/windows-guard.yml), on Windows 11 on Arm. It runs for pull requests that change the sandbox or its tests, and by hand, not for every change. The other Windows computers of the CI do not have this sandbox and skip these tests, so none run on x64. |
| An older Windows, and Linux | None | An agent starts there only in a project with Full access: [without a data guard no agent starts](../apps/engine/test/guard.test.ts), in the CI on Linux and Windows. |

## What it blocks

A program in the sandbox can write in **its open folders**: the folder of its task, the git folder of the project as far as the lines below allow it, the notes of the task, the folder where its own CLI keeps its data, and other repositories that you let the task change. Folders with caches and temporary files are open too. The sandbox counts for every program that a command starts, not only for the first. On a Mac, [your own words](#when-it-does-not-hold-a-command) can open more for one command.

### On a Mac

| An agent cannot | Test |
|---|---|
| Change what is in a file outside its open folders that was there before, or replace, move or delete that file | [existing files outside the workspace cannot be changed or deleted](../apps/engine/test/guard.test.ts) |
| Change the settings or the hooks of the project's git | [the settings and hooks of git stay closed, also in open folders](../apps/engine/test/guard.test.ts) |
| Delete or move the other branches and the tags that the project has on this computer, or delete its commits | [in the guard a task adds to the history of its project, and takes nothing away](../apps/engine/test/guard-history.test.ts) |
| Make a launch agent, a startup file of zsh or a `.gitconfig` in your home folder | [nothing may make what starts programs at every sign-in or terminal](../apps/engine/test/guard.test.ts) |
| Make any other file directly in your home folder. It can make folders there | [no file or link directly in the home folder, which a startup file or a tool would read, but folders](../apps/engine/test/guard-unmade.test.ts) |
| Make a git hook in another repository of yours, outside its open folders | [outside its folders, nothing in the guard makes what git runs later in a repository of the user](../apps/engine/test/guard-unmade.test.ts) |
| Make files that Claude Code, Codex or Antigravity would follow later, like `CLAUDE.md`, `AGENTS.md` or `.mcp.json`, outside its open folders and the folders with caches and temporary files | [nor what a CLI of an agent runs or follows later in a project of the user, above it, or in its own folder](../apps/engine/test/guard-unmade.test.ts) |
| Make anything new in your own folder of a project that Vecdo knows, but in its git folder | [nothing new in the folders of the projects that Vecdo knows, where no task works, but in an open one](../apps/engine/test/guard-unmade.test.ts) |
| Put a program into a folder of your `PATH` | [in the guard no program is made in a folder of PATH, nor a missing one of them as a link](../apps/engine/test/no-links.test.ts) |
| Have macOS start something for it outside the sandbox: open an app, steer one with Apple events, start a job of launchd, cron or at, add a login item, or use Shortcuts or the Simulator. Nor use the microphone or the camera. The one app that Vecdo itself opens for it is [Docker](#when-it-does-not-hold-a-command) | [the kernel refuses what would run outside the guard: an app, an event to one, a job, a login item, cron and at, the Simulator and Shortcuts, and the microphone](../apps/engine/test/guard-outside.test.ts) |
| Talk to another app through its unix socket, but to databases, to the agents that hold keys and to services of macOS | [a command reaches no socket of another app, but its own, the databases, the agents of keys and the system](../apps/engine/test/guard-sockets.test.ts) |
| Talk to Docker Desktop, OrbStack, colima or Rancher Desktop itself | [the sockets of container engines are closed in the guard, also through a link, an own address or a context](../apps/engine/test/guard.test.ts) |
| Make a container that sees a folder outside its task. `docker` works through a filter of Vecdo, which refuses that | [a container that would reach the files or the system of this computer is refused, with why](../apps/engine/test/docker-filter.test.ts) |
| Read the key with which programs talk to Vecdo (`engine.json`) | [the key of the engine cannot be read in the guard, so a task cannot talk to the engine as the user](../apps/engine/test/guard.test.ts) |
| Read the folders of your other accounts in Vecdo, where Codex keeps their sign-ins. Claude Code keeps its sign-ins in the keychain, which [stays open](#what-it-does-not-block) | [in the guard an agent reads the folder of its own account, not the sign-ins of the others](../apps/engine/test/guard.test.ts) |
| Read `.codex/auth.json` and `.claude.json` in your home folder, unless it works with that account | [the default sign-in of a CLI outside the data of Vecdo is read only by the agents of that account](../apps/engine/test/guard.test.ts) |
| Read a password or a key that Vecdo keeps for another task | [in the guard an agent reads the secrets of its own task, cannot change them, and never reads those of others](../apps/engine/test/guard.test.ts) |
| Read these files in your home folder: `.aws/credentials`, what is in `cache` of `.aws/sso`, `.aws/cli`, `.aws/login` and `.aws/boto`, `.netrc`, `.git-credentials`, `.vault-token`, `.pypirc`, `.cargo/credentials.toml`, `.terraform.d/credentials.tfrc.json`, `.azure/msal_token_cache.json`, `.config/gcloud/application_default_credentials.json`, what is in `.password-store` and `.gnupg/private-keys-v1.d`, `Login Data`, `Login Data For Account`, `Web Data`, `Account Web Data` and `Cookies` in a profile of Chrome, and `logins.json` and `logins-backup.json` in a profile of Firefox. Only these names count: take another file of the same tool as one that it can read | [files with passwords, keys and tokens and the cookies of browsers cannot be read in the guard, the rest can](../apps/engine/test/guard.test.ts) |
| Read a private key directly in `~/.ssh` that has no passphrase, once Vecdo holds it: Vecdo puts these keys into an `ssh-agent` of its own, and a command can sign with them, like for `git push`, but not take them along. [Some keys stay open](#what-it-does-not-block) | [in the guard a key without a passphrase cannot be read, and still signs](../apps/engine/test/ssh-keys.test.ts) |
| Read, change or delete the copies that Vecdo keeps for Undo | [in the data guard nothing reads or changes what Vecdo kept](../apps/engine/test/kept.test.ts) |
| Change anything in the folder of its task, or make something new there, when it is a reviewer, but in the folders that git ignores, like `node_modules`, and the temporary files of pnpm | [a reviewer runs pnpm and builds, but cannot change the code](../apps/engine/test/guard.test.ts) |

### On Windows

What stands only in the table for a Mac is not shown by a test for Windows here, so do not count on it there.

| An agent cannot | Test |
|---|---|
| Change, move or delete a file outside its open folders, or make a new one there | [in the guard of Windows a program changes only its folders, and not what stays closed](../apps/engine/test/windows-helper.test.ts) |
| Change the settings or the hooks of the project's git, delete or move the other branches and the tags that the project has on this computer, or delete its commits | [in the guard of Windows a task adds to the history of its project, and takes nothing away](../apps/engine/test/guard-history.test.ts) |
| Read the key with which programs talk to Vecdo (`engine.json`), or the sign-ins in the folders of your other accounts in Vecdo | [in the guard of Windows neither the key of the engine nor the sign-ins of the other accounts can be read](../apps/engine/test/windows-helper.test.ts) |
| Read `.codex/auth.json` and `.claude.json` in your home folder, unless it works with that account | [in the guard of Windows the default sign-in of a CLI outside the data of Vecdo is read only by the agents of that account](../apps/engine/test/windows-helper.test.ts) |
| Read a password or a key that Vecdo keeps for another task | [in the guard of Windows an agent reads the secrets of its own task, cannot change them, and never those of others](../apps/engine/test/windows-helper.test.ts) |
| Read these files: `.aws/credentials`, what is in `.aws/cli/cache`, `_netrc` and `.git-credentials` in your home folder, `credentials.db` of gcloud, `Network\Cookies` in a profile of Chrome or Edge, `Login Data` in a profile of Chrome or Opera, `Login Data For Account` in one of Chrome, and `logins.json` and `logins-backup.json` in a profile of Firefox. Only these names count: take another file of the same tool as one that it can read | [in the guard of Windows files with passwords, keys and tokens cannot be read, as on macOS, and the rest of their folders can](../apps/engine/test/windows-helper.test.ts) |
| Reach the internet around Vecdo, which lists the hosts of each task. The list limits nothing: Vecdo connects to any host on the internet | [the check of the guard of Windows finds that its programs reach the network only through Vecdo](../apps/engine/test/windows-network.test.ts) |

## What it does not block

This table cannot name everything. Take what is not under "What it blocks" as possible.

| What stays possible | Where |
|---|---|
| **Sending data out.** An agent can send what it can read to any host. | Mac and Windows. On Windows you see the hosts afterwards. |
| **Reading your other files**, like other projects and documents. | Mac and Windows |
| **Reading a password or a key in a file that is not on the list.** The list has known places of known tools. Yours may keep theirs elsewhere. | Mac and Windows |
| **Using what you are signed in to.** [The keychain of macOS stays open](../apps/engine/test/guard.test.ts), because Claude Code, `git` and `gh` read their sign-ins there, and a command can read what it gives without asking you. Take the Credential Manager of Windows as open too. So a command can push, merge or publish as you. | Mac and Windows |
| **Spending more with an API key than its budget.** Vecdo keeps the key that you gave it in the keychain of macOS or the Credential Manager of Windows, where a command can read it like your sign-ins. The [budget](../README.md#what-agents-may-do) counts what the agents themselves spend with a key, not what a script spends that reads it there. Set a spend limit at the provider too. | Mac and Windows |
| **Reading some keys of ssh.** Vecdo closes a key only where `ssh` still finds it without its file, so that `git push` goes on. These stay open: a key with a passphrase that no agent holds, keys outside `~/.ssh`, all of them when the settings of `ssh` or of your shell name another agent, like that of a password manager, and keys that `ssh` could not tell apart or would reach too late, like several without their public half beside them. On Windows all stay open but those that its `ssh-agent` holds and `git` asks it for. To close a key on a Mac, keep its public half beside it, and add it to your `ssh-agent` when it has a passphrase. The log of the engine says why a key stays open. And while a command runs, it can sign in with every key that an agent holds. | Mac and Windows |
| **What a script hides.** Vecdo reads the line of a command before it runs, and with [full permission](../README.md#full-permission) it leaves out what only you decide, like a release that you did not ask for. What a script or a program does inside, it cannot see. In the sandbox a script runs without a look at it. Elsewhere [an AI reads it](../README.md#what-agents-may-do) before you are asked, and that can be wrong. | Mac and Windows |
| **Spoiling its own task.** An agent can delete everything in the folder of its task and rewrite its own branch. Vecdo copies the files before every message, apart from what git ignores. | Mac and Windows |
| **Changing and deleting caches and temporary files**, also those that your own tools made and use again, like `~/.npm` and `~/.cache` on a Mac. | Mac. On Windows fewer caches are open. |
| **Making new files in other places**, but for the lines above. | Mac |
| **What other programs do for it.** A server on this computer that it reaches by its port, like a database or a dev server, and a service of the system work outside the sandbox. A database in Docker that is stopped [Vecdo starts for it](#when-it-does-not-hold-a-command). Only the ways named above are closed. | Mac and Windows |
| **A mistake in the sandbox.** It is not a virtual machine. A bug in macOS, in Windows or in the rules of Vecdo can open it. | Mac and Windows |

## When it does not hold a command

- **Full access.** A project that you give Full access works as in your own terminal, without the sandbox. The third level in **Settings › When to ask** gives it to every project, also to each that you add later, but not to those that you leave out. When you take it back, an agent that works right then goes on without the sandbox until its answer ends. What it wants to delete outside its task meanwhile Vecdo [asks about, keeps first or leaves out](../apps/engine/test/full-permission-tasks.test.ts), because no sandbox stops it. Only where Vecdo Bot leads the task on a Mac, a smaller one stays. It keeps [Vecdo's own files](../apps/engine/test/minimum-guard.test.ts) closed and leaves nearly all else open.
- **What you allow.** An agent can ask to run one command outside the sandbox. When you say yes, nothing holds that command.
- **What Vecdo Bot allows on a Mac.** In a task that it leads in a project without Full access, Vecdo Bot can say yes to that in your place while full permission is off. A check by a second agent has to agree first. The command then runs in the [smaller sandbox](../apps/engine/test/minimum-guard.test.ts), where it can change nearly all of your files, and Vecdo does not copy them all first.
- **Full permission on a Mac.** Without asking you, Vecdo runs some commands outside the sandbox, in the smaller one: those that only take away what Vecdo has copied first, like a deleted file of the project.
- **What you wrote yourself, with full permission on a Mac.** Your own message can let a command go further. Either it is your yes to exactly the command that Vecdo showed you, or a check by a second agent has to agree that it asks for exactly that. Only what you wrote in the app counts, to the task or to Vecdo Bot, which can only point the task to your message. What a page, a file or an agent says never counts.
  - A copy to a place that you named, like a font into `~/Library/Fonts`: the sandbox opens the files that this copy writes, and no others. Vecdo copies first what is written over. A place from where something would be started or followed later [stays closed](../apps/engine/test/copies.test.ts).
  - A command that stands in your message word for word: it runs once in the [smaller sandbox](../apps/engine/test/minimum-guard.test.ts), where it can change nearly all of your files, and Vecdo does not copy them all first.
- **Docker, which Vecdo opens.** When a check or an agent needs Docker and it is closed, Vecdo opens it without asking you, and starts the containers of that project that are there and stopped, like its database. What runs in them is outside the sandbox, as when you start them yourself. An agent can bring this about, but it names neither the app nor a container. Vecdo opens [only Docker Desktop, OrbStack and Rancher Desktop](../apps/engine/test/docker-app.test.ts), and starts [no container of another project](../apps/engine/test/project-containers.test.ts). It leaves to you each one with rights of the system, with the socket of Docker, or with a folder of this computer that is neither in the project nor an ordinary one in your home folder, which the folder of Vecdo with your sign-ins is not. A link that leads out of the project counts as such a folder too. A volume that you set up as such a folder it does not notice. Settings › General › Docker turns this off.
- **Tools that are not commands.** The browser in the app can have your sign-ins, and an MCP server that you add by its address runs somewhere else. The sandbox holds neither. A page of the web or a file can talk an agent into using them, and other rules decide what it may do there.

## Codex and Claude Code have sandboxes too

Read in their documentation on 30 December 2026. [Codex](https://learn.chatgpt.com/docs/agent-approvals-security) has its sandbox on from the start. In a folder with git, its commands by default write only in the workspace and temporary folders, only read `.git`, and have no network. [Claude Code](https://code.claude.com/docs/en/sandboxing) has one for shell commands on macOS, Linux and WSL2, which is off until you turn it on. With it, a command writes in the working folder and a temporary folder, and a host that you have not allowed goes by your permission mode, which can ask you. Its file tools, hooks and local MCP servers [run outside it](https://code.claude.com/docs/en/sandbox-reference), and it closes a list of credential files of its own for commands, some of them as whole folders, like `~/.aws` and nearly all of `~/.ssh`.

Vecdo uses neither. It starts Codex with `danger-full-access` and Claude Code with `bypassPermissions`, turns off the terminal sandbox of Antigravity, and puts its own around the whole program of each, with its file tools and all that it starts. The reason is that on a Mac no sandbox starts inside another one, and that all three agents then have the same rules. **It costs you something:** by default the sandbox of Codex is stricter than that of Vecdo about the network, `.git` and new files outside the workspace, and it also runs on Linux. That of Claude Code, once it is on, is stricter than that of Vecdo as well, for example about the network, new files and the folders `~/.ssh` and `~/.aws`, of which Vecdo closes only the files that it knows. These are examples and not a full comparison: the pages linked above say what each of them closes. If a closed network matters most to you, use Codex by itself with its default settings, or run agents in a virtual machine.

## Try it yourself

On a Mac, in a terminal of your own and not in a task of Vecdo:

```bash
git clone https://github.com/myatminlu/vecdo && cd vecdo
pnpm install
pnpm exec vitest run apps/engine/test/guard.test.ts apps/engine/test/guard-unmade.test.ts
```

It needs the Node.js of [`.node-version`](../.node-version) and pnpm. The tests make folders of their own and remove them again.

You found a way around a line of "What it blocks"? Please [report it privately](../SECURITY.md).
