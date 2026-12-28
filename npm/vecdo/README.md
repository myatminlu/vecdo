# vecdo

Opens the [Vecdo](https://github.com/myatminlu/vecdo) desktop app from a terminal. Vecdo runs many coding agents at once on your computer, each task in a git worktree of its own.

```bash
npx vecdo
```

- **Vecdo is installed:** it opens, or comes to the front when it runs already. The package looks for `Vecdo.app` in `/Applications` and `~/Applications` on a Mac, and on Windows for the app where its installer puts it, `%LOCALAPPDATA%\Programs\vecdo`.
- **Vecdo is not installed:** it shows where the official downloads are, https://github.com/myatminlu/vecdo/releases/latest. It downloads and installs nothing.
- **Linux:** there is no app for Linux yet, and it says so.

`npx vecdo --help` shows this in short, and `npx vecdo --version` the version of this package, which is not the one of the app.

## Not the full command line yet

The full `vecdo` command, which starts, follows and answers tasks in the terminal, is **not on npm yet**. It runs from the source, see [Try it](https://github.com/myatminlu/vecdo#try-it). When it comes to npm, it takes the place of this package, under the same name and with a higher version. `vecdo` alone may then open its screen in the terminal instead of the app.

If you linked that command from the source already, do not install this package globally: both are called `vecdo`. `npx vecdo` starts the linked one when it is in the folder of npm's global commands, and `npx vecdo@latest` always starts this package.

## What it does on your computer

It has no dependencies and no install scripts, changes no file, asks no server and sends nothing. The one program that it starts is the app: with `/usr/bin/open` on a Mac, and `Vecdo.exe` itself on Windows. What npm adds to the environment for `npx` is taken out first, so that the agents of Vecdo do not work with it. Your own variables stay, like `NPM_TOKEN`, but for a setting of npm that you wrote in small letters, like `npm_config_registry`, because npm writes its own the same way: put that one in your `.npmrc`. All of it is in [one short file](https://github.com/myatminlu/vecdo/blob/main/npm/vecdo/lib/vecdo.js).

## License

[AGPL-3.0-only](https://github.com/myatminlu/vecdo/blob/main/LICENSE), like Vecdo itself.
