import { basename, extname } from 'node:path'
import { DIGITS, isOf } from './letters.ts'
import { bytesOf } from './line-files.ts'
import { split } from './line-forms.ts'
import { callsOfScript } from './line-names.ts'
import { callsOf } from './line-runs.ts'
import { startedBy } from './line-starts.ts'
import { concernsOf, MAX_LINE, runnerCommand, runs, withFilesNow } from './policy.ts'
import { type Call, cmdLine, type Dialect, ownWords, powerShellRuns, programOf, SHELLS, shellRuns } from './shell.ts'

// Which commands of agents use much of this computer for a while: tests, type checks, linters and builds. They wait for
// their turn with the checks of the engine (check-queue.ts), as the owner asked on 2027-01-01, because users said that
// their computers stood at 100 %. Measured the day after: an agent that thinks or waits takes 80 to 185 MB and nearly no
// processor, one whose tests run 2 to 3 GB and four cores. So it is these commands that make a computer slow, and not
// how many agents there are.
//
// It goes by names, each word compared whole with lists of what is known, and follows the scripts of a package.json and
// of the shell to what they run. What is on no list runs at once, as before: this allows and refuses nothing, and a
// command that it does not know is seen in what the computer measures. One that it takes for heavy and is not waits for a
// moment at most, when others run.
//
// What does not end by itself, like a server, a watcher or an emulator, never waits here: it would keep its place for
// good. What builds first and then stays has one for as long as most builds take (`ends`).

/** What a command runs that uses much of the computer. */
export interface Heavy {
  /** In a word or two, like vitest or pnpm build. What the agent calls it is in it only where that looks like a name. */
  name: string
  /** Whether it ends by itself. `pnpm build && pnpm start` does not, and with some nobody can tell. */
  ends: boolean
}

/** Where a command runs, as the policy takes it. */
export interface HeavyPlace {
  folders: string | readonly string[]
  /** `null` where nobody knows in which folder the shell stands. */
  folder?: string | null | undefined
  dialect?: Dialect
}

/** How much work of the engine the scripts of one command may take. What is not followed by then counts by its name. */
const FOLLOW_MS = 300
/** How deep a command in a word of another one is followed, like in `docker exec app sh -c 'timeout 60 pnpm test'`. */
const DEEPEST = 6
/** Among how many words behind `docker exec` and `docker run` the command in the container is looked for. */
const MOST_WORDS = 200
/** What a name that people give to a script or a target is made of, and how long it is at most to be shown. */
const IN_NAMES = new Set('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:-_./#@')
const LONGEST_NAME = 40
/** Programs that read each file by itself take a moment for so many that are named one by one. */
const MOST_FILES = 10

/** Tests and type checks, with whatever words but those below. */
const WHOLE = split(`
  vitest jest mocha ava jasmine karma wdio nightwatch testcafe test-storybook bats
  pytest py.test unittest tox nox behave robot rspec cucumber parallel_rspec parallel_test minitest
  phpunit pest paratest codecept ctest gotestsum ginkgo
  tsc tsgo vue-tsc svelte-check mypy pyright basedpyright phpstan psalm staticcheck dialyzer
  webpack rspack rsbuild rslib rollup tsup tsdown unbuild microbundle electron-builder electron-packager
  typedoc knip madge depcruise detekt ninja
`)
/** Linters, which take a moment for a few files. */
const BY_FILE = split('eslint stylelint biome prettier rubocop pylint flake8 black isort ktlint phpcs php-cs-fixer')

/** Words of programs, by the names of these. */
function wordsOf(programs: Record<string, string>): ReadonlyMap<string, ReadonlySet<string>> {
  return new Map(Object.entries(programs).map(([program, words]) => [program, split(words)]))
}

