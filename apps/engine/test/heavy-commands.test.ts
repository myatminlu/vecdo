import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { type Heavy, heavyIn } from '../src/heavy-commands.ts'
import { MAX_LINE } from '../src/policy.ts'
import type { Dialect } from '../src/shell.ts'
import { temporaryFolder } from './helpers.ts'

// Which commands of agents wait for their turn with the checks. Nothing is run here: only the words are read, and the
// scripts to which they lead.

const posix = test.skipIf(process.platform === 'win32')

function folder(files: Record<string, string>): string {
  const path = temporaryFolder()
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(path, name)), { recursive: true })
    writeFileSync(join(path, name), text)
  }
  return path
}
/** A folder that is not there, so that only the words of a line count. */
const nowhere = join(tmpdir(), 'vecdo-nowhere')
const heavy = (line: string, cwd = nowhere, dialect: Dialect = 'sh'): Heavy | null =>
  heavyIn(line, { folders: [cwd], folder: cwd, dialect })
/** What is heavy in each line, `null` for nothing. What stays is told with a word behind it. */
const told = (line: string, cwd?: string, dialect?: Dialect): string | null => {
  const found = heavy(line, cwd, dialect)
  return found && found.name + (found.ends ? '' : ' and stays')
}
const ofEach = (lines: readonly string[], cwd?: string, dialect?: Dialect) =>
  Object.fromEntries(lines.map((line) => [line, told(line, cwd, dialect)]))

test('tests, type checks, linters and builds are heavy, in whatever way they are started', () => {
  const lines = {
    'vitest run': 'vitest',
    'npx vitest run src/a.test.ts': 'vitest',
    'pnpm exec vitest run --maxWorkers=2 a.test.ts b.test.ts': 'vitest',
    'pnpm --dir apps/web exec vitest run': 'vitest',
    'npm exec -- jest --ci': 'jest',
    'yarn jest --ci': 'jest',
    'bunx jest@29 -c jest.config.js': 'jest',
    'npx playwright test -c pw.config.mjs': 'playwright',
    'CI=1 npx playwright test --headed': 'playwright',
    'node node_modules/typescript/bin/tsc -p .': 'tsc',
    'node --test test/': 'node --test',
    'npx tsc --noEmit -p apps/web': 'tsc',
    'pnpm exec eslint .': 'eslint',
    'pnpm exec biome check .': 'biome',
    'npx prettier --check src': 'prettier',
    'npx next build': 'next',
    'npx nest build': 'nest',
    'npx vite build --mode production': 'vite',
    'bun test': 'bun test',
    'deno test -A': 'deno',
    'deno task build': 'deno build',
    'python3 -m pytest -q tests/test_a.py': 'pytest',
    'python manage.py test': 'manage',
    'poetry run pytest': 'pytest',
    'uv run pytest -x': 'pytest',
    'bundle exec rspec spec/a_spec.rb': 'rspec',
    'php artisan test': 'artisan',
    './vendor/bin/phpunit': 'phpunit',
    'go test ./...': 'go',
    'cargo +nightly clippy --all': 'cargo',
    'cargo build --release': 'cargo',
    'flutter build apk': 'flutter',
    'flutter test': 'flutter',
    './gradlew :app:assembleDebug': 'gradlew',
    'mvn -q -DskipTests package': 'mvn',
    'xcodebuild -scheme App -sdk iphonesimulator build': 'xcodebuild',
    'dotnet test': 'dotnet',
    make: 'make',
    'make -j8 test': 'make test',
    'cmake --build build': 'cmake',
    'npx turbo run build --filter=web': 'turbo build',
    'npx nx run-many -t lint test': 'nx lint',
    'docker build -t app .': 'docker build',
    'docker compose up -d --build': 'docker build',
    'docker compose -f test.yml up --build --exit-code-from=app': 'docker build',
    'docker compose exec -T api pnpm test': 'pnpm test',
    'docker run --rm -v "$PWD":/w -w /w node:22 sh -c \'npm ci && npm test\'': 'npm test',
  }
  expect(ofEach(Object.keys(lines))).toEqual(lines)
})

