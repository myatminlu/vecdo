# The skills Vecdo brings along

Every agent on every account gets these, besides the skills of the user in `~/.agents/skills` and of a repository in `.agents/skills`. A skill of the user or of the repository with the same name wins, and each one can be turned off in Settings › MCP and skills or with `vecdo skills off <name>`.

They come from [vector-skills](https://github.com/myatminlu/vector-skills) at 91d46aa, under its MIT license in `LICENSE`, without its evals. To update them, copy the folders again from there.

- `code-implementation`: read the real code first, find the cause, reuse what exists, and verify.
- `bug-fixing`: reproduce, find the root cause, fix it at the right layer, and look for the same defect elsewhere.
- `code-quality-check`: a review with evidence, findings by severity and a verdict.
- `decision-making`: weigh options, likelihood, consequence and reversibility, and say what is assumed.

Vecdo's own, as the owner asked on 2026-12-08:

- `show-ui-first`: before a screen is built or changed, draw it as a live page in the product's own style, with numbered options and a recommendation, show it with `show_artifact` and let the user choose. `template.html` is where such a page starts. Turned off, agents still show a screen first when the user asks for it.

As the owner asked on 2026-12-19, written for Vecdo, with nothing taken from elsewhere:

- `git-safely`: what a git command destroys and what really brings it back, for every agent that touches git: reading the state first, a table of each action with what is lost, the way back and whether Vecdo asks, the form that can be undone, conflicts and lost work, and what is special about the worktrees, the shared stash and the main branch of Vecdo. It gives knowledge and no permission: what is asked is decided by `src/policy.ts` and `src/decisions.ts`, which read no skill. `test/git-skill.test.ts` runs every command of its table through the policy and through what the user is asked about with the settings as they are at first (`wantsAsked` of `src/decisions.ts`), and fails when the two disagree, so change the table together with them.
- `local-setup`: before an agent makes a database, a container, a volume, a port or an env file, it looks for what the project already has on this computer and uses that again. It makes a new one only with a reason, a copy of its own only when it changes the schema or destroys data, writes what it made as a line `Local setup: …` in `learned.md`, never with a secret, and removes what was only its own.

The engine tells an agent when to read these two (`READ_FIRST` in `src/instructions.ts`), and only while the skill of that name is the one written here: not when it is turned off, and not when the repository, the user or another agent brings one of the same name, which wins and whose text is not Vecdo's. The description in the front matter is a plain YAML value, so it holds no `: ` and no ` #`: the CLIs read these files with parsers of their own.