/** Programs that do such work with one of these as their first word. */
const WITH_WORD = wordsOf({
  playwright: 'test',
  cypress: 'run',
  detox: 'build test',
  next: 'build lint',
  nest: 'build',
  nuxt: 'build generate typecheck',
  nuxi: 'build generate typecheck',
  vite: 'build',
  'electron-vite': 'build',
  'electron-forge': 'make package',
  vinxi: 'build',
  parcel: 'build',
  remix: 'build vite:build',
  'react-router': 'build',
  astro: 'build check',
  gatsby: 'build',
  docusaurus: 'build',
  vitepress: 'build',
  vuepress: 'build',
  storybook: 'build',
  'react-scripts': 'build test',
  craco: 'build test',
  'vue-cli-service': 'build lint test:unit',
  ng: 'build lint',
  ember: 'build test',
  quasar: 'build',
  tauri: 'build',
  expo: 'export prebuild',
  'react-native': 'build-ios build-android bundle',
  cap: 'build',
  vercel: 'build',
  netlify: 'build',
  deno: 'test check lint bench compile',
  go: 'test build vet install generate',
  'golangci-lint': 'run',
  cargo: 'test t build b check c clippy bench doc d nextest install miri tarpaulin llvm-cov package rustc fix',
  'wasm-pack': 'build test',
  trunk: 'build',
  swift: 'build test',
  pod: 'install update',
  carthage: 'build update bootstrap',
  tuist: 'build test generate',
  flutter: 'build test analyze drive',
  dart: 'test analyze compile',
  build_runner: 'build test',
  dotnet: 'test build publish pack',
  bazel: 'build test coverage',
  bazelisk: 'build test coverage',
  buck2: 'build test',
  pants: 'test check lint package',
  meson: 'compile test',
  dune: 'build test runtest',
  stack: 'build test bench install',
  cabal: 'build test bench install',
  zig: 'build test',
  nix: 'build flake',
  mix: 'test compile dialyzer credo release',
  rebar3: 'ct eunit compile dialyzer release',
  crystal: 'build spec',
  lein: 'test compile uberjar',
  sbt: 'test compile package assembly',
  mill: 'test compile assembly',
  rails: 'test test:all test:system assets:precompile',
  manage: 'test',
  artisan: 'test',
  hatch: 'test build',
  coverage: 'run',
  stryker: 'run',
  hugo: 'build',
  jekyll: 'build',
})

// What a word says goes by the program that gets it: `jest -v` tells its version and `pytest -v` runs all tests, `vitest
// --ui` stays open and `mocha --ui tdd` says how its tests are written, `npm -w web` names a workspace and `prettier -w`
// writes. So what stands in a list for all of them has its exceptions beside it, by the names of these.

/** With one of these a program only tells something and ends at once, whatever else it gets. */
const ONLY_TELLS = split(`
  --help --version --listTests --list-tests --showConfig --show-config --print-config --list --collect-only
  --co --init --clearCache --env-info --dry-run --dry --dry=json --stop --status --tasks
`)
/** The same with one of these alone. */
const TELLS_ALONE = split('-v -V -h -T -version list init')
/** But these do all of their work with it and say more of that, stop at the first that fails, or build before they tell. */
const WORKS_WITH = wordsOf({
  pytest: '-v',
  'py.test': '-v',
  unittest: '-v',
  minitest: '-v',
  tox: '-v',
  nox: '-v',
  behave: '-v --stop',
  cucumber: '-v',
  phpunit: '-v',
  pest: '-v',
  paratest: '-v',
  ginkgo: '-v',
  ctest: '-V',
  mypy: '-v',
  flake8: '-v',
  phpcs: '-v',
  'php-cs-fixer': '--dry-run',
  ninja: '-v',
  rake: '-v',
  cargo: '--list',
  dotnet: '--list-tests',
  swift: '--list-tests',
})

