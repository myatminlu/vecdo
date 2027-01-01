import { describe, expect, test } from 'vitest'
import { moreIn } from '../src/full-permission-lines.ts'
import { startedBy } from '../src/line-starts.ts'
import { concernsOf } from '../src/policy.ts'
import { programOf } from '../src/shell.ts'
import { behindPerl } from '../src/shell-words.ts'

// A program that only gives another one some time, a lock, a priority or a name of its own changes nothing of what runs:
// the command behind it counts as if it stood alone in the line.

const FOLDER = '/srv/work/shop'
const titles = (line: string) => concernsOf(line, FOLDER, FOLDER, 0, 'full').map(({ title }) => title)
const more = (line: string) => moreIn(line, { folders: [FOLDER], folder: FOLDER, held: false }, 'sh')

/** What starts the command that is put in behind it. */
const WRAPPERS: readonly ((command: string) => string)[] = [
  (command) => `perl -e 'alarm 60; exec @ARGV' ${command}`,
  (command) => `perl -e 'alarm shift; exec @ARGV' 60 ${command}`,
  (command) => `perl -e 'alarm(shift @ARGV); exec(@ARGV)' 60 ${command}`,
  (command) => `perl -e 'alarm 60; exec {$ARGV[0]} @ARGV' -- ${command}`,
  (command) => `/usr/bin/perl -E 'alarm 60; exec @ARGV;' ${command}`,
  (command) => `lockf -k /tmp/a.lock ${command}`,
  (command) => `lockf -s -t 0 /tmp/a.lock ${command}`,
  (command) => `lockf -kt5 /tmp/a.lock ${command}`,
  (command) => `taskpolicy -b ${command}`,
  (command) => `taskpolicy -c utility ${command}`,
  (command) => `arch -arm64 ${command}`,
  (command) => `arch -arch x86_64 ${command}`,
  (command) => `arch -e A=1 -x86_64 ${command}`,
  (command) => `sandbox-exec -p '(version 1)(allow default)' ${command}`,
  (command) => `sandbox-exec -f a.sb -D X=1 ${command}`,
  (command) => `gtimeout 60 ${command}`,
  (command) => `gtimeout --signal=KILL -k 5 60 ${command}`,
  (command) => `gnice -n 10 ${command}`,
  (command) => `gnohup ${command}`,
  (command) => `gstdbuf -oL ${command}`,
  (command) => `genv -i A=1 ${command}`,
  (command) => `gtime -p ${command}`,
  (command) => `echo x | gxargs -n 1 ${command}`,
  (command) => `nice -n 10 perl -e 'alarm 60; exec @ARGV' gtimeout 60 ${command}`,
  (command) => `A=1 lockf -k /tmp/a.lock perl -e 'alarm 60; exec @ARGV' ${command}`,
]