test('a debug build is a build, in other packages as well, and so is one that a tool of its language starts', () => {
  const lines = {
    ...{
      'flutter build apk --debug': 'flutter',
      'flutter build ios --debug --no-codesign': 'flutter',
      'npx tauri build --debug': 'tauri',
      'npx next build --debug': 'next',
      './gradlew assembleDebug --debug': 'gradlew',
      // Only this one then waits for somebody at the screen.
      'npx playwright test --debug': null,
      'cargo doc --open': 'cargo',
    },
    ...{
      'yarn workspace web build': 'yarn build',
      'yarn workspace @acme/web run test': 'yarn test',
      'yarn workspace web jest --ci': 'jest',
      'yarn workspaces run test': 'yarn test',
      'yarn workspaces foreach -A run test': 'yarn test',
      'yarn workspaces foreach -Apt -j 4 --exclude docs exec tsc': 'tsc',
      'yarn workspaces foreach --all lint': 'yarn lint',
      'yarn workspace web dev': null,
      'yarn workspace test add left-pad': null,
      'yarn workspaces focus build': null,
      'yarn workspaces foreach -A run dev': null,
      'npm t': 'npm test',
    },
    ...{
      'dart run build_runner build --delete-conflicting-outputs': 'build_runner',
      'flutter pub run build_runner build': 'build_runner',
      'fvm flutter packages pub run build_runner build': 'build_runner',
      'dart run test': 'dart',
      'dart run melos run test:unit': 'melos test:unit',
      'dart run build_runner watch': null,
      'dart run bin/server.dart': null,
      'flutter pub get': null,
      // This one is no program of a package: it builds the app and runs it.
      'flutter run -d macos --debug': 'flutter and stays',
    },
    ...{
      'npx c8 --reporter text vitest run': 'vitest',
      'npx nyc mocha': 'mocha',
      'npx stryker run': 'stryker',
      'php -d memory_limit=-1 vendor/bin/phpunit': 'phpunit',
      'xcrun --sdk iphoneos xcodebuild -scheme App': 'xcodebuild',
      'bundle exec rake': 'rake',
      'rake -T': null,
      'rake db:migrate': null,
      'npx parcel build index.html': 'parcel',
      'npx parcel index.html': null,
    },
  }
  expect(ofEach(Object.keys(lines))).toEqual(lines)
})

test('a line counts by all that it runs: behind others, in a shell, in a loop, with a time limit', () => {
  const lines = {
    'cd apps/web && pnpm exec vitest run 2>&1 | tail -40': 'vitest',
    'pnpm install && pnpm exec tsc --noEmit; echo done': 'tsc',
    'timeout 600 npx jest': 'jest',
    'time nice -n 10 pnpm exec vitest run': 'vitest',
    "bash -lc 'cd app && npx jest'": 'jest',
    "bash <<'EOF'\nset -e\nnpx vitest run\nEOF": 'vitest',
    'for app in a b; do (cd $app && npx tsc -p .); done': 'tsc',
    'if npx eslint .; then echo fine; fi': 'eslint',
    'git diff --name-only | xargs npx eslint': 'eslint',
    'sleep 30 & npx vitest run': 'vitest',
  }
  expect(ofEach(Object.keys(lines))).toEqual(lines)
})

test('what only looks, installs or takes a moment runs at once', () => {
  const lines = [
    ...['ls -la', 'git status', 'rg vitest', 'cat jest.config.js', 'echo "pnpm test"', 'git commit -m "vitest run"'],
    ...[
      'pnpm install',
      'npm ci',
      'yarn',
      'pnpm add -D vitest',
      'pnpm why jest',
      'npm view vitest version',
      'pip install x',
    ],
    ...[
      'npx vitest --version',
      'npx jest --listTests',
      'npx playwright test --list',
      'npx tsc --showConfig',
      'cargo -V',
    ],
    ...['npx prettier --write src/a.ts src/b.ts', 'npx eslint src/a.ts', 'pnpm exec biome check --write a.ts'],
    ...['make clean', 'make --dry-run test', './gradlew tasks', 'mvn --version', 'xcodebuild -list', 'docker ps'],
    ...['docker compose up -d db', 'docker compose exec -T db psql -c "select 1"', 'docker logs build', 'go version'],
    ...['python3 scripts/build.py', 'node scripts/test-data.mjs', 'gh run watch 12', 'sleep 300', 'pnpm', '', '   '],
  ]
  expect(Object.entries(ofEach(lines)).filter(([, name]) => name !== null)).toEqual([])
})