/** With one of these a program stays until somebody ends it, whichever it is. */
const STAYS_WITH = split('--watch --watchAll --watch-all --watch=true --serve')
/** Programs that stay like that by themselves. */
const SERVERS = split(`
  nodemon webpack-dev-server http-server live-server serve vite-node ts-node-dev browser-sync json-server uvicorn
  gunicorn hypercorn daphne streamlit jupyter emulator metro ngrok cloudflared air watchexec entr
`)
/** And those that do with one of these, as their first word or as an option. */
const SERVES = wordsOf({
  next: 'dev start',
  nuxt: 'dev start preview',
  nuxi: 'dev start preview',
  nest: 'start -w',
  vite: 'dev serve preview -w',
  'electron-vite': 'dev preview -w',
  'electron-forge': 'start',
  vitest: 'watch dev --ui -w',
  mocha: '-w',
  ava: '-w',
  karma: '--no-single-run',
  testcafe: '--live -L',
  ginkgo: 'watch',
  tsc: '-w',
  tsgo: '-w',
  'vue-tsc': '-w',
  pyright: '-w',
  basedpyright: '-w',
  webpack: 'serve server s watch w -w',
  rspack: 'serve server s dev -w',
  rsbuild: 'dev preview -w',
  rslib: 'mf-dev -w',
  rollup: '-w',
  tsdown: '-w',
  microbundle: 'watch -w',
  gradle: '--continuous -t',
  gradlew: '--continuous -t',
  astro: 'dev preview',
  remix: 'dev vite:dev',
  gatsby: 'develop serve',
  docusaurus: 'start serve',
  storybook: 'dev',
  'react-scripts': 'start',
  ng: 'serve test',
  expo: 'start',
  'react-native': 'start',
  // To look for a mistake it waits for somebody. For others --debug is a kind of build, like `flutter build apk --debug`.
  playwright: 'show-report codegen open --ui --debug',
  cypress: 'open --no-exit',
  rails: 'server s',
  artisan: 'serve',
  manage: 'runserver',
  flask: 'run',
  wrangler: 'dev',
  firebase: 'emulators:start serve',
  hugo: 'server serve -w',
  jekyll: 'serve -w',
  deno: 'serve',
  dotnet: 'watch',
  turbo: 'watch',
  nx: 'watch serve',
  build_runner: 'watch serve',
})
/** Those that build first, and then run what they built, which may be a server. */
const BUILDS_AND_STAYS = wordsOf({
  expo: 'run:ios run:android',
  'react-native': 'run-ios run-android',
  flutter: 'run',
  cargo: 'run r',
  dotnet: 'run',
  swift: 'run',
  tauri: 'dev',
})

const PACKAGE_MANAGERS = split('npm pnpm yarn bun')
const BY_NPX = split('npx bunx pnpx')
/** Commands of theirs that are no script of a project, whatever their name is. */
const OF_MANAGER = split(`
  add remove rm uninstall un install i ci update up upgrade why ls list ll info view show outdated audit config get set
  cache store init create link unlink publish pack whoami patch patch-commit dedupe prune rebuild root bin
  env import fetch licenses doctor completion version pkg search docs repo bugs fund star stars token owner team access
`)
/** With these they start a program of the project, or of a package that they get for it. */
const STARTS_PROGRAM = split('exec dlx x')
/** Options with a value of its own, which is neither the name of a script nor a file to look at. */
const TAKES_VALUE = split(`
  -C --dir --prefix --cwd -F --filter -w --workspace --package --loglevel --reporter -f --file -p --project --projects
  --scope --exclude --ignore --since --sdk -sdk --toolchain -j --jobs
`)
/** But these have none there: `pnpm -w` is for the first folder of a workspace, and `task -f` does it once more. */
const TAKES_NONE = wordsOf({
  npm: '-f',
  npx: '-f',
  pnpm: '-w',
  'npm-run-all': '-p',
  'npm-run-all2': '-p',
  make: '-w',
  gmake: '-w',
  task: '-f',
  'go-task': '-f',
  mage: '-f',
  mise: '-f',
  grunt: '-f',
  gradle: '-w',
  gradlew: '-w',
  prettier: '-w',
  ktlint: '-F',
  phpcs: '-p',
  black: '-C',
})
/** They run a file by its name, like `bundle exec rspec`, `xcrun xcodebuild`, `php artisan` or `c8 mocha`. */
const BY_FILE_NAME = split('php ruby bundle xcrun fvm c8 nyc')
/** What may stand before `run` where Dart starts a program of a package, like `flutter pub run build_runner build`. */
const BEFORE_RUN_OF_DART = split('pub packages global')
const CONTAINERS = split('docker podman nerdctl docker-compose podman-compose')
/** What they do that may be such work, and what else: the first of both says it, as one may have a container called build. */
const IN_CONTAINERS = split('build bake up exec run')
const ELSE_IN_CONTAINERS = split(`
  logs ps images inspect stop start kill rm rmi pull push tag cp stats top events info version network
  volume system context config restart pause unpause wait port attach create save load import export commit diff history
  rename search update down ls prune watch
`)
/** With one of these `docker compose up` ends: at once, or with what one of its containers runs, like its tests. */
const ENDS_IN_CONTAINERS = split(`
  -d --detach --wait --abort-on-container-exit --abort-on-container-failure --exit-code-from
`)
/** They run the scripts of several packages, or several scripts, by their names. */
const RUNS_NAMES = split(`
  turbo nx lerna rush moon wireit npm-run-all npm-run-all2 run-p run-s wsrun ultra composer melos
`)
/** Behind these options of nx stand its targets, when it runs them in several projects. */
const TARGETS_OF_NX = split('-t --target --targets')
/** They run what a file of theirs says behind a name. */
const BY_TARGET = split('make gmake nmake just task go-task rake invoke inv poe gulp grunt jake mage mise fastlane')
/** Without a name these build what stands first in their file, and Rake runs what is its default, mostly the tests. */
const BUILDS_ALONE = split('make gmake nmake rake')

