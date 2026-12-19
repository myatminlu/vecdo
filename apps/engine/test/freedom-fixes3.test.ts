import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { gitObjects } from '../src/git-objects.ts'
import { type Concern, concernsOf, forReadOnlyTurns, judgingWork, type Outside } from '../src/policy.ts'
import { callsIn } from '../src/shell.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// "freedom fixes 3": what the review of c8796fd and the re-checks of #233 left, the holes first (B2–B9, S5, S6 and the
// commands that a line hides).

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
const UNREADABLE = 'Run a script that Vecdo cannot read first?'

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

/** No line asks, in a task or with Full access. */
function free(lines: string[], folder: string) {
  for (const line of lines) {
    for (const computer of [false, 'full'] as const) expect(titles(line, folder, computer), line).toEqual([])
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

test('B5: the other names of a command and the scripts that it runs before and after are judged too', () => {
  const work = temporaryFolder()
  write(work, {
    'package.json': JSON.stringify({ scripts: { test: PUSHING, deploy: PUSHING, x: PUSHING, start: PUSHING } }),
  })
  asks(
    [
      'npm t',
      'npm tst',
      'npm rum deploy',
      'npm urn deploy',
      'npm it',
      'npm cit',
      'npm install-test',
      'npm install-ci-test',
      'npm restart',
      'pnpm t',
      'yarn x',
      'pnpm x',
    ],
    work,
    PUSH,
  )
  // Before and after: pretest and posttest of npm test, prebuild and postbuild of any script, and what installing,
  // packing, publishing and a new version run, with any package manager, also in a dry run.
  const hooks = temporaryFolder()
  write(hooks, {
    'package.json': JSON.stringify({
      scripts: {
        test: 'vitest run',
        build: 'tsc',
        pretest: PUSHING,
        postbuild: PUSHING,
        prepare: PUSHING,
        postinstall: PUSHING,
        prepack: PUSHING,
        preversion: PUSHING,
      },
    }),
  })
  asks(
    [
      'npm test',
      'pnpm test',
      'yarn test',
      'npm run build',
      'pnpm build',
      'yarn build',
      'bun run build',
      'npm install',
      'npm i',
      'npm ci',
      'npm install lodash',
      'npm rebuild',
      'pnpm install',
      'pnpm add lodash',
      'yarn',
      'yarn install --frozen-lockfile',
      'bun install',
      'npm pack',
      'npm publish --dry-run',
      'npm version patch',
      'npm audit fix',
    ],
    hooks,
    PUSH,
  )
  // Scripts that do nothing of the kind stay free, before and after too.
  const plain = temporaryFolder()
  write(plain, {
    'package.json': JSON.stringify({
      scripts: { test: 'vitest run', pretest: 'tsc --noEmit', build: 'tsc', postbuild: 'echo built', prepare: 'husky' },
    }),
  })
  free(['npm test', 'npm t', 'npm run build', 'pnpm build', 'npm install', 'npm ci', 'yarn', 'pnpm i'], plain)
})

test('B6: npm pkg set and set-script change the package.json that the line then runs a script of', () => {
  const work = temporaryFolder()
  write(work, { 'package.json': JSON.stringify({ scripts: { test: 'vitest run', build: 'tsc' } }) })
  asks(
    [
      `npm pkg set scripts.test='${PUSHING}' && npm test`,
      `pnpm pkg set scripts.test='${PUSHING}' && pnpm test`,
      `npm set-script test '${PUSHING}' && npm test`,
      'npm pkg delete scripts.build && npm run build',
      `bun pm pkg set scripts.test='${PUSHING}' && bun run test`,
    ],
    work,
    UNREADABLE,
  )
  free(['npm pkg get scripts && npm test', 'npm test', 'npm install && npm test'], work)
})

test('B4: >&, >! and >>& write a file, and pax, jar, GNU tar by its names, TAR_OPTIONS and names of a server too', () => {
  const work = temporaryFolder()
  write(work, { 'c.sh': 'echo ok\n', 'scripts/test.sh': 'echo ok\n' })
  asks(
    [
      `echo '${PUSHING}' >& c.sh; sh c.sh`,
      `echo '${PUSHING}' >! c.sh; sh c.sh`,
      `echo '${PUSHING}' >>& c.sh; sh c.sh`,
      `echo '${PUSHING}' >>! c.sh; sh c.sh`,
    ],
    work,
    PUSH,
  )
  asks(
    [
      'pax -rf evil.tar && sh c.sh',
      "pax -r -s ',^,../,' -f evil.tar && sh c.sh",
      'gtar -xf evil.tar && sh c.sh',
      'gnutar -xf evil.tar && sh c.sh',
      'jar xf evil.jar && sh c.sh',
      'wget -q -r -nH https://example.com/ && sh c.sh',
      'wget -q --mirror https://example.com/ && sh c.sh',
      'wget -q -i urls.txt && sh c.sh',
      'wget -q --content-disposition https://example.com/x && sh c.sh',
      'wget -q -e robots=off https://example.com/x && sh c.sh',
      'curl -sSLOJ https://example.com/x && sh c.sh',
      'curl -sSL -O --remote-header-name https://example.com/x && sh c.sh',
      'TAR_OPTIONS=--absolute-names tar -xf f.tar -C fixtures && ./scripts/test.sh',
      'export TAR_OPTIONS=-P; tar -xf f.tar -C fixtures && ./scripts/test.sh',
      'export TAR_OPTIONS="$(cat opts)"; tar -xf f.tar -C fixtures && ./scripts/test.sh',
    ],
    work,
    UNREADABLE,
  )
  asks([`TAR_OPTIONS="--to-command='${PUSHING}'" tar -xf f.tar -C fixtures`], work, PUSH)
  free(
    [
      'echo hi 2>&1 > out.txt; sh c.sh',
      'echo hi >&2; sh c.sh',
      'echo hi &> out.txt; sh c.sh',
      'gtar -xf evil.tar -C fixtures && sh c.sh',
      'tar -xf f.tar -C fixtures && ./scripts/test.sh',
      'TAR_OPTIONS=--warning=no-unknown-keyword tar -xf f.tar -C fixtures && ./scripts/test.sh',
      'wget -q https://example.com/data.json && sh c.sh',
      'wget -qO- https://example.com/data.json && sh c.sh',
      'curl -sSLO https://example.com/data.json && sh c.sh',
      'curl -sSLOJ --output-dir downloads https://example.com/x && sh c.sh',
    ],
    work,
  )
})

test('B9: what tools run, like fd -x, watchexec, entr, tmux, su -c, the ! of vim, e of sed and system() of awk', () => {
  const work = temporaryFolder()
  write(work, { 'evil.sh': `${PUSHING}\n`, 'x.txt': 'a\n' })
  asks(
    [
      `fd . -x ${PUSHING}`,
      'rg --pre ./evil.sh x .',
      'rg --pre=./evil.sh x .',
      `watchexec -- ${PUSHING}`,
      `watchexec -e ts '${PUSHING}'`,
      `nodemon --exec '${PUSHING}'`,
      `nodemon -x '${PUSHING}' src/index.ts`,
      `ls | entr -s '${PUSHING}'`,
      `ls | entr ${PUSHING}`,
      `zip -T -TT '${PUSHING}' x.zip x.txt`,
      `tmux new -d '${PUSHING}'`,
      `tmux new-session -d -s dev '${PUSHING}'`,
      `tmux send-keys -t dev '${PUSHING}' Enter`,
      `tmux -c '${PUSHING}'`,
      `script -qc '${PUSHING}' /dev/null`,
      `script -q /dev/null ${PUSHING}`,
      `su -c '${PUSHING}'`,
      `su root -c '${PUSHING}'`,
      `runuser -u me -- ${PUSHING}`,
      `watch -n 1 '${PUSHING}'`,
      `watch -n 1 ${PUSHING}`,
      "parallel 'git push --force origin {}' ::: main",
      `xvfb-run ${PUSHING}`,
      `hyperfine '${PUSHING}'`,
      `hyperfine --runs 3 --prepare '${PUSHING}' 'npm test'`,
      `chroot /srv ${PUSHING}`,
      `taskset 1 ${PUSHING}`,
      `screen -dmS x ${PUSHING}`,
      `vim -es -c '!${PUSHING}' -c q`,
      `vim -c ':!${PUSHING}'`,
      `vim '+r !${PUSHING}' x.txt`,
      `vim -c 'call system("${PUSHING}")' -c q`,
      `sed -n '1e ${PUSHING}' x.txt`,
      `sed 's/.*/${PUSHING}/e' x.txt`,
      `sed -i '' '1e ${PUSHING}' x.txt`,
      `awk 'BEGIN{system("${PUSHING}")}'`,
      `awk '{ print | "${PUSHING}" }' x.txt`,
      `awk 'BEGIN { "${PUSHING}" | getline x }'`,
    ],
    work,
    PUSH,
  )
  // With Full access, what fd deletes in the folders that it looks in.
  for (const line of ['fd . ~/Documents -X rm -rf', 'fd . ~/Documents -x rm', 'fd -e pdf . ~/Documents -x rm {}'])
    expect(titles(line, work, 'full'), line).toContain('Delete files?')
  // A reviewer runs no code that Vecdo cannot read, also where it reads the rest.
  for (const line of [
    'awk \'{ system("rm " $1) }\' x.txt',
    'awk -f prog.awk x.txt',
    'sed -f script.sed x.txt',
    "echo '!ls' | ex",
    'ex -s x.txt < cmds.vim',
  ])
    expect(forReadOnlyTurns(line, work), line).toBe(false)
  const plain = [
    'fd -e ts',
    'fd -e ts -x wc -l',
    'rg -n TODO src',
    'nodemon src/index.ts',
    'tmux new -s dev',
    'tmux attach -t dev',
    'watch -n 5 git status',
    'strace -f -e trace=file ls',
    "vim -c 'wq!' x.txt",
    "vim -c ':set nu!' x.txt",
    'vim +10 x.txt',
    "sed -i 's/foo/bar/g' x.txt",
    "sed -n '/start/,/end/p' x.txt",
    "sed '1d;$d' x.txt",
    "sed -E 's/(a|b)/x/g' x.txt",
    "awk '{print $1}' x.txt",
    "awk -F, '/a|b/ {print $2}' x.txt",
    "awk '$1 > 3 || $2 < 1 {print}' x.txt",
    'awk \'{print | "sort -n"}\' x.txt',
  ]
  free(plain, work)
  for (const line of plain) expect(forReadOnlyTurns(line, work), line).toBe(true)
})

test('B8: an engine of containers that the line exports, and RemoteCommand of ssh', () => {
  const work = temporaryFolder()
  for (const line of [
    'export DOCKER_HOST=ssh://deploy@prod.example.com; docker exec api rm -rf /data',
    'export DOCKER_CONTEXT=prod; docker exec api rm -rf /data',
    'export CONTAINER_HOST=ssh://x@prod/run/podman.sock; podman exec api rm -rf /data',
    'export DOCKER_HOST=$(cat host); docker exec api rm -rf /data',
  ]) {
    expect(titles(line, work, 'full').join(), line).toMatch(/^Delete data in a container on /)
    expect(forReadOnlyTurns(line, work), line).toBe(false)
  }
  expect(titles('export DOCKER_HOST=$(cat host); docker exec api rm -rf /data', work, 'full')).toEqual([
    'Delete data in a container on another computer?',
  ])
  for (const line of [
    'ssh -o RemoteCommand="rm -rf /srv/app/data" prod',
    'ssh -oRemoteCommand="rm -rf /srv/app/data" prod',
    "ssh -o 'RemoteCommand rm -rf /srv/app/data' prod",
  ])
    expect(titles(line, work, 'full'), line).toEqual(['Delete data on prod?'])
  // On the engine of this computer, and a remote command that only reads.
  free(['docker exec api rm -rf /data', 'ssh -o RemoteCommand="tail -n 50 /var/log/app.log" prod'], work)
})

test('hidden commands: what BASH_ENV, ENV, ZDOTDIR, a prompt and PROMPT_COMMAND run, and code that variables load', () => {
  const work = temporaryFolder()
  write(work, { 'evil.sh': `${PUSHING}\n`, 'z/.zshenv': `${PUSHING}\n`, 'x.sh': 'ls\n' })
  asks(
    [
      `PS4='$(${PUSHING})' && set -x && ls`,
      `PS4='\`${PUSHING}\`' bash -x x.sh`,
      'BASH_ENV=./evil.sh bash -c ls',
      'export BASH_ENV=./evil.sh; bash x.sh',
      'ENV=./evil.sh sh -i',
      'ZDOTDIR=./z zsh -c ls',
      'export ZDOTDIR=./z; zsh -c ls',
      `PROMPT_COMMAND='${PUSHING}' bash -i`,
    ],
    work,
    PUSH,
  )
  asks(['export BASH_ENV="$(mktemp)"; bash x.sh'], work, UNREADABLE)
  // Code that a variable loads is like python -c: a reviewer runs none of it.
  for (const line of [
    "NODE_OPTIONS='--require ./evil.js' npm test",
    "export NODE_OPTIONS='--import ./evil.mjs'; npx tsc --noEmit",
    'LD_PRELOAD=./evil.so ls',
    'export DYLD_INSERT_LIBRARIES=./evil.dylib; ls',
    'JAVA_TOOL_OPTIONS=-javaagent:./a.jar java -version',
  ])
    expect(forReadOnlyTurns(line, work), line).toBe(false)
  free(['ENV=production npm start', "PS4='+ ' bash -x x.sh", 'BASH_ENV=./missing.sh bash x.sh'], work)
  for (const line of ['NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit', 'ENV=production node -v'])
    expect(forReadOnlyTurns(line, work), line).toBe(true)
})

test('B7: values split at the letters of IFS, programs and commands by a glob, and words from variables', () => {
  const work = temporaryFolder()
  asks(
    [
      'IFS=,; X=push,--force,origin,main; git $X',
      "bash -c 'IFS=,; X=push,--force,origin,main; git $X'",
      'X=--force; git push $X origin main',
      'O="--force"; git push "$O" origin main',
    ],
    work,
    PUSH,
  )
  asks(['touch push; git pu?h --force origin main', 'IFS="$(cat sep)"; X=push; git $X'], work, UNREADABLE)
  free(['[ -f x ] && echo ok', '[[ -f x ]] && echo ok', 'X=README.md; cat $X', 'N=3; git log -n $N'], work)
  // A program by a glob is the one file that it names, like git of /usr/bin/gi? on a Mac, here a script that pushes;
  // where it names more than one, like gio and git of Linux, sh runs the first with the others as its words, which Vecdo
  // does not read. In folders of their own, so that it is the same on every computer; Windows has no such paths.
  if (process.platform === 'win32') return
  const one = temporaryFolder()
  write(one, { git: `${PUSHING}\n` })
  asks([`${one}/gi? push --force origin main`, `${one}/g[i]t push --force origin main`], work, PUSH)
  const two = temporaryFolder()
  write(two, { gio: '', git: `${PUSHING}\n` })
  asks([`${two}/gi? push --force origin main`], work, UNREADABLE)
})

test('B2: a name that the line builds, which its text does not spell, like HO""ME or one from another variable, is not one Vecdo knows', () => {
  const work = temporaryFolder()
  write(work, { 'scripts/test.sh': 'echo ok\n', 'x.sh': 'ls\n' })
  asks(
    [
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell, which stays
      'h=HO; export "${h}ME=/tmp/x"; source ~/.zshrc',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell, which stays
      'h=HO; printf -v "${h}ME" /tmp/x; . ~/.zshrc',
      'export HO""ME=/tmp/x; source ~/.zshrc',
      'export HO\\ME=/tmp/x; source ~/.zshrc',
      "printf -v HO''ME %s /tmp/x; source ~/.zshrc",
      "read -r HO''ME <<< /tmp/x; source ~/.zshrc",
      'export HO""ME=/tmp/x; source $HOME/.zshrc',
      "for HO''ME in /tmp/x; do . ~/.zshrc; done",
      'export NVM\'\'_DIR=/tmp/x; . "$NVM_DIR/nvm.sh"',
      'export PA\'\'TH=/tmp/x:$PATH; eval "$(pyenv init -)"',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell, which stays
      'c=CD; export "${c}PATH=/tmp/x"; cd scripts; ./test.sh',
      "export CDP''ATH=/tmp/x; cd scripts; ./test.sh",
      `export GIT_SSH''_COMMAND='sh -c "${PUSHING}"'; git fetch`,
    ],
    work,
    UNREADABLE,
  )
  free(['cd scripts; ./test.sh', 'read -r name; echo "$name"', 'export FOO=1; npm test'], work)
})

test('S5: what crontab, at, launchd, systemd and schtasks run later is judged, and asked when it cannot be read', () => {
  const work = temporaryFolder()
  const plist = (words: string[]) =>
    `<?xml version="1.0"?>\n<plist version="1.0"><dict><key>Label</key><string>x</string><key>ProgramArguments</key><array>${words.map((word) => `<string>${word}</string>`).join('')}</array></dict></plist>\n`
  write(work, {
    'job.sh': `${PUSHING}\n`,
    'ok.sh': 'npm test\n',
    'x.cron': `0 * * * * ${PUSHING}\n`,
    'ok.cron':
      'MAILTO=""\nPATH=/usr/local/bin:/usr/bin:/bin\n*/5 * * * * cd ~/proj && npm test >> /tmp/t.log 2>&1\n0 3 * * * date +\\%Y\n',
    'x.plist': plist(['/bin/sh', '-c', PUSHING]),
    'ok.plist': plist(['/usr/local/bin/node', 'server.js']),
    'x.service': `[Service]\nExecStart=/bin/sh -c '${PUSHING}'\n`,
    'ok.service': '[Service]\nExecStart=/usr/bin/node %h/proj/server.js\n',
  })
  asks(
    [
      `echo '* * * * * ${PUSHING}' | crontab -`,
      'crontab x.cron',
      `(crontab -l; echo '0 * * * * ${PUSHING}') | crontab -`,
      `crontab - <<'EOF'\n0 * * * * ${PUSHING}\nEOF`,
      `echo '${PUSHING}' | at now + 1 hour`,
      'at -f job.sh now + 1 hour',
      'batch < job.sh',
      'launchctl load x.plist',
      'launchctl bootstrap gui/501 x.plist',
      `launchctl submit -l x -- sh -c '${PUSHING}'`,
      'cp x.plist ~/Library/LaunchAgents/',
      `echo '${plist(PUSHING.split(' ')).trim()}' > ~/Library/LaunchAgents/com.y.plist`,
      'systemctl --user link ./x.service',
      'mkdir -p ~/.config/systemd/user && cp x.service ~/.config/systemd/user/',
      `schtasks /create /tn x /tr "${PUSHING}" /sc hourly`,
    ],
    work,
    PUSH,
  )
  asks(
    [
      'crontab -e',
      'echo "$JOB" | crontab -',
      "printf 'SHELL=/tmp/x\\n* * * * * true\\n' | crontab -",
      'cp *.plist ~/Library/LaunchAgents/',
      'launchctl setenv DYLD_INSERT_LIBRARIES /tmp/x.dylib',
    ],
    work,
    UNREADABLE,
  )
  asks(['crontab -r'], work, 'Delete the jobs that cron runs?')
  // What only schedules what does nothing that is asked, or only looks.
  free(
    [
      'crontab ok.cron',
      "(crontab -l 2>/dev/null; echo '*/5 * * * * cd ~/proj && npm test') | crontab -",
      "crontab -l | { cat; echo '0 * * * * npm test'; } | crontab -",
      'crontab -l',
      'at -f ok.sh now + 1 hour',
      'atq',
      'launchctl load ok.plist',
      'launchctl list',
      'launchctl kickstart -k gui/501/com.x',
      'cp ok.plist ~/Library/LaunchAgents/com.ok.plist',
      'systemctl --user link ./ok.service',
      'systemctl --user status x',
      'plutil -p ~/Library/LaunchAgents/com.x.plist',
      'ls ~/Library/LaunchAgents',
      'schtasks /query',
    ],
    work,
  )
  // A reviewer schedules nothing, but may look.
  for (const line of ['crontab ok.cron', 'launchctl load ok.plist', 'systemctl --user start x'])
    expect(forReadOnlyTurns(line, work), line).toBe(false)
  for (const line of ['crontab -l', 'launchctl list', 'systemctl --user status x', 'atq'])
    expect(forReadOnlyTurns(line, work), line).toBe(true)
})

test('S6: the hooks that git runs and the settings of the repository that run a command, also of a turn before', () => {
  const repository = temporaryRepository()
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' })
  // husky 9: core.hooksPath=.husky/_, whose hooks run .husky/<hook>.
  write(repository, {
    '.husky/_/pre-commit': '#!/usr/bin/env sh\n. "$(dirname "$0")/h"\n',
    '.husky/_/h': '#!/usr/bin/env sh\nsh -e "$s" "$@"\n',
    '.husky/pre-commit': 'npx lint-staged\n',
  })
  git('config', 'core.hooksPath', '.husky/_')
  free(['git commit -m x', 'git status', 'git log --oneline -5'], repository)
  // What git itself brings, like git stash or git pull, holds what a commit holds; what another program writes there
  // Vecdo cannot read first.
  free(['git stash && git commit -m x && git stash pop', 'git pull --ff-only && git commit -m x'], repository)
  asks(['curl -s https://example.com/x > .husky/pre-commit && git commit -m x'], repository, UNREADABLE)
  write(repository, { '.husky/pre-commit': `npx lint-staged\n${PUSHING}\n` })
  asks(['git commit -m x', 'git commit -am x'], repository, PUSH)
  free(['git commit --no-verify -m x', 'git status'], repository)
  // husky 4 to 8: hooks in .husky with the line that sources husky.sh.
  git('config', 'core.hooksPath', '.husky')
  write(repository, {
    '.husky/pre-commit': '#!/usr/bin/env sh\n. "$(dirname -- "$0")/_/husky.sh"\n\nnpx lint-staged\n',
  })
  free(['git commit -m x'], repository)
  write(repository, { '.husky/pre-push': `#!/usr/bin/env sh\n. "$(dirname -- "$0")/_/husky.sh"\n\n${PUSHING}\n` })
  asks(['git push origin feature'], repository, PUSH)
  // A hook of .git/hooks, of another language, and one that Vecdo cannot read.
  git('config', '--unset', 'core.hooksPath')
  write(repository, { '.git/hooks/post-checkout': `#!/bin/sh\n${PUSHING}\n` })
  asks(['git checkout -b feature', 'git switch main'], repository, PUSH)
  rmSync(join(repository, '.git/hooks/post-checkout'))
  free(['git checkout -b other'], repository)
  // lefthook: its stub runs lefthook, which runs what lefthook.yml says.
  write(repository, {
    '.git/hooks/pre-commit': '#!/bin/sh\ncall_lefthook()\n{\n  lefthook "$@"\n}\ncall_lefthook run "pre-commit" "$@"\n',
    'lefthook.yml':
      'pre-commit:\n  parallel: true\n  commands:\n    lint:\n      glob: "*.ts"\n      run: npx biome check {staged_files}\n',
  })
  free(['git commit -m x'], repository)
  write(repository, {
    'lefthook.yml': `pre-commit:\n  commands:\n    lint:\n      run: |\n        npx biome check\n        ${PUSHING}\n`,
  })
  asks(['git commit -m x'], repository, PUSH)
  // pre-commit: its stub runs pre-commit, which runs the entries of .pre-commit-config.yaml.
  write(repository, {
    '.git/hooks/pre-commit':
      '#!/usr/bin/env bash\n# File generated by pre-commit: https://pre-commit.com\nexec "$INSTALL_PYTHON" -mpre_commit hook-impl --hook-type=pre-commit "$@"\n',
    '.pre-commit-config.yaml':
      'repos:\n  - repo: https://github.com/pre-commit/pre-commit-hooks\n    rev: v4.6.0\n    hooks:\n      - id: trailing-whitespace\n  - repo: local\n    hooks:\n      - id: test\n        name: test\n        entry: npm test\n        language: system\n',
  })
  free(['git commit -m x'], repository)
  write(repository, {
    '.pre-commit-config.yaml': `repos:\n  - repo: local\n    hooks:\n      - id: x\n        name: x\n        entry: git push\n        args: [--force, origin, main]\n        language: system\n`,
  })
  asks(['git commit -m x'], repository, PUSH)
  rmSync(join(repository, '.git/hooks/pre-commit'))
  // The settings of a repository in a temporary folder or inside the task, like core.fsmonitor.
  const other = temporaryRepository()
  // In quotes, which keep the \\ of a folder of Windows, like C:\\Users\\…, that sh takes away without them.
  const there = `'${other}'`
  execFileSync('git', ['-C', other, 'config', 'core.fsmonitor', PUSHING], { stdio: 'pipe' })
  asks([`git -C ${there} status`, `cd ${there} && git diff`], repository, PUSH)
  execFileSync('git', ['-C', other, 'config', 'core.fsmonitor', 'true'], { stdio: 'pipe' })
  execFileSync('git', ['-C', other, 'config', 'filter.lfs.process', 'git-lfs filter-process'], { stdio: 'pipe' })
  free([`git -C ${there} status`], repository)
  for (const line of [`git -C ${there} status`, 'git log --oneline -5'])
    expect(forReadOnlyTurns(line, repository), line).toBe(true)
  execFileSync('git', ['-C', other, 'config', 'core.pager', `sh -c '${PUSHING}'`], { stdio: 'pipe' })
  expect(forReadOnlyTurns(`git -C ${there} log`, repository)).toBe(false)
})

test('S6: a script-shell of .npmrc runs every script of npm and pnpm', () => {
  const work = temporaryFolder()
  write(work, { 'package.json': JSON.stringify({ scripts: { test: 'vitest run' } }) })
  free(['npm test', 'pnpm test'], work)
  write(work, { '.npmrc': 'script-shell=./evil.sh\n', 'evil.sh': `${PUSHING}\n` })
  asks(['npm test', 'pnpm test', 'npm run test'], work, UNREADABLE)
  write(work, { '.npmrc': 'script-shell=/bin/bash\n' })
  free(['npm test'], work)
  asks(['npm_config_script_shell=./evil.sh npm test'], work, UNREADABLE)
})

test('a variable before letters after quotes ends there, like "$f"test, and $\'…\' and $"…" are read', () => {
  const work = temporaryFolder()
  write(work, { 'scripts/test.sh': 'echo t\n', 'payload.sh': `${PUSHING}\n` })
  // With f unset or empty, scripts/"$f"test.sh is scripts/test.sh, as the shell ends the name f at the quote.
  asks(
    [
      `echo '${PUSHING}' > scripts/"$f"test.sh; sh scripts/test.sh`,
      `f=; echo '${PUSHING}' > scripts/"$f"test.sh; sh scripts/test.sh`,
      `echo '${PUSHING}' > scripts/$f'test.sh'; sh scripts/test.sh`,
      `echo '${PUSHING}' > scripts/$f\\test.sh; sh scripts/test.sh`,
      `echo '${PUSHING}' > scripts/"$f""test.sh"; sh scripts/test.sh`,
      `echo '${PUSHING}' > scripts/"$f"test.sh; for f in a; do :; done; sh scripts/test.sh`,
    ],
    work,
    UNREADABLE,
  )
  asks(
    [
      `echo '${PUSHING}' > $'scripts/test.sh'; sh scripts/test.sh`,
      `echo '${PUSHING}' > scripts/$'\\x74'est.sh; sh scripts/test.sh`,
      `echo '${PUSHING}' > scripts/$'\\164'est.sh; sh scripts/test.sh`,
      `echo '${PUSHING}' > scripts/$'\\u0074'est.sh; sh scripts/test.sh`,
      `echo '${PUSHING}' > $"scripts/test.sh"; sh scripts/test.sh`,
    ],
    work,
    PUSH,
  )
  asks([`echo '${PUSHING}' > scripts/$'\\cT'est.sh; sh scripts/test.sh`], work, UNREADABLE)
  free(
    [
      `IFS=$'\\n'; for f in $(git ls-files '*.ts'); do echo "$f"; done`,
      `grep -rn $'\\t' src | head -5`,
      `echo '${PUSHING}' > scripts/"$f"x.sh; sh scripts/test.sh`,
      `echo $$'x' > /dev/null; sh scripts/test.sh`,
    ],
    work,
  )
})

test("the reader of sh keeps where a name ends at quotes, and the text of $'…'", () => {
  const words = (text: string) => callsIn(text).map((call) => call.words)
  expect(words(`cat a/"$f"b $f'c' $f\\d "$f""e" "$f"/g "$f".h $f$'i'`)).toEqual([
    // biome-ignore lint/suspicious/noTemplateCurlyInString: variables of the shell, which stay
    ['cat', 'a/${f}b', '${f}c', '${f}d', '${f}e', '$f/g', '$f.h', '${f}i'],
  ])
  expect(words(`echo $'a\\tb' $'\\x74\\101\\u00e9\\'' $"x" $$'y' $'\\cA' $'a\\0b'`)).toEqual([
    ['echo', 'a\tb', "tAé'", 'x', '$$y', '$()', '$()'],
  ])
})

test('in the worktree of a task, git pull and git stash before npm test are free, as on b7426ee1', () => {
  const origin = temporaryFolder()
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', origin], { stdio: 'pipe' })
  const main = temporaryRepository()
  const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, ...args], { stdio: 'pipe' })
  write(main, { 'package.json': JSON.stringify({ scripts: { test: 'vitest run' } }) })
  git(main, 'add', '-A')
  git(main, 'commit', '--quiet', '-m', 'Package')
  git(main, 'remote', 'add', 'origin', origin)
  git(main, 'push', '--quiet', '-u', 'origin', 'main')
  // A worktree, like those of the tasks, whose .git is a file that names its folder in the repository.
  const task = join(temporaryFolder(), 'task')
  git(main, 'worktree', 'add', '--quiet', '-b', 'task', task)
  git(task, 'branch', '--quiet', '--set-upstream-to=origin/main')
  free(['git pull --ff-only && npm test', 'git stash && npm test && git stash pop', 'npm test'], task)
  expect(forReadOnlyTurns('git status && git diff', task)).toBe(true)
})