test('a program that runs scripts by their names goes by these, and not by the packages in which it runs them', () => {
  const lines = {
    ...{
      'npx turbo run dev --filter=web-build': null,
      'npx turbo dev --filter @acme/test --ui stream': null,
      'npx turbo run e2e-app#dev': null,
      'npx turbo run dev -- test': null,
      'npx nx serve web-e2e': null,
      'npx nx run web-e2e:serve:test': null,
      'npx nx run-many -t serve --projects=web-e2e,build': null,
      'npx nx show project lint': null,
      'npx lerna run dev --scope=@acme/build': null,
      'npx lerna run --scope web-build start': null,
      'rush start --to web-test': null,
      'moon run web-e2e:dev': null,
      'composer dump-autoload -- test': null,
    },
    ...{
      'npx turbo lint web#build --filter=web-dev': 'turbo lint',
      'npx turbo run build --dry=json': null,
      'npx nx build web-dev -c production': 'nx build',
      'npx nx run web-dev:build:production': 'nx build',
      'npx nx run-many --target=test --projects=web': 'nx test',
      'npx nx affected --targets=lint,test --parallel 3': 'nx lint',
      'npx nx affected -t build': 'nx build',
      'npx lerna run --scope web-dev test': 'lerna test',
      'npx lerna run build,lint': 'lerna build',
      'rush rebuild --to web': 'rush rebuild',
      'moon run web-dev:build :lint': 'moon build',
      'moon ci': 'moon ci',
      'composer run-script test': 'composer test',
    },
    // The -p of npm-run-all has no value, as that of others has.
    'npx npm-run-all -p lint tsc': 'npm-run-all lint',
    'npx run-s clean build': 'run-s build',
    // One of them stays until somebody ends it, so that its place would end with nothing.
    'npx run-p lint dev': 'run-p lint and stays',
    'npx turbo run test -- --watch': null,
    'npx turbo run build watch': 'turbo build and stays',
    'make clean dist': 'make dist',
  }
  expect(ofEach(Object.keys(lines))).toEqual(lines)
})

test('the same word is something else for another program', () => {
  const lines = {
    // It says how the tests of Mocha are written, and that it ends by itself. For others it is what keeps them open.
    'npx mocha --ui bdd': 'mocha',
    'npx mocha --ui tdd --recursive test': 'mocha',
    'npx mocha --no-exit': 'mocha',
    'npx vitest --ui': null,
    'npx cypress run --no-exit': null,
    // An option that a project made for its own tests.
    'pytest --ui': 'pytest',
    // A folder, or a part of the names of the tests.
    'pytest serve': 'pytest',
    'mypy dev': 'mypy',
    'npx jest watch': 'jest',
    'npx vitest dev': null,
    'npx webpack serve': null,
    'ginkgo watch ./...': null,
    // All of their work, and more said of it, where others say their version.
    'pytest -v': 'pytest',
    'python3 -m pytest -v': 'pytest',
    'python3 -m unittest -v': 'unittest',
    'tox -v': 'tox',
    'ninja -v': 'ninja',
    'ctest -V': 'ctest',
    'npx jest -v': null,
    'make -v': null,
    // Until the first that fails, without a change of a file, and only after all of it was built.
    'behave --stop': 'behave',
    'vendor/bin/php-cs-fixer fix --dry-run --diff': 'php-cs-fixer',
    'cargo test -- --list': 'cargo',
    'dotnet test --list-tests': 'dotnet',
    './gradlew --stop': null,
    'npx turbo run build --dry-run': null,
    'npx jest --listTests': null,
    // To watch, to write, how many at once, which workspace, its first folder, and to say in which folder it is.
    'npx tsdown -w': null,
    'npx pyright -w': null,
    'npx vite build -w': null,
    'npx prettier -w src/a.ts': null,
    'npx prettier -w src': 'prettier',
    'npx jest -w 4 a.test.ts': 'jest',
    'npm -w web test': 'npm test',
    'npx -w web jest': 'jest',
    'pnpm -w test': 'pnpm test',
    'pnpm -w exec tsc -p .': 'tsc',
    'pnpm -w exec eslint a.ts': null,
    'pnpm exec -w tsc -p .': 'tsc',
    'npm exec -w web -- tsc -p .': 'tsc',
    'make -w test': 'make test',
    // The file of the targets, and to do them once more.
    'make -f web.mk test': 'make test',
    'task -f test': 'task test',
    'npm -f run build': 'npm build',
  }
  expect(ofEach(Object.keys(lines))).toEqual(lines)
})