/** Parts of the names that people give to scripts and targets that do such work. */
const NAMES = split(`
  test tests testing spec unit integration e2e coverage bench build builds rebuild compile bundle lint eslint typecheck
  types tsc
  check checks ci verify validate analyze clippy vet
`)
/** And for the targets of make and the like also these. */
const TARGETS = split('all release dist package image')
/** One with such a part stays, and with one of the others nobody can tell. */
const WATCHED = split('watch watcher')
const UNSURE = split('dev start serve server ui open debug live preview')

/** The tasks of Gradle that only look, tidy up or run the program. */
const LIGHT_IN_GRADLE = split(`
  tasks projects properties dependencies dependencyInsight help clean wrapper init signingReport buildEnvironment
  outgoingVariants components model
`)
const RUNS_IN_GRADLE = split('run bootRun runServer runClient')
/** The steps of Maven from the first that compiles on. */
const OF_MAVEN = split('compile test-compile test package integration-test verify install deploy site')
/** What xcodebuild only tells or sets up. */
const TELLS_IN_XCODE = split(`
  -version -list -showsdks -showBuildSettings -showdestinations -showTestPlans -checkFirstLaunchStatus -help -usage
  -license -runFirstLaunch -downloadPlatform -downloadAllPlatforms
`)

/** What stands in a line, as far as its words say it. */
interface Seen {
  /** What is heavy for sure, and what only its name says: the program, and what the agent or the project calls it. */
  heavy: string[]
  named: [program: string, name: string][]
  /** Something in it stays until somebody ends it. */
  stays: boolean
  /** It runs scripts that say more: those of a package.json, or files of the shell. */
  follows: boolean
  /** What is looked at now runs in a container already. */
  isInside: boolean
}

/** What a command starts: a line for a shell, or the words of another command. */
type Started = { line: string; dialect?: Dialect } | { words: readonly string[] }

/** What of a command of an agent uses much of this computer, `null` for one of which nothing is known to. */
export function heavyIn(line: string, { folders, folder, dialect = 'sh' }: HeavyPlace): Heavy | null {
  if (line.length > MAX_LINE) return null
  const seen: Seen = { heavy: [], named: [], stays: false, follows: false, isInside: false }
  lookAt(callsOf(line, dialect) ?? [], seen)
  if (seen.follows) {
    const judge = () => concernsOf(line, folders, folder, 0, false, dialect)
    const { scripts, files } = withFilesNow(judge, FOLLOW_MS)
    for (const script of scripts) lookAt(callsOf(script.line) ?? [], seen)
    for (const file of files) lookAt(callsOfScript(bytesOf(file)?.toString('utf8') ?? '', file) ?? [], seen)
  }
  const [sure] = seen.heavy
  if (sure !== undefined) return { name: sure, ends: !seen.stays }
  const [said] = seen.named
  if (!said) return null
  const [program, name] = said
  return { name: isShown(name) ? `${program} ${name}` : program, ends: !seen.stays && !isUnsure(name) }
}

