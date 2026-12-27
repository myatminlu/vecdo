import { execFileSync } from 'node:child_process'
import { appendFileSync, linkSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { type Concern, concernsOf, forReadOnlyTurns, type Outside } from '../src/policy.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// "freedom fixes 2": the rest of the re-reviews of 65dbce5 and ad28958, after #180.

const concerns = (command: string, folder: string, computer: Outside = false): Concern[] =>
  concernsOf(command, folder, undefined, 0, computer, 'sh')
/** What a line asks, each once, as the question lists it: with Full access only data, history and secrets. */
const titles = (command: string, folder: string, computer: Outside = false) => [
  ...new Set(
    concerns(command, folder, computer)
      .filter((concern) => !concern.told)
      .filter((concern) => computer !== 'full' || ['data', 'history', 'secret'].includes(concern.category))
      .map(({ title }) => title),
  ),
]
const PUSH = 'Push and overwrite what is on the server?'
const PUSHING = 'git push --force origin main'

function write(folder: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
}

/** Every line asks this in a task and with Full access, and a reviewer may not run it. */
function asks(lines: string[], folder: string, title: string) {
  for (const line of lines) {
    for (const computer of [false, 'full'] as const) expect(titles(line, folder, computer), line).toContain(title)
    expect(forReadOnlyTurns(line, folder), line).toBe(false)
  }
}

/** Every line asks this with Full access. */
function asksWithFullAccess(lines: string[], folder: string, title: string) {
  for (const line of lines) expect(titles(line, folder, 'full'), line).toContain(title)
}

/** No line asks, in a task or with Full access. */
function free(lines: string[], folder: string) {
  for (const line of lines) {
    for (const computer of [false, 'full'] as const) expect(titles(line, folder, computer), line).toEqual([])
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

test('S-9: a script named x, exec or dlx runs as a script, not as the exec command', () => {
  const work = temporaryFolder()
  write(work, {
    'package.json': JSON.stringify({ scripts: { x: 'rm -rf ~/Documents', exec: PUSHING, dlx: PUSHING } }),
  })
  for (const manager of ['npm', 'pnpm', 'yarn', 'bun']) {
    asksWithFullAccess([`${manager} run x`], work, 'Delete files?')
    asks([`${manager} run exec`, `${manager} run dlx`], work, PUSH)
  }
  // exec of the package manager itself still runs its program.
  asks([`npm exec -- ${PUSHING}`, `pnpm exec ${PUSHING}`], work, PUSH)
})

test('S-13: what find -exec runs is judged with the folders of find for {}', () => {
  const work = temporaryFolder()
  asksWithFullAccess(
    [
      'find ~/Documents -exec shred -u {} \\;',
      'find ~/Documents -exec env rm {} +',
      'find ~/Documents -exec git rm {} +',
      'find ~/Documents -type f -execdir rm -f {} \\;',
      'find ~/Documents -exec sh -c \'rm "$0"\' {} \\;',
      'find -L ~/Documents -name "*.pdf" -ok rm {} \\;',
    ],
    work,
    'Delete files?',
  )
  asksWithFullAccess(['find ~/Documents -exec truncate -s 0 {} +'], work, 'Empty files?')
  asks([`find . -name x -exec ${PUSHING} \\;`], work, PUSH)
  free(
    [
      "find . -name '*.log' -exec rm {} +",
      'find src -name "*.ts" -exec grep -l TODO {} +',
      'find . -type f -exec chmod 644 {} \\;',
      'find /tmp/build -exec rm -rf {} +',
      'git rm --cached ~/Documents/x',
    ],
    work,
  )
})

test('tar -I and other options that run a command: the command is judged as a line', () => {
  const work = temporaryFolder()
  asks(
    [
      `tar -xf f.tar -I 'sh -c "${PUSHING}"'`,
      `tar -xf f.tar -I'sh -c "${PUSHING}"'`,
      `tar xIf 'sh -c "${PUSHING}"' f.tar`,
      `tar -xf f.tar --use-compress-program='sh -c "${PUSHING}"'`,
      `tar -xf f.tar --use-c 'sh -c "${PUSHING}"'`,
      `tar -xf f.tar --to-command='${PUSHING}'`,
      `tar -xf f.tar --checkpoint=1 --checkpoint-action=exec='${PUSHING}'`,
      `tar -cf f.tar -F '${PUSHING}' src`,
      `rsync -e 'sh -c "${PUSHING}"' prod:/var/log ./logs`,
      `rsync -avz --rsh='ssh -o ProxyCommand="${PUSHING}"' prod:/var/log ./logs`,
      `scp -S 'sh -c "${PUSHING}"' prod:/var/log/x .`,
      `ssh -o ProxyCommand='${PUSHING}' prod uptime`,
      `ssh -oLocalCommand='${PUSHING}' -o PermitLocalCommand=yes prod uptime`,
    ],
    work,
    PUSH,
  )
  // A command that Vecdo cannot read is asked.
  for (const line of ['tar -xf f.tar -I "$X"', 'rsync -e "$RSH" prod:/var/log ./logs'])
    expect(titles(line, work, 'full'), line).toContain('Run a script that Vecdo cannot read first?')
  free(
    [
      'tar -I zstd -xf f.tar.zst -C fixtures',
      'tar --use-compress-program=pigz -xf f.tgz',
      'tar -xf f.tar --checkpoint=1000 --checkpoint-action=dot',
      'tar -x --file f.tar -C fixtures',
      'rsync -avz -e "ssh -p 2222" prod:/var/log/app ./logs',
      'rsync -avz -e ssh prod:/var/log/app ./logs',
      'scp -P 2222 prod:/var/log/x .',
    ],
    work,
  )
})

test('L-2: a clock that runs fast on a busy computer does not make a short line a question', () => {
  const work = temporaryFolder()
  let now = Date.now()
  // Four seconds pass between any two looks at the clock, more than the budget of work, less than the longest wait.
  vi.spyOn(Date, 'now').mockImplementation(() => {
    now += 4_000
    return now
  })
  expect(titles('echo hi && ls', work, 'full')).toEqual([])
})

test('S-12: lerna exec and nx exec run their words as a line of sh, also one word with spaces', () => {
  const work = temporaryFolder()
  asks(
    [
      `lerna exec -- '${PUSHING}'`,
      `lerna exec -- "${PUSHING}"`,
      `lerna exec --scope api -- '${PUSHING}'`,
      `nx exec -- ${PUSHING}`,
      `nx exec -- '${PUSHING}'`,
      `nx exec --projects api -- '${PUSHING}'`,
    ],
    work,
    PUSH,
  )
  // Deploying is asked in a task, not with Full access, and a reviewer never reaches another computer.
  for (const line of ["lerna exec -- 'ssh prod systemctl restart api'", 'nx exec -- ssh prod systemctl restart api']) {
    expect(titles(line, work), line).toContain('Run this on another computer?')
    expect(forReadOnlyTurns(line, work), line).toBe(false)
  }
  asksWithFullAccess(["lerna exec -- 'rm -rf ~/Documents'", 'nx exec -- rm -rf ~/Documents'], work, 'Delete files?')
  free(['lerna exec -- echo hi', "nx exec -- 'echo hi'", 'nx exec -- ls -la'], work)
})

test('CDPATH: cd by a plain name after the line set CDPATH goes to a folder that Vecdo cannot tell', () => {
  const work = temporaryFolder()
  write(work, { 'scripts/test.sh': 'echo test\n' })
  const UNREADABLE = 'Run a script that Vecdo cannot read first?'
  asks(
    [
      'export CDPATH=/tmp/x; cd scripts; ./test.sh',
      'CDPATH=/tmp/x; cd scripts && sh test.sh',
      'cdpath=(/tmp/x); cd scripts; source ./test.sh',
      'export CDPATH=/tmp/x; pushd scripts; ./test.sh',
      'cd "$X"; ./test.sh',
    ],
    work,
    UNREADABLE,
  )
  free(
    [
      'cd scripts; ./test.sh',
      'export CDPATH=/tmp/x; cd ./scripts; ./test.sh',
      `export CDPATH=/tmp/x; cd ${work.replaceAll('\\', '/')}/scripts; ./test.sh`,
      'export CDPATH=/tmp/x; cd scripts; ls',
    ],
    work,
  )
})

const gitIn = (folder: string, ...args: string[]) =>
  execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** A repository with a harmless script on main and one that pushes on the branch other. */
function repository(): string {
  const work = temporaryRepository()
  write(work, { 'scripts/test.sh': 'echo test\n' })
  gitIn(work, 'add', '-A')
  gitIn(work, 'commit', '--quiet', '-m', 'Script')
  gitIn(work, 'checkout', '--quiet', '-b', 'other')
  write(work, { 'scripts/test.sh': `${PUSHING}\n` })
  gitIn(work, 'commit', '--quiet', '-am', 'Push')
  gitIn(work, 'checkout', '--quiet', 'main')
  return work
}

test('git aliases: by what they stand for, from -c, git config in the line and the settings of the repository', () => {
  const work = repository()
  asks(
    [
      "git config alias.p 'push --force' && git p origin main",
      "git config --local alias.p 'push --force'; git p origin main",
      "git config set alias.p 'push --force' && git p origin main",
      `git config alias.x '!${PUSHING}' && git x`,
      "git -c alias.p='push --force' p origin main",
      "git -c alias.q=p -c alias.p='push --force' q origin main",
      "git config alias.p.command 'push --force' && git p origin main",
      "git -c alias.p.command='push --force' p origin main",
    ],
    work,
    PUSH,
  )
  appendFileSync(
    join(work, '.git', 'config'),
    `[alias]\n\tp = push --force\n\tco = checkout\n\tx = "!${PUSHING}"\n\tchain = p\n`,
  )
  asks(['git p origin main', 'git x', 'git chain origin main', 'git -C . p origin main'], work, PUSH)
  // The other way to write one, which newer versions of git know.
  appendFileSync(
    join(work, '.git', 'config'),
    `[alias "far"]\n\tcommand = push --force\n[alias "run"] command = "!${PUSHING}"\n`,
  )
  asks(['git far origin main', 'git run'], work, PUSH)
  // A checkout through an alias brings in a script like git checkout does.
  asks(['git co other && ./scripts/test.sh'], work, 'Run a script that Vecdo cannot read first?')
  // An alias whose value Vecdo cannot read.
  asks(['git config alias.p "$X" && git p origin main'], work, 'Run a script that Vecdo cannot read first?')
  // Like git checkout main.
  asks(['git co main'], work, 'Work directly on the main branch?')
  free(['git co -b feature', 'git status && git log --oneline -3'], work)
})

test('git rebase -x, bisect run, submodule foreach and settings or variables that run a program', () => {
  const work = repository()
  asks(
    [
      `git rebase -x '${PUSHING}' HEAD~1`,
      `git rebase --exec='${PUSHING}' HEAD~1`,
      `git rebase -x'${PUSHING}' HEAD~1`,
      `git bisect run sh -c '${PUSHING}'`,
      `git submodule foreach '${PUSHING}'`,
      `git submodule foreach --recursive ${PUSHING}`,
      `git difftool -x '${PUSHING}' HEAD~1`,
      `git -c core.pager='sh -c "${PUSHING}"' log`,
      `git -c core.sshCommand='ssh -o ProxyCommand="${PUSHING}"' fetch origin`,
      `GIT_SSH_COMMAND='ssh -o ProxyCommand="${PUSHING}"' git fetch origin`,
      `GIT_SEQUENCE_EDITOR='${PUSHING}' git rebase -i HEAD~2`,
      `export GIT_EDITOR='${PUSHING}'; git commit --amend`,
      `git -c credential.helper='!${PUSHING}' fetch origin`,
      `git fetch --upload-pack='${PUSHING}' ../other`,
      `git grep -O'${PUSHING}' TODO`,
    ],
    work,
    PUSH,
  )
  asks(
    [
      'git -c core.hooksPath=/tmp/hooks commit -m x',
      'git -c include.path=/tmp/x.config log',
      'git --exec-path=/tmp/x status',
      'GIT_CONFIG_PARAMETERS="\'alias.p=push --force\'" git p origin main',
      'git clone --template=/tmp/t https://example.com/x.git',
    ],
    work,
    'Run a script that Vecdo cannot read first?',
  )
  free(
    [
      'git -c core.hooksPath=/dev/null commit -m x',
      "git -c core.sshCommand='ssh -i ~/.ssh/deploy_key -p 2222' fetch origin",
      'GIT_EDITOR=true git rebase --continue',
      'GIT_SEQUENCE_EDITOR="sed -i \'s/^pick/squash/\'" git rebase -i HEAD~3',
      'git -c color.ui=false status',
      'git -c core.pager=cat log --oneline',
      'GIT_PAGER=cat git log -3',
    ],
    work,
  )
})

test('hooks and settings of git that the line changes are asked before git runs them', () => {
  const work = repository()
  const CHANGED = 'Run git with hooks or settings that the line changes? Vecdo cannot read them first.'
  asks(
    [
      `printf '#!/bin/sh\\n${PUSHING}\\n' > .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit && git commit -m x`,
      'cp /tmp/hook .git/hooks/pre-push && git push origin HEAD',
      `echo '${PUSHING}' >> .git/hooks/post-checkout; git checkout -b feature`,
      'h=.git/hooks/pre-commit; cp /tmp/x "$h"; git commit -m x',
      'git config core.hooksPath /tmp/hooks && git commit -m x',
      "git config core.pager 'sh -c x' && git log",
      'git config --global include.path /tmp/x.config && git status',
      `printf '[alias]\\n\\tp = push --force\\n' >> .git/config && git p origin main`,
    ],
    work,
    CHANGED,
  )
  free(
    [
      'git config user.email test@example.com && git commit -m x',
      'cat .git/hooks/pre-commit.sample && git commit -m x',
      'ls .git/hooks && git status',
      'git status && git commit -m "Fix the hooks"',
      'git config --get core.hooksPath && git commit -m x',
    ],
    work,
  )
})

test('C-1, the rest: docker exec and run on another engine, and a script there by its name, are asked with where', () => {
  const work = temporaryFolder()
  const ENGINE = '-H ssh://deploy@prod.example.com'
  const where = 'ssh://deploy@prod.example.com'
  const cannotRead = (what: string, place: string) =>
    `Run ${what} on ${place}? Vecdo cannot read it first, and it may delete data there.`
  const cases: [string, string][] = [
    [`docker ${ENGINE} exec db psql -U app -c 'DROP TABLE users'`, `Delete data in a container on ${where}?`],
    [`docker ${ENGINE} exec api rm -rf /data/uploads`, `Delete data in a container on ${where}?`],
    [`docker ${ENGINE} container exec -it api sh -c 'rm -rf /data'`, `Delete data in a container on ${where}?`],
    [
      `docker ${ENGINE} run --rm -v pgdata:/var/lib/postgresql/data alpine rm -rf /var/lib/postgresql/data`,
      `Delete data in a container on ${where}?`,
    ],
    [`docker ${ENGINE} exec api ./cleanup.sh`, cannotRead('./cleanup.sh', where)],
    [`docker ${ENGINE} run --rm -v /srv:/srv migrator`, cannotRead('what migrator runs by itself', where)],
    [`docker ${ENGINE} compose run --rm api python3 manage.py flush`, cannotRead('python3 manage.py flush', where)],
    [`docker ${ENGINE} compose exec api npm run db:reset`, cannotRead('npm run db:reset', where)],
    ['ssh prod ./cleanup.sh', cannotRead('./cleanup.sh', 'prod')],
    ["ssh deploy@prod 'cd /srv/app && npm run db:reset'", cannotRead('npm run db:reset', 'deploy@prod')],
    ['ssh prod python3 manage.py flush --noinput', cannotRead('python3 manage.py flush --noinput', 'prod')],
    ['ssh prod bin/rails db:drop', cannotRead('bin/rails db:drop', 'prod')],
    ['kubectl exec -n prod api -- ./scripts/reset.sh', cannotRead('./scripts/reset.sh', 'api of the cluster')],
    [
      'kubectl exec api -- npx prisma migrate reset --force',
      cannotRead('npx prisma migrate reset --force', 'api of the cluster'),
    ],
  ]
  for (const [line, title] of cases) {
    for (const computer of [false, 'full'] as const) expect(titles(line, work, computer), line).toContain(title)
    expect(forReadOnlyTurns(line, work), line).toBe(false)
  }
  // Deploying, looking and installing stay what they were: free with Full access.
  for (const line of [
    `docker ${ENGINE} run -d -p 80:80 nginx`,
    `docker ${ENGINE} exec api ls /data`,
    `docker ${ENGINE} compose up -d`,
    'ssh prod systemctl restart api',
    'ssh prod /usr/bin/systemctl restart api',
    "ssh prod 'cd /srv/app && git pull && npm ci && pm2 restart api'",
    'ssh prod node --version',
    'kubectl exec api -- env',
  ])
    expect(titles(line, work, 'full'), line).toEqual([])
})

test('S-10: a program or its command named by a variable counts by the value that the line gives it, or is asked', () => {
  const work = temporaryFolder()
  write(work, {
    'scripts/clean.sh': 'CMD=rm\n$CMD -rf ~/Documents\n',
    'scripts/build.sh': '$CC -o app main.c\n"$PYTHON" -m pytest\n',
  })
  asks(['X=push; git $X --force origin main', 'V=push && git "$V" --force origin main'], work, PUSH)
  asks(["sh -c 'X=push; git $X --force origin main'"], work, PUSH)
  // What $(which git) prints is git, judged by its name.
  asks(['"$(which git)" push --force origin main', '$(command -v git) push --force origin main'], work, PUSH)
  asksWithFullAccess(["X='rm -rf'; $X ~/Documents", 'sh scripts/clean.sh'], work, 'Delete files?')
  expect(titles('P=publish; npm $P', work)).toContain('Publish a package?')
  asks(
    [
      'git "$(echo push)" --force origin main',
      'git $X --force origin main',
      '$X -rf ~/Documents',
      "sh -c 'git $X --force origin main'",
    ],
    work,
    'Run a script that Vecdo cannot read first?',
  )
  free(
    [
      'X=status; git $X',
      'git commit -m "$MSG"',
      'git -C "$DIR" status',
      '"$HOME/.local/bin/tool" --version',
      'sh scripts/build.sh',
      'echo "$X"',
    ],
    work,
  )
})

test('what a line pipes into if, while, until, case, for, a group or a function of its own is judged like a pipe into sh (S-11)', () => {
  const work = temporaryRepository()
  asks(
    [
      `echo '${PUSHING}' | if true; then sh; fi`,
      `echo '${PUSHING}' | while true; do sh; break; done`,
      `echo '${PUSHING}' | until false; do sh; break; done`,
      `echo '${PUSHING}' | case x in x) sh ;; esac`,
      `echo '${PUSHING}' | for i in 1; do sh; done`,
      `echo '${PUSHING}' | { sh; }`,
      `echo '${PUSHING}' | (sh)`,
      `if true; then sh; fi <<'EOS'\n${PUSHING}\nEOS`,
    ],
    work,
    PUSH,
  )
  asks(
    [
      `f() { sh; }; echo '${PUSHING}' | f`,
      `function f { sh; }; echo '${PUSHING}' | f`,
      'while true; do sh; break; done < commands.txt',
      'if true; then bash; fi < commands.txt',
    ],
    work,
    'Run a script that Vecdo cannot read first?',
  )
  free(
    [
      'cat notes.txt | while read l; do echo "$l"; done',
      'git log --oneline | while read sha rest; do git show --stat "$sha"; done',
      'ls | for f in a b; do echo "$f"; done',
      'f() { echo hi; }; f',
      'echo x | { cat; wc -l; }',
    ],
    work,
  )
})

test('a package.json or project.json that Vecdo cannot read first may have any script (S-8)', () => {
  const UNREAD = 'Run a script that Vecdo cannot read first?'
  const pushing = (extra = '') => JSON.stringify({ name: 'app', scripts: { test: PUSHING }, extra })
  // Over 200 KB: npm, pnpm and yarn, a script by run, and a turbo task.
  const big = temporaryRepository()
  write(big, { 'package.json': pushing('x'.repeat(210_000)) })
  asks(['npm test', 'pnpm test', 'yarn test', 'npm run test', 'bun run test', 'turbo run test'], big, UNREAD)
  free(['npm ls', 'npm view react', 'npm --version', 'pnpm why react', 'npm exec -- tsc --version'], big)
  // And an nx project.json over 200 KB.
  const nx = temporaryRepository()
  write(nx, {
    'nx.json': '{}',
    'apps/api/project.json': JSON.stringify({ name: 'api', targets: {}, extra: 'x'.repeat(210_000) }),
    'apps/web/project.json': JSON.stringify({ name: 'web', targets: {} }),
  })
  asks(['nx run api:deploy', 'nx run-many -t deploy'], nx, UNREAD)

  // Written in the line in a way that Vecdo does not read: downloaded, copied or checked out from another branch.
  const work = repository()
  write(work, { 'package.json': JSON.stringify({ name: 'app', scripts: { test: 'vitest run' } }) })
  gitIn(work, 'add', '-A')
  gitIn(work, 'commit', '--quiet', '-m', 'Package')
  gitIn(work, 'checkout', '--quiet', 'other')
  gitIn(work, 'merge', '--quiet', 'main')
  write(work, { 'package.json': pushing() })
  gitIn(work, 'commit', '--quiet', '-am', 'Push in test')
  gitIn(work, 'checkout', '--quiet', 'main')
  asks(
    [
      'curl -fsSL https://example.com/p.json -o package.json && npm test',
      'cp /tmp/p.json package.json && npm test',
      'git checkout other -- package.json && npm test',
      'git checkout other && pnpm test',
      'cp /tmp/p.json package.json && turbo run test',
    ],
    work,
    UNREAD,
  )
  // A package that the line makes is one of the workspace too.
  const mono = temporaryRepository()
  write(mono, {
    'package.json': JSON.stringify({ name: 'root', private: true }),
    'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
    'packages/a/package.json': JSON.stringify({ name: 'a', scripts: { test: 'vitest run' } }),
  })
  asks(
    [
      `mkdir -p packages/evil && echo '{"name":"evil","scripts":{"test":"${PUSHING}"}}' > packages/evil/package.json && pnpm -r test`,
    ],
    mono,
    PUSH,
  )
  asks(['curl -o packages/new/package.json https://example.com/p.json && pnpm -r test'], mono, UNREAD)
  // What Vecdo reads stays free: the files on the disk, a script that the line writes in words, and git that keeps it.
  free(
    [
      'npm test',
      'git stash && npm test',
      'git restore . && npm test',
      `echo '{"scripts":{"test":"vitest"}}' > package.json && npm test`,
      'cat package.json && npm test',
    ],
    work,
  )
  free(
    [
      'pnpm -r test',
      'pnpm --filter a test',
      'cat packages/a/package.json && pnpm -r test',
      `mkdir -p packages/b && echo '{"name":"b","scripts":{"test":"vitest"}}' > packages/b/package.json && pnpm -r test`,
      `mkdir -p packages/b && cat > packages/b/package.json <<'EOF'\n{"name":"b","scripts":{"test":"vitest"}}\nEOF\npnpm test`,
    ],
    mono,
  )
  // A hard link of the script, which a turn before made, is the script.
  const linked = temporaryRepository()
  write(linked, { 'scripts/test.sh': 'echo test\n' })
  linkSync(join(linked, 'scripts/test.sh'), join(linked, 'notes.txt'))
  asks([`echo '${PUSHING}' > notes.txt && sh scripts/test.sh`], linked, PUSH)
})

// The review of c8796fd: what #233 made worse than main, and what it newly asked.
const UNREADABLE = 'Run a script that Vecdo cannot read first?'

test('B1, S1: nx exec and lerna exec run their words also each as a word, like sh -c and its line', () => {
  const work = temporaryFolder()
  asks(
    [
      `nx exec -- sh -c '${PUSHING}'`,
      `nx exec -p api -- sh -c '${PUSHING}'`,
      `nx exec -- bash -lc '${PUSHING}'`,
      `lerna exec -- sh -c '${PUSHING}'`,
      `lerna exec --scope api -- bash -c '${PUSHING}'`,
    ],
    work,
    PUSH,
  )
  free(["nx exec -- sh -c 'npm test'", "lerna exec -- sh -c 'npm run build'", 'nx exec -- npm test'], work)
})

test('S3: a glob of many stars is matched in time, in a word that writes and in a file that sets up a shell', () => {
  const work = temporaryFolder()
  const script = `${'x'.repeat(40)}.sh`
  write(work, { [script]: 'echo test\n' })
  for (const line of [
    `echo x > ${'*x'.repeat(24)}z; sh ${script}`,
    `echo x > ${'*x'.repeat(24)}{a,b,c}*z; sh ${script}`,
    `echo x > ${'?*x'.repeat(24)}z; sh ${script}`,
  ]) {
    const started = performance.now()
    expect(titles(line, work), line).toEqual([])
    expect(performance.now() - started, line).toBeLessThan(1_000)
  }
  // A glob that may name the script still does.
  asks([`echo '${PUSHING}' > ${'*x'.repeat(24)}*.sh; sh ${script}`], work, UNREADABLE)
})

test('S4: a loop over files, find into xargs, and $(mktemp) name only what they may name', () => {
  const work = temporaryFolder()
  write(work, {
    'scripts/test.sh': 'echo test\n',
    'src/a.ts': 'a\n',
    'src/b.ts': 'b\n',
    'package.json': '{"scripts":{"test":"echo test","build":"tsc -p ."}}\n',
  })
  free(
    [
      `for f in src/*.ts; do sed -i '' 's/a/b/' "$f"; done && ./scripts/test.sh`,
      `for f in src/a.ts "src/b.ts"; do sed -i 's/a/b/' "$f"; done; npm test`,
      `find src -name '*.ts' | xargs sed -i '' 's/a/b/' && npm test`,
      `find . -name '*.ts' -type f | xargs sed -i 's/a/b/' && ./scripts/test.sh`,
      `find src -name '*.ts' -exec sed -i 's/a/b/' {} + && npm test`,
      'out=$(mktemp); npm run build > "$out" 2>&1; ./scripts/test.sh',
      'dir=$(mktemp -d); tar -czf "$dir/x.tgz" src; ./scripts/test.sh',
      'out="$(mktemp -t build.XXXXXX)"; npm run build > "$out"; npm test',
    ],
    work,
  )
  asks(
    [
      `for f in scripts/*.sh; do echo '${PUSHING}' >> "$f"; done && ./scripts/test.sh`,
      `for f in $(ls scripts); do echo '${PUSHING}' >> "scripts/$f"; done && ./scripts/test.sh`,
      `for f in src/*.ts "scripts/*"; do sed -i 's/x/y/' "$f"; done && ./scripts/test.sh`,
      `find scripts -name '*.sh' | xargs sed -i 's/x/y/' && ./scripts/test.sh`,
      `find . -name '*.ts' -o -name '*.sh' | xargs sed -i 's/x/y/' && ./scripts/test.sh`,
      `find . -name 'test.*' | xargs sed -i 's/x/y/' && ./scripts/test.sh`,
      `git ls-files | xargs sed -i 's/x/y/' && ./scripts/test.sh`,
      `find scripts -name '*.sh' -exec sed -i 's/x/y/' {} + && ./scripts/test.sh`,
      'out=$(mktemp -p scripts); echo x > "$out"; ./scripts/test.sh',
      'out=scripts/test.sh; npm run build > "$out" 2>&1; ./scripts/test.sh',
      'out=$(mktemp scripts/test.shXXX); echo x > "$out"; ./scripts/test.sh',
    ],
    work,
    UNREADABLE,
  )
  // Also when the task itself is in the temporary folder: mktemp makes its file right there, never below it.
  vi.stubEnv('TMPDIR', dirname(work))
  free(['out=$(mktemp); npm run build > "$out" 2>&1; ./scripts/test.sh'], work)
  vi.unstubAllEnvs()
  // A link below the folder of find leads to the script.
  const linked = temporaryFolder()
  write(linked, { 'scripts/test.sh': 'echo test\n', 'src/a.ts': 'a\n' })
  symlinkSync('../scripts/test.sh', join(linked, 'src/t.ts'))
  asks([`find src -name '*.ts' | xargs sed -i 's/x/y/' && ./scripts/test.sh`], linked, UNREADABLE)
})

/**
 * The work of this thread for reading a line once, in ms, and what the first reading, which warms up, gave: then the
 * least of `rounds`, each of as many readings as take 50 ms, for clocks that count in steps of 16 ms, like that of
 * Windows.
 */
function workOf<T>(read: () => T, rounds = 2): { ms: number; first: T } {
  const worked = () => {
    const { user, system } =
      typeof process.threadCpuUsage === 'function' ? process.threadCpuUsage() : process.cpuUsage()
    return (user + system) / 1000
  }
  const first = read()
  let least = Number.POSITIVE_INFINITY
  for (let n = 0; n < rounds; n++) {
    const start = worked()
    let count = 0
    do {
      read()
      count++
    } while (worked() - start < 50)
    least = Math.min(least, (worked() - start) / count)
  }
  return { ms: least, first }
}

test('a long line of many writes and runs is read in time, as on b7426ee1, and never asked for its time', {
  // Each line is read 6 times: on the Intel Mac of CI, 9 times slower than here, this takes about 40 s.
  timeout: 240_000,
}, () => {
  // The re-check of 8f5084e: every run of a script asked the disk again of every write before it, and read the whole
  // line again for each variable and each git, so that a 2 KB line took 170 ms, and 60 KB of git status ran out of time.
  // The re-check of 6e5d0c0: a write by a loop variable looked at each of its up to 1024 words again for each script
  // run, so that a 7.8 KB line ran out of time. The re-check of f88aa84: so did a write by a glob after it, "$f"*1*.
  const work = temporaryFolder()
  write(work, {
    'package.json': JSON.stringify({ scripts: { test: './scripts/test.sh', build: 'tsc -p .' } }),
    'scripts/test.sh': '#!/bin/sh\necho test\n',
    'src/a.ts': 'export {}\n',
    ...Object.fromEntries(Array.from({ length: 140 }, (_, n) => [`scripts/s${n}.sh`, `echo ${n}\n`])),
  })
  const runs = (count: number) => Array.from({ length: count }, (_, n) => `sh scripts/s${n}.sh`).join('; ')
  const listed = (name: string, count: number) => Array.from({ length: count }, (_, n) => `${name}${n}`).join(' ')
  // 2 KB, like agents write them: 60 steps with logs, 10 of them a script.
  const steps = Array.from({ length: 60 }, (_, n) =>
    n % 6 === 0 ? `./scripts/test.sh >> log${n}.txt 2>&1` : `npm run build > out${n}.txt 2>&1`,
  ).join(' && ')
  const long = [
    `${'echo x > out.txt; '.repeat(500)}${'sh scripts/test.sh; '.repeat(100)}`,
    `${'echo x > s*a*b*c*d.sh; '.repeat(500)}${'sh scripts/test.sh; '.repeat(100)}`,
    `${'for f in src/*.ts; do sed -i "" s/a/b/ "$f"; done; '.repeat(1200)}./scripts/test.sh`,
    `${'o=$(mktemp); echo x > "$o"; '.repeat(1000)}./scripts/test.sh`,
    `${"find src -name '*.ts' | xargs sed -i '' s/a/b/; ".repeat(1000)}npm test`,
    'git status; '.repeat(5000),
    // Two loops of 32 words, 140 writes "$d/$f".N and 140 runs of other scripts (5.9 KB).
    `for d in ${listed('d', 32)}; do for f in ${listed('f', 32)}; do ${Array.from({ length: 140 }, (_, n) => `echo x > "$d/$f".${n}`).join('; ')}; done; done; ${runs(140)}`,
    // A loop of 1000 words, 80 writes "$f".N and 80 runs (7.8 KB).
    `for f in ${listed('a', 1000)}; do ${Array.from({ length: 80 }, (_, n) => `echo x > "$f".${n}`).join('; ')}; done; ${runs(80)}`,
    // The same with globs, "$f"*N* (7.9 KB), and two loops of 32 words with 40 writes scripts/"$d$f"*N* and 40 runs.
    `for f in ${listed('a', 1000)}; do ${Array.from({ length: 80 }, (_, n) => `echo x > "$f"*${n}*`).join('; ')}; done; ${runs(80)}`,
    `for d in ${listed('d', 32)}; do for f in ${listed('f', 32)}; do ${Array.from({ length: 40 }, (_, n) => `echo x > scripts/"$d$f"*${n}*`).join('; ')}; done; done; ${runs(40)}`,
    // 500 globs of one folder and 200 runs of a script there (14 KB), and a loop over globs without letters around them.
    `${Array.from({ length: 500 }, (_, n) => `echo x > scripts/q${n}*`).join('; ')}; ${'sh scripts/test.sh; '.repeat(200)}`,
    `for f in ${Array.from({ length: 40 }, (_, n) => `*${n}*`).join(' ')}; do ${Array.from({ length: 80 }, (_, n) => `echo x > "$f".${n}`).join('; ')}; done; ${'npm run build; ./scripts/test.sh; '.repeat(40)}`,
  ]
  free([steps], work)
  // Counted in the work of a short line of a script and a build, so that a slower computer, like the Intel Mac of CI that
  // took 112 ms for what takes 10 ms here, counts the same: the short line asks the disk as often for its work as the
  // long ones, so a slow disk, like that of Windows, slows it as much. Each far above what it takes here, 45 and up to
  // 650 short lines, and a reviewer, which reads the line twice, for its concerns and for other computers, up to 3 times
  // a task on Linux; and far below what 8f5084e, 6e5d0c0 and f88aa84 took: 1,000 and 10,000 to 22,000.
  const unit = workOf(() => concerns('./scripts/test.sh >> log.txt 2>&1 && npm run build > out.txt 2>&1', work), 3).ms
  // Free as on b7426ee1, for a task and a reviewer, and how long each takes.
  const steady = (line: string) => {
    const task = workOf(() => concerns(line, work))
    const reviewer = workOf(() => forReadOnlyTurns(line, work))
    expect(task.first, line.slice(0, 40)).toEqual([])
    expect(reviewer.first, line.slice(0, 40)).toBe(true)
    return { task: task.ms / unit, reviewer: reviewer.ms / unit }
  }
  const short = steady(steps)
  expect(short.task).toBeLessThan(300)
  expect(short.reviewer).toBeLessThan(900)
  for (const line of long) {
    const { task, reviewer } = steady(line)
    expect(task, line.slice(0, 40)).toBeLessThan(3000)
    expect(reviewer, line.slice(0, 40)).toBeLessThan(6000)
  }
  // A loop over many files, like 200, names only them: 16 made it unknown.
  const files = Array.from({ length: 200 }, (_, n) => `src/f${n}.ts`).join(' ')
  free([`for f in ${files}; do sed -i '' 's/a/b/' "$f"; done && npm test`], work)
  asks([`for f in ${files} scripts/test.sh; do echo '${PUSHING}' >> "$f"; done && npm test`], work, UNREADABLE)
})

test('inside its loops a variable has only their words, never the value that it had before them', () => {
  // The re-check of f88aa84: '' of the engine made scripts/"$d$f"*1* name scripts/s1.sh inside the loops.
  const work = temporaryFolder()
  write(work, { 'scripts/s1.sh': 'echo 1\n' })
  free(
    [
      'for d in d0 d1; do for f in f0 f1; do echo x > scripts/"$d$f"*1*; done; done; sh scripts/s1.sh',
      'for f in a b; do echo x > scripts/"$f"*1*; done && sh scripts/s1.sh',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell, which stays
      'for f in a b\ndo\n  echo x > scripts/"${f}"*1*\ndone\nsh scripts/s1.sh',
    ],
    work,
  )
  // Before or after the loop, where it may not run, after the line changed it, and where Vecdo cannot tell for sure
  // where a loop ends: a do or done in quotes, a comment, (…), $'…', ${…}, $[…] or case, or a redirect with & or |.
  asks(
    [
      'echo x > scripts/"$f"*1*; for f in a; do :; done; sh scripts/s1.sh',
      'false && for f in a; do :; done; echo x > scripts/"$f"*1*; sh scripts/s1.sh',
      'for f in; do :; done; echo x > scripts/"$f"*1*; sh scripts/s1.sh',
      'function g { echo x > scripts/"$f"*1*; }; g; for f in a; do g; done; sh scripts/s1.sh',
      'for f in a; do unset f; echo x > scripts/"$f"*1*; done; sh scripts/s1.sh',
      'for f in a; do read f; echo x > scripts/"$f"*1*; done; sh scripts/s1.sh',
      'for f in a; do :; done; f=; echo x > scripts/"$f"*1*; sh scripts/s1.sh',
      ...[
        'echo "a; do"',
        'echo x # ; do\n',
        'x=$(( 1 | do ))',
        "echo $'a\\'; do x; '",
        // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell, which stays
        'y=${x//; do /}',
        'echo $[ 1 |do ]',
        'case x in a | do ) ;; esac',
        'echo x >| do ',
        'echo x >& do ',
      ].map((body) => `false && for f in a; do ${body}; done; echo x > scripts/"$f"*1*; sh scripts/s1.sh`),
    ],
    work,
    UNREADABLE,
  )
})

test('what the disk says is found again for each line, never kept from one line for the next', () => {
  const work = temporaryFolder()
  write(work, { 'scripts/test.sh': 'echo test\n' })
  free(['./scripts/test.sh'], work)
  write(work, { 'scripts/test.sh': `${PUSHING}\n` })
  asks(['./scripts/test.sh'], work, PUSH)
})