describe('the command behind a program that only starts it', () => {
  test('a variable that arch gives it counts like one before it', () => {
    for (const [variable, command] of [
      ['GIT_EXTERNAL_DIFF=./x.sh', 'git diff'],
      ['GIT_SSH_COMMAND=./x.sh', 'git fetch'],
      ['GIT_CONFIG_GLOBAL=./x', 'git fetch'],
    ]) {
      const before = titles(`${variable} ${command}`)
      expect(before, variable).not.toEqual([])
      expect(titles(`arch -arm64 -e ${variable} ${command}`), variable).toEqual(before)
    }
    expect(titles('arch -arm64 -e A=1 git fetch')).toEqual([])
  })

  test('one that is asked is asked behind it as well, by the same words', () => {
    for (const command of [
      'git push origin main',
      'git push --force origin main',
      'gh pr merge 12 --merge',
      'npm publish',
      'rm -rf /srv/other',
      'git update-ref -d refs/heads/old',
      'ssh prod systemctl restart shop',
    ]) {
      const alone = titles(command)
      expect(alone, command).not.toEqual([])
      for (const wrap of WRAPPERS) expect(titles(wrap(command)), wrap(command)).toEqual(expect.arrayContaining(alone))
    }
  })

  test('one that needs nobody needs nobody behind it', () => {
    for (const command of ['pnpm exec vitest run a.test.ts', 'git log -3', 'git push origin vecdo/x', 'node a.mjs'])
      for (const wrap of WRAPPERS) expect(titles(wrap(command)), wrap(command)).toEqual(titles(command))
  })

  test('what only full permission looks for counts behind it too', () => {
    for (const command of ['flyctl apps destroy shop', 'stripe refunds create --charge ch_1']) {
      expect(titles(command), command).toEqual([])
      expect(more(command), command).not.toEqual([])
      for (const wrap of WRAPPERS) expect(more(wrap(command)), wrap(command)).not.toEqual([])
    }
  })

  test('one word alone perl gives a shell, as a line', () => {
    expect(titles("perl -e 'alarm 60; exec @ARGV' 'git push origin main; date'")).toContain('Push to the server?')
    expect(titles("perl -e 'alarm shift; exec @ARGV' 60 'git push origin main'")).toContain('Push to the server?')
    expect(titles("perl -e 'alarm 60; exec @ARGV' 'git log -3'")).toEqual([])
  })

  test('any other code of perl counts as code, whatever stands behind it', () => {
    for (const code of [
      'exec "git", "push", @ARGV',
      'alarm 60; exec "ssh", @ARGV',
      'alarm 60; exec @ARGV; system "date"',
      'alarm 60; exec reverse @ARGV',
      'alarm $x; exec @ARGV',
      'system(@ARGV)',
      '$SIG{ALRM} = sub { kill 9, $pid }; alarm 60; exec @ARGV',
    ])
      expect(behindPerl(['perl', '-e', code, 'git', 'log']), code).toBe(0)
    expect(behindPerl(['perl', '-e', 'alarm 60; exec @ARGV', '-MNet::SSH', 'git', 'log'])).toBe(0)
    expect(behindPerl(['perl', '-ne', 'alarm 60; exec @ARGV', 'git', 'log'])).toBe(0)
    expect(behindPerl(['perl', '-e', 'alarm 60; exec @ARGV'])).toBe(0)
    expect(behindPerl(['python3', '-e', 'alarm 60; exec @ARGV', 'git'])).toBe(0)
    expect(behindPerl(['perl', '-e', 'alarm 60; exec @ARGV', 'git', 'log'])).toBe(3)
    expect(behindPerl(['perl', '-e', 'alarm shift; exec @ARGV', '60', 'git', 'log'])).toBe(4)
    expect(behindPerl(['nice', 'perl', '-e', 'alarm 60; exec @ARGV', '--', 'git'], 1)).toBe(5)
  })

  test('the file that a lock is on is no command, and a program of a folder keeps its own name', () => {
    expect(startedBy(['lockf', '-k', 'git', 'date'])?.words).toEqual(['date'])
    expect(startedBy(['lockf', '-skt', '5', 'git'])?.words).toEqual([])
    expect(startedBy(['sandbox-exec', '-p', 'git', '-DA=1', 'date'])?.words).toEqual(['date'])
    expect(startedBy(['arch', '-arch', 'arm64', '-e', 'A=git', 'date'])?.words).toEqual(['date'])
    expect(startedBy(['taskpolicy', '-b', '-c', 'utility', 'date'])?.words).toEqual(['date'])
    expect(startedBy(['perl', '-e', 'alarm 60; exec @ARGV', 'node', 'a.mjs'])?.words).toEqual(['node', 'a.mjs'])
    for (const [name, is] of [
      ['gtimeout', 'timeout'],
      ['/opt/homebrew/bin/gfind', 'find'],
      ['grm', 'rm'],
      ['gsed', 'gsed'],
      ['gawk', 'gawk'],
      ['git', 'git'],
      ['gh', 'gh'],
      ['go', 'go'],
      ['gcc', 'gcc'],
      ['gradle', 'gradle'],
      ['g', 'g'],
    ])
      expect(programOf(name ?? ''), name).toBe(is)
  })
})

test('the programs of GNU by their names of Homebrew delete like those without a g', () => {
  for (const command of [
    'rm -rf /srv/other',
    'find /srv/other -name a -delete',
    'shred -u /srv/other/a',
    'unlink /srv/other/a',
  ])
    expect(titles(`g${command}`), command).toEqual(titles(command))
  expect(titles('grm -rf /srv/other')).not.toEqual([])
  expect(titles('grm -rf dist')).toEqual(titles('rm -rf dist'))
})