function lookAt(calls: readonly Call[], seen: Seen, depth = 0): void {
  for (const call of calls) ofWords(ownWords(call), seen, depth, call)
}

/** A command by its words, and what it starts in them. */
function ofWords(words: readonly string[], seen: Seen, depth = 0, call?: Call): void {
  if (depth > DEEPEST) return
  for (const next of startsOf(words, seen, call)) {
    if ('words' in next) ofWords(next.words, seen, depth + 1)
    else lookAt(callsOf(next.line, next.dialect ?? 'sh') ?? [], seen, depth + 1)
  }
}

function startsOf(words: readonly string[], seen: Seen, call?: Call): Iterable<Started> {
  const started = startedBy(words).words
  if (started.length === 0) return []
  const starter = programOf(started[0] ?? '')
  if (BY_NPX.has(starter)) return ofNpx(starter, started.slice(1))
  const { path, args, inner } = runs(words)
  if (inner !== null) return [{ line: inner }]
  const program = programOf(path)
  if (SHELLS.has(program)) {
    const ran = shellRuns(args)
    if (ran === 'input') return [{ line: call?.stdin ?? '' }]
    if (ran === 'nothing') return []
    if ('line' in ran) return [{ line: ran.line }]
    seen.follows = true
    return []
  }
  if (program === 'powershell' || program === 'pwsh') {
    const { line, file } = powerShellRuns(args)
    if (file) seen.follows = true
    return line ? [{ line, dialect: 'powershell' }] : []
  }
  if (program === 'cmd') return [{ line: cmdLine(args) ?? '', dialect: 'cmd' }]
  const elsewhere = runnerCommand(program, args)
  if (elsewhere) return elsewhere.commands.map((command) => ({ words: command }))
  if (PACKAGE_MANAGERS.has(program)) return ofPackage(program, args, seen)
  if (CONTAINERS.has(program)) return ofContainer(args, seen)
  if (program === 'node' || program === 'tsx' || program === 'ts-node') return ofNode(args, seen)
  if (program.startsWith('python') || program === 'py') return ofPython(args, seen)
  if (program === 'dart' || program === 'flutter' || program === 'pub') {
    const ran = ranByDart(program, args)
    if (ran) return [{ words: ran[0] === 'test' ? ['dart', ...ran] : ran }]
  }
  if (BY_FILE_NAME.has(program)) {
    // Not the value of an option, like in `php -d memory_limit=-1 vendor/bin/phpunit`.
    const at = placesOfWords(args, program).find((place) => !args[place]?.includes('='))
    return at === undefined ? [] : [{ words: [withoutEnding(args[at] ?? ''), ...args.slice(at + 1)] }]
  }
  const does = kindOf(program, args)
  if (does === 'heavy' || does === 'builds') seen.heavy.push(program)
  if (does === 'named') {
    const names = namesIn(program, args)
    seen.named.push([program, names.find(isNamed) ?? names.find((name) => TARGETS.has(name)) ?? ''])
    if (names.some(staysByName)) seen.stays = true
  }
  if (does === 'stays' || does === 'builds') seen.stays = true
  // A script of the shell by its own name.
  if (does === null && (path.includes('/') || path.includes('\\') || extname(path) !== '')) seen.follows = true
  return []
}

/** `builds`: first, and then it stays. */
type Kind = 'heavy' | 'named' | 'stays' | 'builds' | null