test('a number is the value of an option, and neither a target, a script nor a file', () => {
  const lines = {
    'make -j 8': 'make',
    'make -j $(nproc)': 'make',
    'make -j 4 test': 'make test',
    'make -j 4 clean': null,
    'pnpm -r --workspace-concurrency 1 test': 'pnpm test',
    'npx eslint --max-warnings 0 src/a.ts': null,
    'npx eslint --max-warnings 0 src': 'eslint',
    'black -l 100 a.py': null,
    'npx c8 --lines 80 mocha': 'mocha',
    './gradlew --max-workers 4 tasks': null,
    './gradlew --max-workers 4 test': 'gradlew',
  }
  expect(ofEach(Object.keys(lines))).toEqual(lines)
})

test('what never ends by itself never waits, because it would keep its place for good', () => {
  const lines = [
    ...['npx vite', 'npx vite preview', 'npx next dev', 'npx next start', 'pnpm dev', 'pnpm start', 'yarn start:web'],
    ...['npx vitest --watch', 'npx vitest watch', 'npx vitest --ui', 'npx jest --watch', 'yarn jest --watchAll'],
    ...[
      'npx tsc -w -p .',
      'npx tsc --watch',
      'pnpm test:watch',
      'pnpm --dir web exec tsc --watch',
      'npx playwright test --ui',
    ],
    ...['emulator -avd Pixel -no-window', 'npx expo start', 'python manage.py runserver', 'flask run', 'nodemon a.js'],
    ...['docker compose up', './gradlew bootRun', 'ng serve', 'npx storybook dev', 'node --watch server.js'],
    ...['npx serve dist', 'uvicorn app:app --reload', 'hugo server', 'npx nx serve web', 'npx playwright show-report'],
    ...['npx nest start', 'npx testcafe chrome tests -L', 'npx karma start --no-single-run', './gradlew build -t'],
  ]
  expect(Object.entries(ofEach(lines)).filter(([, name]) => name !== null)).toEqual([])
})

test('what builds first and then stays says so', () => {
  const lines = {
    'pnpm build && pnpm start': 'pnpm build and stays',
    'npx next build && npx next start -p 4000': 'next and stays',
    'npx nest build && npx nest start': 'nest and stays',
    'npx expo run:ios': 'expo and stays',
    'cargo run --release': 'cargo and stays',
    'docker compose up --build': 'docker build and stays',
    'npx vitest run && npx vite preview &': 'vitest and stays',
    // Nobody can tell what this one does.
    'pnpm build:serve': 'pnpm build:serve and stays',
    'pnpm build && npx tailwindcss -i a.css -o b.css --watch': 'pnpm build and stays',
  }
  expect(ofEach(Object.keys(lines))).toEqual(lines)
})

posix('a script that is called like a build, and watches, would keep its place for good', () => {
  const scripts = {
    'build:css': 'tailwindcss -i a.css -o b.css --watch',
    'build:js': 'esbuild a.ts --bundle --watch',
    'build:once': 'esbuild a.ts --bundle',
    'check:types': 'tsc -b --watch',
  }
  const cwd = folder({ 'package.json': JSON.stringify({ scripts }) })
  const lines = {
    'npm run build:css': 'npm build:css and stays',
    'npm run build:js': 'npm build:js and stays',
    'npm run build:once': 'npm build:once',
    'npm run check:types': 'npm check:types and stays',
  }
  expect(ofEach(Object.keys(lines), cwd)).toEqual(lines)
})

