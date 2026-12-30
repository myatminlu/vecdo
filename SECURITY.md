# Security

Vecdo lets coding agents run commands on your computer, so a hole in it matters. [What the sandbox blocks, and what it does not](docs/sandbox.md) says what to expect of it.

## Report a problem

Please report it privately, not in a public issue or pull request: **[Report a vulnerability](https://github.com/myatminlu/vecdo/security/advisories/new)**. You need an account on GitHub. The report is seen only by you and those who look after Vecdo.

If that page does not open for you, open an issue that says only that you want to report a security problem, and nothing about what it is.

What helps:

- the version of Vecdo (Settings › General › Updates) and of your system
- the agent, and whether the project had Full access and full permission was on
- the steps, what happened, and what you expected

Try it with files and keys that you made for the test. Leave real passwords, keys and data of others out of the report.

Vecdo is the project of one person, so there is no promise how fast an answer or a fix comes.

## Which versions get fixes

Only the newest [release](https://github.com/myatminlu/vecdo/releases/latest). A fix comes with a new release, and older ones are not mended. The app updates itself, unless you turned that off in Settings › General › Updates.

## What counts as a security problem

- A program in the sandbox does what the [page about it](docs/sandbox.md#what-it-blocks) says that it blocks.
- An agent can read a password, a key or a sign-in in a file where a well-known tool usually keeps it. The list of closed files is never complete, and a report makes it longer.
- What an agent wrote in the sandbox runs outside it later, without you starting it.
- Something other than you gives a permission, turns on Full access or full permission, or answers as you.
- Another computer or another user of this one can talk to the engine of Vecdo.
- Vecdo installs an update that is not from its releases.

## What does not

- What the page lists under [What it does not block](docs/sandbox.md#what-it-does-not-block), like the open network on a Mac. An idea how to close it is welcome as an issue.
- What an agent does in a project with Full access, or with a command that you allowed to run outside the sandbox.
- A bug in Claude Code, Codex or Antigravity themselves. Please report that to Anthropic, OpenAI or Google.

Not sure? Report it privately.