/** What a program does by its name and its words. */
function kindOf(program: string, args: readonly string[]): Kind {
  if (SERVERS.has(program)) return 'stays'
  const works = WORKS_WITH.get(program)
  if (args.some((word) => ONLY_TELLS.has(word) && !works?.has(word))) return null
  const [only = ''] = args
  if (args.length === 1 && TELLS_ALONE.has(only) && !works?.has(only)) return null
  const words = after(args, program)
  const [first = ''] = words
  const serves = SERVES.get(program)
  const isWatched = args.some((word) => word.startsWith('-') && (STAYS_WITH.has(word) || serves?.has(word)))
  if (program === 'gradle' || program === 'gradlew') return ofGradle(words, isWatched)
  if (program === 'mvn' || program === 'mvnw' || program === 'mvnd')
    return words.some((word) => OF_MAVEN.has(word)) ? 'heavy' : null
  if (program === 'xcodebuild') return args.some((word) => TELLS_IN_XCODE.has(word)) ? null : 'heavy'
  if (program === 'cmake') return args[0] === '--build' ? 'heavy' : null
  if (program === 'ng' && first === 'test')
    return args.includes('--watch=false') || args.includes('--no-watch') ? 'heavy' : 'stays'
  if (program === 'deno' && first === 'task') return isNamed(words[1] ?? '') ? 'named' : null
  if (BUILDS_AND_STAYS.get(program)?.has(first)) return 'builds'
  if (serves?.has(first)) return 'stays'
  if (WHOLE.has(program)) return isWatched ? 'stays' : 'heavy'
  if (BY_FILE.has(program)) return namesFiles(words) ? null : 'heavy'
  // With a toolchain in front, like `cargo +nightly test`.
  const verb = words.find((word) => !word.startsWith('+')) ?? ''
  if (WITH_WORD.get(program)?.has(verb)) return isWatched ? 'stays' : 'heavy'
  const byTarget = BY_TARGET.has(program)
  // Also one that no list has, like the `esbuild … --watch` of a script that is called build:js.
  if (!byTarget && !RUNS_NAMES.has(program)) return isWatched ? 'stays' : null
  const names = namesIn(program, args)
  if (names.length === 0 && BUILDS_ALONE.has(program)) return 'heavy'
  if (!names.some((name) => isNamed(name) || (byTarget && TARGETS.has(name)))) return null
  return isWatched ? 'stays' : 'named'
}

/**
 * The scripts, tasks or targets that a program is to run: neither a value that it gets, like in `make MODE=ci test`, nor
 * the packages in which, like in `turbo run dev --filter=web-build` and `nx serve web-e2e`.
 */
function namesIn(program: string, args: readonly string[]): string[] {
  const end = args.indexOf('--') // what stands behind it is for what they run
  const own = end < 0 ? args : args.slice(0, end)
  const words = after(own, program).filter((word) => !word.includes('='))
  const isRun = words[0] === 'run' || words[0] === 'run-script'
  const names = isRun ? words.slice(1) : words
  switch (program) {
    case 'nx': // `nx build web`, `nx run web:build:production` and `nx run-many -t lint test -p web`
      if (words[0] === 'run-many' || words[0] === 'affected') return valuesOf(own, TARGETS_OF_NX)
      return names.slice(0, 1).map((name) => (isRun ? targetIn(name, ':') : name))
    case 'moon':
      return isRun ? names.map((name) => targetIn(name, ':')) : names.slice(0, 1)
    case 'turbo':
      return names.map((name) => targetIn(name, '#'))
    case 'lerna':
    case 'rush':
    case 'composer':
      return names.slice(0, 1).flatMap((name) => name.split(','))
    default:
      return words
  }
}

/** A script of a package.json by its name, or the program of the project that a package manager starts. */
function ofPackage(program: string, args: readonly string[], seen: Seen): Started[] {
  const own = placesOfWords(args, program)
  const isRun = ['run', 'run-script'].includes(args[own[0] ?? 0] ?? '')
  const at = own[isRun ? 1 : 0]
  const said = args[at ?? args.length]
  const name = !isRun && (said === 't' || said === 'tst') ? 'test' : said // as npm and pnpm also call it
  if (at === undefined || name === undefined || (!isRun && OF_MANAGER.has(name))) return []
  const elsewhere = program === 'yarn' && !isRun ? inWorkspaces(name, args.slice(at + 1)) : null
  if (elsewhere) return [{ words: [program, ...elsewhere] }]
  if (STARTS_PROGRAM.has(name) && !isRun) return ofNpx(program, args.slice(at + 1))
  if (args.some((word) => ONLY_TELLS.has(word))) return []
  seen.follows = true
  if (args.includes('--watch') || staysByName(name)) seen.stays = true
  else if (isNamed(name)) seen.named.push([program, name])
  // All but npm also start a program of the project by its name, like `yarn jest`.
  return program === 'npm' ? [] : [{ words: args.slice(at) }]
}

