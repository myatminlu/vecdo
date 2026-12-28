# Vecdo on npm

`npm/vecdo` is the package `vecdo` of npm: `npx vecdo` opens the app, or shows where to download it. It is small, but it works, because npm may take away a name that is only reserved ([disputes](https://docs.npmjs.com/policies/disputes)). The full command line of `apps/cli` is not on npm.

- It is not in the pnpm workspace, and nothing of Vecdo depends on it.
- It has no dependencies, no install scripts and no code of the engine, and asks no server. `scripts/npm-vecdo.test.ts` checks this and what it does, without opening the app.
- It opens the app only from where the installers put it. `open -b org.vecdo.desktop` could start a build of a developer, whose engine takes the place of the one that runs.
- It takes out what npm adds to the environment first. The engine and its agents would get it from the app, and with `npm_config_yes` of `npx --yes vecdo` their `npx` installs without asking. What the user set stays, like `NPM_TOKEN`; only a setting in small letters, like `npm_config_registry`, cannot be told from npm's own and goes too.

## Versions

npm never takes the same version twice, also not after `npm unpublish`. This package stays at 0.0.x. The full command line gets the version of Vecdo, the one of the root `package.json`, which is always higher: then `npx vecdo` starts it by itself, also where 0.0.x is in the cache of npx. Try it first as a version like `0.2.0-beta.1` with `npm publish --tag next`, which `npx vecdo` does not take.

## Publishing

Only the owner publishes, by hand and with two-factor authentication. No agent does, and there is no token.

```bash
npm pack --dry-run ./npm/vecdo   # only LICENSE, README.md, bin/vecdo.js, lib/vecdo.js and package.json
npm login
npm publish ./npm/vecdo
```

npm scans a new version for about 5 to 15 minutes before anybody can install it. After that, `npx vecdo@latest --version` tries it. Without `@latest`, npx starts a `vecdo` that is linked from the source in the folder of npm's global commands, and `npm install -g vecdo` refuses to replace it.

## What the full command line needs first

1. **One package.** `@vecdo/cli` needs `@vecdo/engine`, `@vecdo/client` and `@vecdo/protocol`, which are private and `workspace:*`. With all four inside `vecdo`, they are always of the same version, and nobody can put something else in the place of one.
2. **JavaScript.** They are TypeScript, whose types Node.js does not strip in `node_modules`. `compile()` in `apps/desktop/scripts/win.mjs` makes JavaScript of them already. `drizzle/` and `skills/` of the engine have to come along, and `vecdo-windows.exe` for Windows.
3. **The same engine as the app.** `openEngine()` stops an engine whose `codeOf()` is another one, when it runs no turn. That is a hash of the files, and the app on a Mac has the TypeScript, so the command and the app would stop each other's engine even at the same version. Compare the version instead, or let the command use the engine of the installed app. This is the hardest one.
4. **One place for the engine.** npx keeps a copy for each way to write the name, like `vecdo` and `vecdo@latest`, and puts a newer version into the same folder. The engine goes on after the command has ended, so start it only from a global install or the app, never from such a copy.
5. **Node.js 26.** npm only warns about `engines`, so `bin/vecdo.js` has to say it itself, in words that an old Node.js can read.
6. **Native packages.** `better-sqlite3` and `node-pty` come ready-made, but `node-pty` has two install scripts, which npm 12 does not run by default, and nothing for Alpine Linux. Try it with npm 12 on macOS, Linux and Windows.
7. **The patch of `pi-tui`.** npm does not know `patches/`, and without it the width of Burmese is wrong in the terminal. Put the patched copy in the package, or bring the patch to its authors.
8. **The release.** The workflow Release publishes with [trusted publishing](https://docs.npmjs.com/trusted-publishers), without a token and after the approval of the environment `release`, once the app of that version is out.
9. **What `vecdo` alone does.** Here it opens the app, in `apps/cli` its screen in the terminal. Decide it, and say it in the release.