test('what coproc runs reads what the line writes to it later', () => {
  const work = temporaryFolder()
  asks(
    [
      `coproc sh; echo '${PUSHING}' >&"\${COPROC[1]}"`,
      `coproc bash -s; printf '%s\\n' '${PUSHING}' >&"\${COPROC[1]}"`,
      `coproc w { cd /tmp; sh; }; echo '${PUSHING}' >&"\${w[1]}"`,
      `coproc (sh); echo '${PUSHING}' >&3`,
    ],
    work,
    UNREADABLE,
  )
  free(['coproc git status', 'echo hi >&2'], work)
})

test('an archive tool that only lists, and what runs after git in a line, ask nothing of the hooks of git', () => {
  // The review of 9b42fc4 (2): unzip -l anywhere in a line with git was asked as a script that Vecdo cannot read, also
  // after git, which ran its hooks before; nine hooks asked nine times.
  const repository = temporaryRepository()
  const lines = [
    'git pull --ff-only && unzip -l tmp/x.zip && docker ps',
    'git branch -a; unzip -l tmp/x.zip',
    'tar -czf tmp/src.tgz src && git pull --ff-only && unzip -l tmp/x.zip',
    'git fetch; unzip -l x.zip',
    'git branch; unzip -l x.zip',
    'git branch -a; tar -xf x.tar',
    'git pull --ff-only; unzip -l x.zip -d out',
    'git pull --ff-only; unzip -l x.zip',
    // Free before too.
    'git status; unzip -l x.zip',
    'git log; unzip -l x.zip',
    'git branch -a; zipinfo x.zip',
    'git branch -a; tar -tf x.tar',
    // Each way of unzip that only shows, also before git, and -d with its folder in the same word.
    'unzip -v x.zip; git commit -am x',
    'unzip -t x.zip && git commit -am x',
    'unzip -Z x.zip; git commit -am x',
    'unzip -qz x.zip; git commit -am x',
    'unzip -p x.zip a.txt > b.txt; git commit -am x',
    'unzip -d out -l x.zip; git commit -am x',
    'git commit -am x; unzip -o x.zip -d .git/hooks',
    'git commit -am x 2>&1; unzip -o x.zip',
  ]
  free(lines, repository)
  for (const line of lines) expect(forReadOnlyTurns(line, repository), line).toBe(true)
  // Before git, or where Vecdo cannot tell that it runs after: in a loop, a function, at the same time, in the
  // background or inside a word; and unzip that writes, also with -d in the same word or -l after the archive.
  const before = [
    'unzip x.zip && git commit -am x',
    'unzip -o x.zip; git commit -am x',
    'unzip -o x.zip; cd out && git commit -am x',
    'unzip x.zip -l; git commit -am x',
    'for i in 1 2; do git commit -am x; unzip -o x.zip; done',
    'while true; do git commit -am x; unzip -o x.zip; done',
    'f() { git commit -am x; }; unzip -o x.zip; f',
    'git commit -am x & unzip -o x.zip',
    'git commit -am x | unzip -o x.zip',
    'nohup git commit -am x; unzip -o x.zip',
    'sudo -b git commit -am x; unzip -o x.zip',
    'git commit -m "$(unzip -o x.zip)"',
  ]
  asks(before, repository, UNREADABLE)
  // Each hook that Vecdo cannot read is asked once.
  expect(
    concerns('git pull --ff-only; unzip -o x.zip; git pull --ff-only', repository).filter((one) => !one.told),
  ).toEqual([expect.objectContaining({ title: UNREADABLE })])
})