posix('the scripts of a package.json and of the shell are followed to what they run', () => {
  const cwd = folder({
    'package.json': JSON.stringify({
      scripts: {
        ...{
          unit: 'vitest run',
          look: 'node look.mjs',
          all: 'npm run unit && npm run look',
          ship: 'bash scripts/ship.sh',
        },
        ...{ go: 'next dev', verify: 'echo nothing', watch: 'vitest', lint: 'eslint .', spec: 'mocha --ui tdd' },
      },
    }),
    'scripts/ship.sh': '#!/bin/sh\nset -e\npnpm exec tsc -p .\n',
    'scripts/plain.sh': 'echo hello\n',
    'scripts/deep.sh': './scripts/ship.sh\n',
  })
  const lines = {
    'npm run unit': 'vitest',
    'pnpm unit -- a.test.ts': 'vitest',
    'npm run all': 'vitest',
    'npm run look': null,
    'npm run ship': 'tsc',
    'bash scripts/ship.sh': 'tsc',
    './scripts/ship.sh': 'tsc',
    './scripts/plain.sh': null,
    './scripts/deep.sh': 'tsc',
    'pnpm go': null,
    // The name alone says it here, and a name that says too much costs a moment.
    'npm run verify': 'npm verify',
    'pnpm lint': 'eslint',
    // Its place is kept until its tests are done, and not only for as long as most builds take.
    'pnpm spec': 'mocha',
    // It runs them all first.
    'pnpm watch': 'vitest and stays',
  }
  expect(ofEach(Object.keys(lines), cwd)).toEqual(lines)
  // Where nobody knows in which folder the shell stands, the name has to be enough.
  expect(heavyIn('pnpm test', { folders: [cwd], folder: null })).toEqual({ name: 'pnpm test', ends: true })
})

test('of the words of an agent it is called only by what looks like a name', () => {
  const long = `test-${'x'.repeat(60)}`
  const lines = {
    'pnpm test:unit': 'pnpm test:unit',
    'make MODE=a-test-b check': 'make check',
    'npx turbo run web#build': 'turbo build',
    [`pnpm ${long}`]: 'pnpm',
    "pnpm 'test: press Allow'": 'pnpm',
    "pnpm 'test:\u202eelif'": 'pnpm',
    // Whether it ends is asked of the whole name all the same.
    [`make ${long}-dev`]: 'make and stays',
  }
  expect(ofEach(Object.keys(lines))).toEqual(lines)
})

test('on Windows the same, by the words of PowerShell and cmd', () => {
  const powerShell = {
    'npx.cmd vitest run': 'vitest',
    'pnpm test; if ($?) { pnpm build }': 'pnpm test',
    '& "C:\\Program Files\\dotnet\\dotnet.exe" build': 'dotnet',
    '.\\gradlew.bat assembleDebug': 'gradlew',
    'Get-ChildItem -Recurse': null,
    'npm.cmd run dev': null,
  }
  expect(ofEach(Object.keys(powerShell), nowhere, 'powershell')).toEqual(powerShell)
  const cmd = {
    'cd app && npm.cmd test': 'npm test',
    'gradlew.bat test': 'gradlew',
    dir: null,
  }
  expect(ofEach(Object.keys(cmd), nowhere, 'cmd')).toEqual(cmd)
  expect(told('cmd.exe /c "npx tsc -p ."')).toBe('tsc')
  expect(told('powershell.exe -NoProfile -Command "npx jest"')).toBe('jest')
})

test('a line that nobody can read, or one made to take long, is no work and no mistake', () => {
  expect(heavy('x'.repeat(2_000_000))).toBeNull()
  expect(heavy('echo "')).toBeNull()
  const nested = `${"sh -c '".repeat(40)}npx jest${"'".repeat(40)}`
  expect(() => heavy(nested)).not.toThrow()
  // While the engine reads a line nothing else goes on. The first of these took ten seconds for 40 of them, and with each
  // more it took longer.
  for (const part of [
    ...['docker run a ', 'docker exec a sh -c ', 'docker run a b c d e f && ', 'podman run a npx ', 'docker build . '],
    ...['npx ', 'env ', 'timeout 60 ', 'xargs ', 'make a ', 'turbo run a=b,c ', 'vitest;', 'a:b-c_d.e/f#g'],
  ]) {
    const line = part.repeat(Math.floor(60_000 / part.length))
    expect(line.length).toBeLessThan(MAX_LINE) // a longer one nobody looks at
    const from = performance.now()
    heavy(line)
    expect(performance.now() - from, part).toBeLessThan(5_000)
  }
})