/**
 * What Yarn is to run in other packages, as it would be written there: of `yarn workspace web build`, and of
 * `yarn workspaces foreach -A run test`. `null` where it runs nothing in others.
 */
function inWorkspaces(name: string, rest: readonly string[]): readonly string[] | null {
  if (name === 'workspace') return rest.slice(1) // behind the name of the package
  if (name !== 'workspaces') return null
  const at = rest.findIndex((word) => word === 'run' || word === 'exec')
  return at >= 0 ? rest.slice(at) : rest[0] === 'foreach' ? rest.slice(1) : []
}

/** What `dart run` and `flutter pub run` start, `null` where they do something else, like `flutter run`. */
function ranByDart(program: string, args: readonly string[]): readonly string[] | null {
  const at = args.indexOf('run')
  if (at < (program === 'flutter' ? 1 : 0)) return null
  if (!args.slice(0, at).every((word) => BEFORE_RUN_OF_DART.has(word))) return null
  const from = args.findIndex((word, place) => place > at && !word.startsWith('-'))
  return from < 0 ? [] : args.slice(from)
}

/** What npx and the like run: what stands behind their own options is the program's, like -c in `npx jest -c x.js`. */
function ofNpx(program: string, args: readonly string[]): Started[] {
  for (let at = 0; at < args.length; at++) {
    const word = args[at] ?? ''
    if (word === '-c' || word === '--call') return [{ line: args[at + 1] ?? '' }]
    if (takesValue(program, word)) at++
    else if (!word.startsWith('-')) return [{ words: [withoutVersion(word), ...args.slice(at + 1)] }]
  }
  return []
}

/** `node --test`, or a program that node runs by its file, like node_modules/typescript/bin/tsc. */
function ofNode(args: readonly string[], seen: Seen): Started[] {
  if (args.includes('--watch') || args[0] === 'watch') seen.stays = true
  else if (args.includes('--test')) seen.heavy.push('node --test')
  const at = args.findIndex((word) => !word.startsWith('-'))
  const file = args[at]?.replaceAll('\\', '/') ?? ''
  return file.includes('node_modules/') ? [{ words: [withoutEnding(file), ...args.slice(at + 1)] }] : []
}

/** A module, like `python -m pytest`, or a file like manage.py. */
function ofPython(args: readonly string[], seen: Seen): Started[] {
  const at = args.indexOf('-m')
  const from = at < 0 ? args.findIndex((word) => !word.startsWith('-')) : at + 1
  const name = args[from] ?? ''
  if (at >= 0 && name === 'build') seen.heavy.push('python -m build')
  return at >= 0 || basename(name) === 'manage.py' ? [{ words: [withoutEnding(name), ...args.slice(from + 1)] }] : []
}

/** Building an image, or a command in a container of this computer. */
function* ofContainer(args: readonly string[], seen: Seen): Generator<Started> {
  const at = args.findIndex((word) => IN_CONTAINERS.has(word) || ELSE_IN_CONTAINERS.has(word))
  const command = args[at] ?? ''
  const rest = args.slice(at + 1, at + 1 + MOST_WORDS)
  if (!IN_CONTAINERS.has(command) || args.includes('--help')) return
  if (command === 'build' || command === 'bake' || (command === 'up' && rest.includes('--build')))
    seen.heavy.push('docker build')
  if (command === 'up' && !rest.some((word) => ENDS_IN_CONTAINERS.has(word.split('=')[0] ?? ''))) seen.stays = true
  if ((command !== 'exec' && command !== 'run') || seen.isInside) return
  // Behind its options and the name of the container or the image stands the command. Which word is which only Docker
  // knows, so the first that is known counts. Not one container in another: a line of nothing but these would be looked
  // at in more ways than anybody can count.
  const before = seen.heavy.length + seen.named.length
  seen.isInside = true
  for (const from of rest.keys()) {
    if (seen.stays || seen.heavy.length + seen.named.length > before) break
    if (!rest[from]?.startsWith('-')) yield { words: rest.slice(from) }
  }
  seen.isInside = false
}