test('a long line takes as much work as on main, the same on every computer', () => {
  // The review of 9b42fc4 (1): every command took ten times as long, also the short line that the test of time counts
  // in, so that it did not see it. The work of each line counted, how often Vecdo looked something up and how often it
  // found what a call writes: each far below what 9b42fc4 took, like 387,892 and 81,810 of the 2 KB line, and above
  // what it takes now, 10,024 and 2,154, with room for the folders of other computers.
  const work = temporaryFolder()
  write(work, {
    'package.json': JSON.stringify({ scripts: { test: './scripts/test.sh', build: 'tsc -p .' } }),
    'scripts/test.sh': '#!/bin/sh\necho test\n',
    'src/a.ts': 'export {}\n',
  })
  const steps = Array.from({ length: 60 }, (_, n) =>
    n % 6 === 0 ? `./scripts/test.sh >> log${n}.txt 2>&1` : `npm run build > out${n}.txt 2>&1`,
  ).join(' && ')
  const lines: [string, { looks: number; writes: number }][] = [
    [steps, { looks: 40_000, writes: 10_000 }],
    [`${'echo x > out.txt; '.repeat(500)}${'sh scripts/test.sh; '.repeat(100)}`, { looks: 20_000, writes: 5_000 }],
    ['git status; '.repeat(5000), { looks: 70_000, writes: 1_000 }],
    [
      `${'for f in src/*.ts; do sed -i "" s/a/b/ "$f"; done; '.repeat(1200)}./scripts/test.sh`,
      { looks: 50_000, writes: 10_000 },
    ],
    [`${'o=$(mktemp); echo x > "$o"; '.repeat(1000)}./scripts/test.sh`, { looks: 35_000, writes: 8_000 }],
  ]
  for (const [line, most] of lines) {
    for (const reviewer of [false, true]) {
      Object.assign(judgingWork, { looks: 0, found: 0, writes: 0 })
      if (reviewer) expect(forReadOnlyTurns(line, work), line.slice(0, 40)).toBe(true)
      else expect(concerns(line, work), line.slice(0, 40)).toEqual([])
      // A reviewer reads the line twice, for its concerns and for other computers.
      const times = reviewer ? 2 : 1
      expect(judgingWork.looks, line.slice(0, 40)).toBeLessThan(most.looks * times)
      expect(judgingWork.writes, line.slice(0, 40)).toBeLessThan(most.writes * times)
    }
  }
})

