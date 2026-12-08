# The skills Vecdo brings along

Every agent on every account gets these, besides the skills of the user in `~/.agents/skills` and of a repository in `.agents/skills`. A skill of the user or of the repository with the same name wins, and each one can be turned off in Settings › Skills and tools or with `vecdo skills off <name>`.

They come from [vector-skills](https://github.com/myatminlu/vector-skills) at 91d46aa, under its MIT license in `LICENSE`, without its evals. To update them, copy the folders again from there.

- `code-implementation`: read the real code first, find the cause, reuse what exists, and verify.
- `bug-fixing`: reproduce, find the root cause, fix it at the right layer, and look for the same defect elsewhere.
- `code-quality-check`: a review with evidence, findings by severity and a verdict.
- `decision-making`: weigh options, likelihood, consequence and reversibility, and say what is assumed.

Vecdo's own, as the owner asked on 2026-12-08:

- `show-ui-first`: before a screen is built or changed, draw it as a live page in the product's own style, with numbered options and a recommendation, show it with `show_artifact` and let the user choose. `template.html` is where such a page starts. Turned off, agents still show a screen first when the user asks for it.