function ofGradle(words: readonly string[], isWatched: boolean): Kind {
  const tasks = words.map((word) => word.split(':').at(-1) ?? '')
  if (isWatched || tasks.some((task) => RUNS_IN_GRADLE.has(task))) return 'stays'
  return tasks.some((task) => task !== '' && !LIGHT_IN_GRADLE.has(task)) ? 'heavy' : null
}

const takesValue = (program: string, option: string): boolean =>
  TAKES_VALUE.has(option) && !TAKES_NONE.get(program)?.has(option)

/**
 * Where in a command of a program its words stand that are neither options nor the value of one that is known to take
 * one. Nor is a number such a word, whichever option it is for, like in `make -j 8` and `eslint --max-warnings 0 a.ts`.
 */
function placesOfWords(args: readonly string[], program: string): number[] {
  const places: number[] = []
  for (let at = 0; at < args.length; at++) {
    const word = args[at] ?? ''
    if (takesValue(program, word)) at++
    else if (word !== '' && !word.startsWith('-') && !isOf(word, DIGITS)) places.push(at)
  }
  return places
}
const after = (args: readonly string[], program: string): string[] =>
  placesOfWords(args, program).map((at) => args[at] ?? '')

/** What these options get: in the same word, like `--target=lint,test`, or in those up to the next option. */
function valuesOf(args: readonly string[], options: ReadonlySet<string>): string[] {
  const values: string[] = []
  let isOne = false
  for (const word of args) {
    const [option = '', value] = word.split('=')
    if (word.startsWith('-')) isOne = options.has(option)
    if (isOne) values.push(...((word.startsWith('-') ? value : word)?.split(',') ?? []))
  }
  return values
}
/** What of a project is meant, like build of web:build:production or web#build. */
const targetIn = (name: string, sign: string): string => name.split(sign)[1] ?? name

/** Whether the name of a script or a target says that it is such work, like test:unit, web#build or type-check. */
const isNamed = (name: string): boolean => {
  const parts = partsOf(name)
  return parts.some((part) => NAMES.has(part)) && !parts.some((part) => WATCHED.has(part))
}
const isUnsure = (name: string): boolean => partsOf(name).some((part) => UNSURE.has(part))
/** Like dev, start or test:watch. */
const staysByName = (name: string): boolean =>
  partsOf(name).some((part) => WATCHED.has(part)) || (isUnsure(name) && !isNamed(name))
const partsOf = (name: string): string[] =>
  [':', '-', '_', '.', '/', '#'].reduce((parts, sign) => parts.flatMap((part) => part.split(sign)), [name])

/** Whether it may be shown to people as the name of something: it is the agent's word, which may be anything. */
const isShown = (name: string): boolean =>
  name !== '' && name.length <= LONGEST_NAME && [...name].every((sign) => IN_NAMES.has(sign))

/** Whether all that a linter gets are a few files by their names. */
function namesFiles(words: readonly string[]): boolean {
  const named = words.filter((word) => !['check', 'lint', 'format', 'ci', 'fix'].includes(word))
  return named.length > 0 && named.length <= MOST_FILES && named.every(isFile)
}
const isFile = (word: string): boolean =>
  extname(word) !== '' && !['*', '?', '{', '$', '`'].some((sign) => word.includes(sign))

/** A package without the version that npx gets, like typescript@5. */
const withoutVersion = (name: string): string => {
  const at = name.lastIndexOf('@')
  return at > 0 ? name.slice(0, at) : name
}
const withoutEnding = (file: string): string => {
  const name = basename(file.replaceAll('\\', '/'))
  return name.slice(0, name.length - extname(name).length) || name
}