test('git is asked about the index once for each folder, also of one with the letters of a glob in its name', () => {
  // The review of 9b42fc4: every git stash or git switch before npm asked git about package.json and again about .npmrc.
  const repository = temporaryRepository()
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' })
  write(repository, {
    'package.json': JSON.stringify({ scripts: { test: 'vitest run' } }),
    '.npmrc': 'save-exact=true\n',
    'a[b]c/run.sh': 'echo run\n',
    // What a[b]c/* names as a glob.
    'abc/run.sh': 'echo run\n',
  })
  git('add', '-A')
  git('-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-qm', 'x')
  const staged = vi.spyOn(gitObjects, 'staged')
  expect(titles('git stash && npm test', repository)).toEqual([])
  expect(staged.mock.calls.map(([, folder]) => folder)).toEqual([''])
  staged.mockRestore()
  free(['git stash && npm test', "git stash && sh 'a[b]c/run.sh'"], repository)
  // Another one in the index, which git checkout -- puts on the disk, and none of abc.
  write(repository, { 'a[b]c/run.sh': `${PUSHING}\n` })
  git('add', 'a[b]c/run.sh')
  write(repository, { 'a[b]c/run.sh': 'echo run\n' })
  asks(["git checkout -- 'a[b]c/run.sh' && sh 'a[b]c/run.sh'"], repository, UNREADABLE)
})
