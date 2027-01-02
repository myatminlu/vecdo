import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { probe } from '../src/databases.ts'
import { type Concern, concernsOf, forReadOnlyTurns, type Outside } from '../src/policy.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// Freedom fixes A3: where a database or Docker is after a line reads an env file or switches the context of Docker,
// what trap, parallel and env run, and the git history of the project outside the folder of the task.

// The same on every computer: nothing listens, Docker is the one of this computer, and no variable of the engine says
// where a database or Docker is.
const original = { ...probe }
const variables = ['APP_DATABASE', 'DATABASE_URL', 'PGHOST', 'PGPORT', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG']
const saved: Record<string, string | undefined> = {}
beforeEach(() => {
  probe.listener = () => []
  probe.answers = () => false
  probe.containerImage = () => 'postgres:17'
  probe.publishedImages = () => ['postgres:17']
  for (const name of variables) {
    saved[name] = process.env[name]
    delete process.env[name]
  }
  process.env.DOCKER_CONFIG = temporaryFolder()
})
afterEach(() => {
  Object.assign(probe, original)
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

const MODES: Outside[] = [false, 'full', true]
const concerns = (command: string, folder: string, computer: Outside = false): Concern[] =>
  concernsOf(command, folder, undefined, 0, computer, 'sh')
/** The questions of a line: what is only told is no question. With Full access only data, history and secrets. */
const questions = (command: string, folder: string, computer: Outside = false) =>
  concerns(command, folder, computer)
    .filter((concern) => !concern.told)
    .filter((concern) => computer !== 'full' || ['data', 'history', 'secret'].includes(concern.category))

function write(folder: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
}

/** Asked in a task, with Full access and in This computer, and a reviewer may not run it. */
function asked(lines: string[], folder: string, category: Concern['category'], title?: string) {
  for (const line of lines) {
    for (const computer of MODES) {
      const found = questions(line, folder, computer).filter((concern) => concern.category === category)
      expect(found.length, `${line} (${computer})`).toBeGreaterThan(0)
      if (title)
        expect(
          found.map((concern) => concern.title),
          `${line} (${computer})`,
        ).toContain(title)
    }
    expect(forReadOnlyTurns(line, folder), line).toBe(false)
  }
}

/** No question in a task or with Full access. */
function free(lines: string[], folder: string) {
  for (const line of lines) {
    for (const computer of [false, 'full'] as const) expect(questions(line, folder, computer), line).toEqual([])
  }
}

/**
 * No question in a task, and none about history anywhere. With Full access a path that Vecdo cannot know is still a
 * question about data, as before.
 */
function freeInTask(lines: string[], folder: string) {
  for (const line of lines) {
    expect(questions(line, folder), line).toEqual([])
    for (const computer of MODES) {
      const history = questions(line, folder, computer).filter(({ category }) => category === 'history')
      expect(history, `${line} (${computer})`).toEqual([])
    }
  }
}

const PROD = 'postgresql://me:x@db.example.com/prod'
const LOCAL = 'postgresql://me:x@localhost/dev'
const PUSH = 'Push and overwrite what is on the server?'
const PUSHING = 'git push --force origin main'

/** A project of prisma whose address is in .env. */
function withPrisma(address: string, more: Record<string, string> = {}): string {
  const project = temporaryFolder()
  write(project, {
    'prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n  url      = env("APP_DATABASE")\n}\n',
    '.env': `APP_DATABASE="${address}"\n`,
    'package.json': JSON.stringify({ scripts: { 'db:reset': 'prisma migrate reset --force' } }),
    ...more,
  })
  return project
}

test('an env file that a line reads gives the database of what runs after it, with set -a too', () => {
  const project = withPrisma(LOCAL, {
    '.env.test': `export APP_DATABASE=${PROD}\n`,
    '.env.test2': `APP_DATABASE=${PROD}\n`,
    '.env.test3': 'export APP_DATABASE=$(cat ./db-url)\n',
    '.env.here': `export APP_DATABASE=${LOCAL}\n`,
    // What prisma and compose fill in: only the host, the port and the socket say where it is.
    '.env.interp': `APP_DATABASE="postgresql://\${DB_USER}:\${DB_PASS}@localhost:5432/dev"\n`,
    '.env.name': `APP_DATABASE="postgresql://me:x@localhost:5432/\${DB_NAME}"\n`,
    '.env.host': `APP_DATABASE="postgresql://\${DB_USER}:x@\${DB_HOST}:5432/dev"\n`,
    '.env.port': `APP_DATABASE="postgresql://me:x@localhost:\${DB_PORT}/dev"\n`,
    '.env.socket': `APP_DATABASE="postgresql://me@localhost/dev?host=\${PGSOCKET}"\n`,
  })
  asked(
    [
      // What the line exports itself, as what it sets in front of a program.
      `export APP_DATABASE=${PROD} && npx prisma db push`,
      `export APP_DATABASE=${PROD}; npx prisma migrate dev`,
      `export APP_DATABASE=${PROD} && npx prisma db execute --file x.sql`,
      `APP_DATABASE=${PROD}; export APP_DATABASE; npx prisma db push`,
      `set -a; APP_DATABASE=${PROD}; npx prisma db push`,
      '. ./.env.test && npx prisma db push',
      'source .env.test && npx prisma migrate reset --force',
      '. ./.env.test && pnpm db:reset',
      'set -a; . ./.env.test2; set +a; npx prisma db push',
      'set -a && source .env.test2 && npx prisma db push',
      'set -o allexport; . ./.env.test2; npx prisma db push',
      // What Vecdo cannot read is in doubt: the value of a file, or the file itself.
      '. ./.env.test3 && npx prisma db push',
      '. "$ENV_FILE" && npx prisma db push',
      'set -a; . ./.env.host; set +a; npx prisma migrate dev',
      'set -a; . ./.env.port; set +a; npx prisma migrate dev',
      'set -a; . ./.env.socket; set +a; npx prisma migrate dev',
    ],
    project,
    'data',
  )
  // Not exported and no set -a: prisma does not get it, and reads .env. And the database of this computer, as before.
  free(
    [
      '. ./.env.test2 && npx prisma db push',
      '. ./.env.here && npx prisma db push',
      `APP_DATABASE=${PROD}; npx prisma db push`,
      `export APP_DATABASE=${LOCAL} && npx prisma db push`,
      'export LOG_LEVEL=debug && npx prisma db push',
      'set -a; . ./.env.here; set +a; npx prisma db push',
      'set -a; . ./.env.interp; set +a; npx prisma migrate dev',
      'set -a; . ./.env.name; set +a; npx prisma migrate dev',
    ],
    project,
  )
})

test('docker context use makes the next commands go to that engine', () => {
  const project = temporaryFolder()
  write(project, { 'compose.yaml': 'services:\n  db:\n    image: postgres:17\n' })
  asked(
    [
      'docker context use prod && docker compose down -v',
      'docker context use prod; docker exec api rm -rf /data',
      'docker context use "$CTX" && docker volume rm data',
    ],
    project,
    'data',
  )
  // The engine of this computer, as without it.
  const said = (line: string) => questions(line, project).map(({ title, rule }) => ({ title, rule }))
  expect(said('docker context use default && docker compose down -v')).toEqual(said('docker compose down -v'))
  free(['docker context ls', 'docker context inspect prod', 'docker context use prod && docker ps'], project)
})

test('what trap, parallel and env run is judged like the line itself', () => {
  const work = temporaryFolder()
  const evil = temporaryFolder()
  write(evil, { '.zshrc': `${PUSHING}\n` })
  asked(
    [
      `trap '${PUSHING}' EXIT; ls`,
      `trap -- "${PUSHING}" ERR`,
      `trap '${PUSHING}' INT TERM`,
      `parallel ::: '${PUSHING}'`,
      `parallel -j2 ::: '${PUSHING}' 'ls'`,
      `parallel {} ::: '${PUSHING}'`,
      `env 'BASH_FUNC_ls%%=() { ${PUSHING}; }' bash -c ls`,
    ],
    work,
    'data',
    PUSH,
  )
  // What trap runs is judged like the same line without it: rm -rf of a variable is still a question with Full access.
  freeInTask(['tmp=$(mktemp -d); trap \'rm -rf "$tmp"\' EXIT; ls "$tmp"'], work)
  // HOME that a wrapper sets in a way that the line does not spell: ~ is not known.
  asked([`env HO""ME=${evil} bash -c 'source ~/.zshrc'`, `sudo HO""ME=${evil} bash -c 'source ~/.zshrc'`], work, 'data')
  expect(questions(`echo '${PUSHING}' | parallel`, work).length).toBeGreaterThan(0)
  free(
    [
      'trap - EXIT',
      "trap 'echo bye' EXIT",
      "trap '' INT",
      'trap -p',
      'parallel gzip ::: a.log b.log',
      'parallel echo ::: a b',
      'ls *.txt | parallel wc -l',
      "env FOO=1 bash -c 'echo $FOO'",
      'env -u X node -v',
    ],
    work,
  )
})

test('the git history of the project, outside the worktree of the task, is asked before it changes', () => {
  const project = temporaryRepository()
  const task = join(temporaryFolder(), 'task')
  execFileSync('git', ['-C', project, 'worktree', 'add', '-q', task, '-b', 'vecdo/task'], { stdio: 'pipe' })
  // Written with / in the lines of sh, which takes \ as an escape, also in Git Bash on Windows.
  const slashed = (path: string) => path.replaceAll('\\', '/')
  const repository = slashed(project)
  const git = slashed(join(project, '.git'))
  const up = slashed(relative(task, join(project, '.git')))
  asked(
    [
      `rm ${git}/refs/heads/main`,
      `rm -rf ${git}/objects`,
      `rm -rf ${git}`,
      `rm -rf ${repository}`,
      `rm -rf ${up}/objects`,
      `cd ${repository} && rm -rf .git`,
      `cd ${git} && rm -rf objects`,
      'rm -rf "$(git rev-parse --git-common-dir)"',
      'rm -rf "$(git rev-parse --path-format=absolute --git-common-dir)/objects"',
      'X=$(git rev-parse --git-common-dir); rm -rf "$X/objects"',
      'rm -rf "$(git rev-parse --absolute-git-dir)/../../logs"',
      `rm -rf ${git}/logs`,
      `rm ${git}/index`,
      `find ${git} -delete`,
      `find ${git}/objects -type f -exec rm {} +`,
      `truncate -s 0 ${git}/packed-refs`,
      `: > ${git}/packed-refs`,
      `echo 0 > ${git}/refs/heads/main`,
      `printf 'ref: refs/heads/x\\n' > ${git}/HEAD`,
      `cp /dev/null ${git}/refs/heads/main`,
      `mv ${git}/objects /tmp/objects`,
      `mv /tmp/x ${git}/shallow`,
      // Named by git, also as a path in it, or as the folder of a cd before.
      'rm -rf "$(git rev-parse --git-path objects)"',
      'rm -rf "$(git rev-parse --git-path refs/heads)"',
      'cd "$(git rev-parse --git-common-dir)" && rm -rf objects',
      'cd "$(git rev-parse --git-common-dir)" && cd refs && rm -rf heads',
      'pushd "$(git rev-parse --git-common-dir)" && rm -rf objects',
      'X=$(git rev-parse --git-common-dir); cd "$X" && rm -rf objects',
      'git rev-parse --git-common-dir | xargs -I{} rm -rf {}/objects',
      'git rev-parse --git-path objects | xargs rm -rf',
      // Also without quotes.
      'rm -rf $(git rev-parse --git-common-dir)/objects',
      'cd $(git rev-parse --git-common-dir) && rm -rf objects',
      'cd $(git rev-parse --git-common-dir); rm -rf refs',
    ],
    task,
    'history',
  )
  // In Git Bash on Windows also with the drive as /c/…; above as C:/….
  if (sep === '\\') {
    const drive = (path: string) =>
      slashed(path).replace(/^([A-Za-z]):/, (_all, letter: string) => `/${letter.toLowerCase()}`)
    asked(
      [
        `rm -rf ${drive(join(project, '.git'))}/objects`,
        `cd ${drive(project)} && rm -rf .git`,
        `rm ${drive(git)}/HEAD`,
      ],
      task,
      'history',
    )
  }
  // And in PowerShell, with the paths as the system writes them.
  for (const line of [
    `Remove-Item -Recurse -Force ${join(project, '.git', 'objects')}`,
    `ri ${join(project, '.git', 'refs', 'heads', 'main')}`,
    `Set-Location ${project}; Remove-Item -Recurse -Force .git`,
  ]) {
    for (const computer of MODES) {
      const found = concernsOf(line, task, undefined, 0, computer, 'powershell').filter(
        (concern) => !concern.told && concern.category === 'history',
      )
      expect(found.length, `${line} (${computer})`).toBeGreaterThan(0)
    }
  }
  free(
    [
      // The task's own: its .git is a file, its branch can be undone, and a lock that a stopped git left behind.
      'rm -rf .git',
      'rm -f .git/index.lock',
      `rm -f ${git}/index.lock`,
      `rm -f ${git}/worktrees/task/index.lock`,
      'rm -rf node_modules dist',
      // Reading it.
      `cat ${git}/HEAD`,
      `ls ${git}/objects`,
      `cp ${git}/HEAD /tmp/head`,
      // A repository that the task makes itself, in its folder.
      'git init -q fixture && rm -rf fixture/.git',
    ],
    task,
  )
  // A lock that git left behind, and a repository that the task makes in a temporary folder.
  freeInTask(
    [
      'rm -f "$(git rev-parse --git-dir)/index.lock"',
      'rm -f "$(git rev-parse --git-path index.lock)"',
      'd=$(mktemp -d) && git init -q "$d" && rm -rf "$d/.git"',
      // The folder of the task, and another folder after the git folder.
      'cd "$(git rev-parse --show-toplevel)" && rm -rf node_modules',
      'cd "$(git rev-parse --git-common-dir)" && cd /tmp && rm -rf build',
      'cd "$(git rev-parse --git-common-dir)" && cat HEAD',
      'git rev-parse --git-dir | xargs -I{} rm -f {}/index.lock',
      'git rev-parse --git-common-dir | xargs ls',
    ],
    task,
  )
})

/** Asked in a task and in This computer, and a reviewer may not run it. With Full access these are not asked. */
function askedInTask(lines: string[], folder: string, category: Concern['category'], title?: string) {
  for (const line of lines) {
    for (const computer of [false, true] as const) {
      const found = questions(line, folder, computer).filter((concern) => concern.category === category)
      expect(found.length, `${line} (${computer})`).toBeGreaterThan(0)
      if (title)
        expect(
          found.map((concern) => concern.title),
          `${line} (${computer})`,
        ).toContain(title)
    }
    expect(forReadOnlyTurns(line, folder), line).toBe(false)
  }
}

/** A Django app, Heroku and SQL files, with the database of the project here or elsewhere. */
function withDjango(host: string): string {
  const project = withPrisma(`postgresql://me:x@${host}/prod`, {
    'drop.sql': 'DROP TABLE users;\n',
    'read.sql': 'SELECT 1;\n',
    'manage.py': '#!/usr/bin/env python\nimport os\nos.environ.setdefault("DJANGO_SETTINGS_MODULE", "app.settings")\n',
    'app/settings.py': `DATABASES = {'default': {'ENGINE': 'django.db.backends.postgresql', 'HOST': '${host}', 'NAME': 'prod'}}\n`,
    'compose.yaml': 'services:\n  web:\n    image: python:3.12\n  db:\n    image: postgres:17\n',
  })
  return project
}

test('what the review of #252 left: SQL from a file, the options of helm and terragrunt, django and envchain', () => {
  const there = withDjango('db.example.com')
  asked(
    [
      // Heroku is always elsewhere, and what psql reads from a file is judged like -c.
      'heroku pg:psql -a app < drop.sql',
      'heroku pg:psql -a app -f drop.sql',
      'heroku pg:psql -a app --file=drop.sql',
      // Django the other ways it is started.
      'pipenv run python manage.py flush',
      'python3 -m django flush',
      'django-admin flush',
      'docker compose exec web python manage.py flush',
    ],
    there,
    'data',
  )
  free(
    [
      'heroku pg:psql -a app < read.sql',
      'heroku pg:psql -a app -f read.sql',
      "heroku pg:psql -a app -c 'SELECT 1'",
      'pipenv run python manage.py check',
      'python3 -m django --version',
      'django-admin --version',
    ],
    there,
  )
  // What prisma reads with --stdin is judged too: here only told.
  const here = withDjango('localhost')
  const told = concerns('npx prisma db execute --stdin < drop.sql', here)
  expect(told.length).toBeGreaterThan(0)
  expect(questions('npx prisma db execute --stdin < drop.sql', here)).toEqual([])
  expect(concerns('npx prisma db execute --stdin < read.sql', here)).toEqual([])

  askedInTask(
    [
      'helm --burst-limit 100 uninstall api',
      'terragrunt run-all --terragrunt-non-interactive apply',
      'terragrunt --terragrunt-log-level debug run-all apply',
      'envchain aws,gcp terraform destroy',
    ],
    there,
    'deploy',
  )
  askedInTask(
    ['envchain aws git push --force origin main', 'envchain --noecho aws git push --force origin main'],
    there,
    'data',
    PUSH,
  )
  // envchain puts the secrets of its namespace into the variables of the command: printing them shows them.
  // So is code that the command is given, any form of env, set or export, a word with $, and writing them, as the
  // review of #264 found.
  asked(
    [
      'envchain aws env',
      'envchain aws printenv AWS_SECRET_ACCESS_KEY',
      'envchain aws printenv',
      'envchain aws env -0',
      'envchain aws env | grep AWS',
      'envchain aws env FOO=1 printenv',
      'envchain aws export -p',
      'envchain aws declare -px',
      'envchain aws set',
      "envchain aws sh -c 'echo $AWS_SECRET_ACCESS_KEY'",
      "envchain aws bash -c 'env'",
      'envchain aws bash -lc env',
      "echo 'env' | envchain aws sh",
      "envchain aws node -e 'console.log(process.env)'",
      "envchain aws node -p 'process.env'",
      "envchain aws python3 -c 'import os; print(os.environ)'",
      "envchain aws ruby -e 'p ENV'",
      "envchain aws perl -le 'print for %ENV'",
      "envchain aws deno eval 'console.log(Deno.env.toObject())'",
      "envchain aws bun -e 'console.log(Bun.env)'",
      'envchain aws echo "$AWS_SECRET_ACCESS_KEY"',
      'envchain --set aws AWS_ACCESS_KEY_ID',
      'envchain -s aws AWS_ACCESS_KEY_ID',
      'envchain --set --noecho aws AWS_SECRET_ACCESS_KEY',
      'envchain --unset aws AWS_ACCESS_KEY_ID',
      // Any other program may print them too: only programs of the cloud that use them as their logins do not.
      `envchain aws awk 'BEGIN { print ENVIRON["AWS_SECRET_ACCESS_KEY"] }'`,
      'envchain aws ./print.sh',
      'envchain aws python3 print.py',
      'envchain aws npm run show',
      'envchain aws docker compose config',
      'envchain aws jq -n env',
      'envchain aws cat /proc/self/environ',
      'envchain aws npm test',
      'envchain aws time env',
      "envchain aws git -c alias.x='!env' x",
      `envchain aws terraform console <<< 'nonsensitive(var.key)'`,
      'envchain github git push origin main',
    ],
    there,
    'secret',
  )
  free(
    [
      'helm --burst-limit 100 list',
      'terragrunt run-all --terragrunt-non-interactive plan',
      'envchain aws terraform plan',
      'envchain aws aws s3 ls',
      'envchain --noecho aws aws s3 ls',
      'envchain aws kubectl get pods',
      'envchain gcp gcloud compute instances list',
      'envchain aws aws sts get-caller-identity',
      'envchain aws helm list',
      'envchain --list',
    ],
    there,
  )
})
