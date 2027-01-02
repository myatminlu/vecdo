# Questions and answers

Written on 30 December 2026 from the code on `main` and from the pages that are linked. Apps, prices and terms change: when a page says something else than this one, the page is right. The other products here belong to their owners, and Vecdo is not made by any of them.

- [What is Vecdo?](#what-is-vecdo)
- [How is it different from Orca, T3 Code or Conductor?](#how-is-it-different-from-orca-t3-code-or-conductor)
- [What does it cost?](#what-does-it-cost)
- [What does the license mean for me?](#what-does-the-license-mean-for-me)
- [Who writes it?](#who-writes-it)
- [Is Vecdo itself written by agents?](#is-vecdo-itself-written-by-agents)
- [Where does my code go, and is there telemetry?](#where-does-my-code-go-and-is-there-telemetry)
- [Is the sandbox safe?](#is-the-sandbox-safe)
- [Does it use more tokens?](#does-it-use-more-tokens)
- [Do the providers allow it, and may I use several accounts?](#do-the-providers-allow-it-and-may-i-use-several-accounts)
- [Why does Windows warn me about the installer?](#why-does-windows-warn-me-about-the-installer)
- [What is not there?](#what-is-not-there)

## What is Vecdo?

A desktop app for Mac, with a beta for Windows, from which you lead coding agents. It has no model of its own. It starts the official programs of Claude Code, Codex and Antigravity on your computer, with your own accounts. In a git repository each task gets a worktree and a branch of its own, and on a Mac a sandbox. The [README](../README.md) says the rest.

## How is it different from Orca, T3 Code or Conductor?

In most things it is not. All four lead several coding agents side by side, can give each a git worktree of its own, and work with the plan or the key that you have at the provider. Vecdo is one more choice: take what fits the way you work.

**What Vecdo puts first**

- **A sandbox on your own Mac, on from the start.** Vecdo makes it, the same for all three agents, unless you give a project Full access. What it stops, what it does not, and which sandboxes Claude Code and Codex have themselves is on [a page of its own](sandbox.md).
- **Agents do not have to stop for a yes, and some steps are left out.** When you set Vecdo up, you choose **Full permission** or **Ask me first**. With full permission, a push to the main branch, a release or a deploy to production is left out, unless you asked for it in your own words or your settings let it through. Vecdo goes by the command for this, so it does not see what a script hides. [Full permission](../README.md#full-permission) has the rules and the risk.
- **Vecdo runs the checks of your project itself** after an agent has changed something, and gives the agent what fails. Then an agent in a clean session reviews the change. See [Checks](../README.md#checks) and [Reviews](../README.md#reviews).

This says what Vecdo does, not that the others have nothing like it. They were not installed or tried for this page.

**Where the others go further**

- **More agents.** Vecdo has three.
- **Your phone.** All three have an app for it. Vecdo has none.
- **Work on another computer or in a cloud.** All three can do that. With Vecdo the agents run on the computer where Vecdo runs.
- **Linux.** Orca and T3 Code have an app for it.

From their own pages, read on 30 December 2026:

| | Vecdo | Orca | T3 Code | Conductor |
|---|---|---|---|---|
| Agents | Claude Code, Codex, Antigravity | [Any agent with a command line](https://orca.dev/docs/agents/supported) | [Ten by name, and any that speaks ACP](https://github.com/pingdotgg/t3code) | [Claude Code, Codex, Cursor, OpenCode, Muse Code, Antigravity](https://www.conductor.build/docs/reference/harnesses) |
| Desktop | Mac, Windows (beta) | [Mac, Windows, Linux](https://github.com/stablyai/orca) | [Mac, Windows, Linux](https://github.com/pingdotgg/t3code), and in the browser | [Mac](https://www.conductor.build/docs/reference/harnesses) |
| Phone | No | [iOS, Android](https://github.com/stablyai/orca) | [iOS, Android](https://github.com/pingdotgg/t3code) | [iOS](https://www.conductor.build/docs/reference/remote-control) |
| Agents on another computer | No | [Over SSH, on a server of yours, or in your own cloud account](https://orca.dev/docs/ways-to-run) | [On any machine that runs it](https://github.com/pingdotgg/t3code) | [In its cloud](https://www.conductor.build/docs/reference/security-and-permissions) |
| What an agent may do at first, on your computer | You choose when you set it up, and neither is chosen beforehand: work without asking, or ask you before what cannot be undone. Both in the sandbox of Vecdo, on a Mac and on a Windows that is new enough | [Starts agents with their flag that skips permissions. "Manual" is a setting](https://orca.dev/docs/agents/supported) | ["Full access", without approval prompts. Three stricter modes](https://t3.codes/docs/permission-modes) | [What your user account may do, "without sandboxing"](https://www.conductor.build/docs/faq). [Some steps may ask, and its cloud has sandboxes](https://www.conductor.build/docs/reference/security-and-permissions) |
| Price of the app | [Nothing](#what-does-it-cost) | [Free](https://github.com/stablyai/orca) | [Nothing](https://t3.codes/docs/faq) | [Free](https://www.conductor.build/docs/reference/harnesses). [Its cloud needs the Pro plan](https://www.conductor.build/changelog/0.78.0-introducing-conductor-cloud) |
| Source code | [AGPL-3.0](../LICENSE) | [MIT](https://github.com/stablyai/orca) | [MIT](https://github.com/pingdotgg/t3code) | No license found on the pages that were read |

## What does it cost?

You can download Vecdo and use it without paying. Nothing in the app asks for money for Vecdo itself, and there is no account to make. What you pay is your plan or your API key at Anthropic, OpenAI or Google, and you pay it to them.

A [commercial license](../README.md#license) is for companies that cannot use the AGPL. This repository names no price for it.

Whether there will ever be a paid edition is not written anywhere here, so this page promises nothing about it. The [agreement for contributors](../CLA.md) leaves room for one. What you have already you keep: the rights that the AGPL gives you to a version are irrevocable, as long as you keep to its conditions.

## What does the license mean for me?

This is a short version and no legal advice. The [license](../LICENSE) counts.

- **You use Vecdo for your work, also in a company:** you owe nothing for it. The AGPL covers Vecdo itself, not the code that you or your agents write with it.
- **You change Vecdo only for yourself:** you owe nothing either.
- **You give Vecdo to others, or let them use a changed one over a network:** they get its source from you, under the AGPL too.
- **You want to build it into a product without that:** ask for a [commercial license](../README.md#license).

## Who writes it?

One person, Myat Min Lu, decides what Vecdo does, and [agents write it](#is-vecdo-itself-written-by-agents). It is an early project, so expect bugs and changes, and an answer can take a while. That is a risk that you should know. The source is here under a free license, so others can go on with it if the author stops.

## Is Vecdo itself written by agents?

Yes, agents wrote it. The rules that they have to follow are in [AGENTS.md](../AGENTS.md), with what the owner decided and often the day of it. The tests are in this repository too, and GitHub runs them for each pull request on Mac, Windows and Linux.

Tests do not find every mistake. All of the code is here, so you can read it before you trust it with yours.

## Where does my code go, and is there telemetry?

Your code goes to the company of the agent that you use, as it does without Vecdo. There is no server of Vecdo, and no telemetry in its code. But the programs that it starts can have their own, and Vecdo itself connects to the internet, for example to look for a new version. [Where your code and your data go](privacy.md) lists what was found, and what stays on your computer.

## Is the sandbox safe?

It stops much and not everything. The network is open, and an agent can read most of your files. On Windows it needs a new version of Windows 11, and there is none on Linux. [The page about it](sandbox.md) has a test for each thing that it blocks, and a list of what it does not.

## Does it use more tokens?

Than the same agent alone, most likely yes, because Vecdo adds work of its own. How much was not measured, so there is no number here.

- Vecdo tells the agent how to work in it, your rules, and its notes about the project and the task.
- An agent reviews each change after the checks pass, but not one of only documentation. What the review finds goes back to the agent that did the work.
- Checks that fail go back to the agent, up to three times.
- Short runs make the title of a new chat, or tell a chat what became of the tasks that it started.
- With full permission, a separate check looks at some steps before they run, like a merge that you asked for.
- A short check reads what you wrote where it may mean that the work is to stop, or that a stopped task goes on.
- Before you are asked about a command that Vecdo cannot read by its rules, two short runs read it. A command that was read is not read again while nothing in it changed.
- [The Decider](../README.md#the-decider) and [Vecdo Bot](../README.md#vecdo-bot) use a model too. Both are off until you turn them on.

Many tasks at once also reach a limit sooner than one.

**To use less:** turn off **Review what a task changed** in Settings › General, or choose another account and model under **Who reviews**. `vecdo checks off` turns the checks off in a project. **Settings › Usage** shows the time of the agents and of the reviews, and the tokens where the agent says them. The [table of these runs](privacy.md#when-vecdo-starts-a-model-by-itself) says which account each uses.

## Do the providers allow it, and may I use several accounts?

Only they can answer that, for your plan and your country. Vecdo cannot tell you that it is allowed, and this is no legal advice. The words in quotation marks were on their pages on 30 December 2026.

**Anthropic**

- It "does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users". Developers of products "should use API key authentication". This does not "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription". It may enforce all of this "without prior notice". The limits of its plans "assume ordinary, individual usage". ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance))
- You may not make your account "available to anyone else". ([Consumer terms](https://www.anthropic.com/legal/consumer-terms))
- Several accounts "to avoid detection", or another account to get around a ban, are forbidden. ([Usage policy](https://www.anthropic.com/legal/aup))

**OpenAI**

- It offers `codex app-server`, with which Vecdo starts Codex, for "a deep integration inside your own product". ([App Server](https://learn.chatgpt.com/docs/app-server))
- You may not "circumvent any rate limits or restrictions", "programmatically extract data or Output", or make your account "available to anyone else". ([Terms of use](https://openai.com/policies/terms-of-use/))

**Google**

- Its sign-in may not be used "directly within third-party software". To run Antigravity unmodified is permitted, "such as wrapping it with a third-party user interface". Forbidden is "sharing, pooling, or reselling individual entitlements across multiple users". ([Terms](https://antigravity.google/terms))

No sentence was found on these pages that says how many plans one person may have. If you are not sure, ask the company, because it can block an account.

What Vecdo does:

- It starts the official programs, unchanged. You sign in with them, and they keep the sign-ins of Claude, ChatGPT and Google, not Vecdo.
- You can add several accounts of Claude Code and Codex, like one for work and one of your own. They have to be yours.
- When an account reaches its limit, its tasks wait for the reset. Going on with another account is off at first, and so is Vecdo Bot, which chooses among the accounts that you tick for it, and among the API keys that you tick, as far as the budget that you set for each. Read the terms of your provider before you turn one of these on: to get around a limit with a second account can be just what they forbid.

## Why does Windows warn me about the installer?

Because it is not signed. Windows shows "Windows protected your PC". If you got the file from the [releases of this repository](https://github.com/myatminlu/vecdo/releases) and want to go on, press **More info**, then **Run anyway**. The warning comes because Windows does not know who made the file. That is no proof that the file is bad, and this page is no proof that it is good. [Check a download](verify-download.md) says how to see from which commit a file was built on GitHub, for releases after 0.1.10. The warning stays all the same. If you do not want to run an unsigned program, do not install Vecdo on Windows.

Windows is a beta. [Limits](../README.md#limits) says what it needs.

## What is not there?

- An app for the phone.
- An app for Linux. The engine and the command line start there, without a sandbox.
- Agents other than Claude Code, Codex and Antigravity.
- Agents on another computer or in a cloud.
- A signed installer for Windows.
- Chats of Antigravity from before Vecdo. Those of Claude Code and Codex [come along](../README.md#work-from-before-vecdo).

This is a list of what is missing, not of what is promised. The [release notes](https://github.com/myatminlu/vecdo/releases) say what is new and what was not tried yet.

Is something wrong here, also about another app? Please [open an issue](https://github.com/myatminlu/vecdo/issues).
