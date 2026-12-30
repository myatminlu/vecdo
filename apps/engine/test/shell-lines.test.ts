import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { concernsOf } from '../src/policy.ts'
import { callsIn, shellRuns } from '../src/shell.ts'
import { temporaryFolder } from './helpers.ts'

// Where the shell runs a command that a line seems to only write, as the owner asked on 2026-12-29 to look at each way
// in which a line that only reads hides one that does not: `git push origin main` stands for what is asked.

const PUSH = 'git push origin main'
let folder = ''
beforeEach(() => {
  folder = temporaryFolder()
})
const titles = (line: string) => [
  ...new Set(concernsOf(line, folder, undefined, 0, false).map(({ category, title }) => `${category}: ${title}`)),
]

test('a command that the shell runs is found, whatever stands around it', () => {
  for (const line of [
    // A heredoc ends where the shell ends it: at its word as it is written, without tabs only after <<-.
    `cat <<EO\\F\nEO\nEOF\n${PUSH}`,
    `cat <<$E\n'\n$E\n${PUSH}\n'`,
    // A letter that only looks like a space is part of that word.
    `cat <<\u00a0EOF\n\u00a0EOF\n${PUSH}\nEOF`,
    `cat <<-EOF\n  EOF\n'\n\tEOF\n${PUSH}\n#'`,
    `cat <<'EOF' | grep x\nit's\nEOF\n${PUSH}`,
    // Without its end it hides nothing.
    `cat <<EOF\n${PUSH}`,
    // And without quotes around its word, the shell runs what stands in it.
    `cat <<EOF\n$(${PUSH})\nEOF`,
    `cat <<EOF\n\`${PUSH}\`\nEOF`,
    `cat <<EOF\n\${x:-$(${PUSH})}\nEOF`,
    // << of arithmetic is no heredoc.
    `(( y = 1 << 2 ))\n${PUSH}`,
    // A # in the middle of a word begins no comment, also after a letter that only looks like a space.
    `ls a# ; ${PUSH}`,
    `echo a\u00a0# ; ${PUSH}`,
    `echo a\u2003# ; ${PUSH}`,
    // Backticks in backticks, in quotes, and behind text in quotes.
    `X=\`echo \\\`${PUSH}\\\`\``,
    `echo "\`echo "'"\`"; ${PUSH}; echo "'"`,
    `echo "it\`s"; ${PUSH}`,
    // What zsh runs for a file.
    `echo =(${PUSH})`,
    // A shell with other options before its -c.
    `bash -euo pipefail -c '${PUSH}'`,
    `bash -o errexit -c '${PUSH}'`,
  ])
    expect(titles(line), line).toContain('push: Push to the server?')
})

test('what no reader of Vecdo follows is asked', () => {
  // ksh, and bash since 5.3, run what stands in these braces.
  for (const line of [`echo \${ ${PUSH}; }`, `echo "\${ ${PUSH}; }"`, `echo \${| ${PUSH}; }`])
    expect(titles(line), line).toEqual(['data: Run this? Vecdo could not read it first.'])
})

test('a text in quotes is one, and a shell with its line in the words is read', () => {
  for (const line of [
    `echo '${PUSH}'`,
    `cat <<'EOF'\n$(${PUSH})\nEOF`,
    `echo a # ; ${PUSH}`,
    "bash -euo pipefail -c 'git status'",
    'cat <<EOF\ncosts \\$(5) and \\`x\\`\nEOF',
  ])
    expect(titles(line), line).toEqual([])
  expect(shellRuns(['-euo', 'pipefail', '-c', 'ls'])).toEqual({ line: 'ls' })
  expect(shellRuns(['-c', '-x', 'ls'])).toEqual({ line: 'ls' })
  expect(shellRuns(['-s', '--', 'a'])).toBe('input')
  expect(shellRuns(['x.sh', '-c'])).toEqual({ file: 'x.sh' })
})

test('each call of a group knows the others that read the same text', () => {
  const [head, sh] = callsIn("{ head -1; sh; } <<'EOF'\nls\nEOF")
  expect(head?.shares).toEqual([sh])
  expect(sh?.shares).toEqual([head])
  // So a shell that reads what is left of it runs what nobody can tell, which may begin at each line: here the second one
  // as a command, that all of it only has in quotes. It is asked every time, and says what it shows.
  const asked = (line: string) =>
    concernsOf(line, folder, undefined, 0, false).map(({ category, title, unread, still }) => [
      `${category}: ${title}`,
      unread === true,
      (still?.says ?? []).map((one) => one.title),
    ])
  expect(asked("{ head -1; sh; } <<'EOF'\necho '\ngit push origin main\n'\nEOF")).toEqual([
    ['data: Run a script that Vecdo cannot read first?', false, ['Push to the server?']],
  ])
  // What all of it says counts as before, whoever reads some of it.
  for (const line of [
    "{ head -1 >/dev/null; sh; } <<'EOF'\nls\ngit push origin main\nEOF",
    "{ read a; bash -s; } <<'EOF'\nls\ngit push origin main\nEOF",
    "(cat | head -1; bash) <<< 'git push origin main'",
  ])
    expect(titles(line), line).toEqual([
      'push: Push to the server?',
      'data: Run a script that Vecdo cannot read first?',
    ])
  // The pattern of a case and the end of a loop read nothing.
  for (const line of [
    "for a in 1; do case x in *) sh;; esac; done <<< 'git push origin main'",
    "case x in *) sh;; esac <<< 'git push origin main'",
  ])
    expect(titles(line), line).toEqual(['push: Push to the server?'])
  // Where nothing in it is asked, it only counts as not read.
  expect(asked("{ read a; sh; } <<'EOF'\nx\nls\nEOF")).toEqual([
    ['data: Run a script that Vecdo cannot read first?', true, []],
  ])
})

test('a function gets its words, and what it runs of them is judged', () => {
  const run = 'run() { n=$1; shift; "$@" > "$n.txt"; }; '
  // As the owner found on 2026-12-28: these were asked as "Its scripts call more scripts than Vecdo reads".
  for (const line of [
    `${run}run a node -v; run b npm -v`,
    `${run}run a ls -la`,
    'A=\'{a,b}\'; echo "$A"',
    'R=\'^(a|b)$\'; ls | grep -vE "$R"',
  ])
    expect(
      concernsOf(line, folder, undefined, 0, false).filter(({ unread }) => !unread),
      line,
    ).toEqual([])
  for (const [line, title] of [
    [`run ${PUSH}`, 'push: Push to the server?'],
    ['run a rm -rf ~/Documents', 'data: Delete files?'],
    ['run a ssh shop-1 rm -rf /srv', 'data: Delete data on shop-1?'],
    ['run a vercel deploy --prod', 'deploy: Deploy?'],
  ] as const) {
    const [first] = concernsOf(`${run}${line}`, folder, undefined, 0, 'full')
    const says = first?.still?.says ?? []
    const found = concernsOf(`${run}${line}`, folder, undefined, 0, 'full')
    expect(
      [...found, ...says].map(({ category, title }) => `${category}: ${title}`),
      line,
    ).toContain(title)
    // Asked every time, also where Vecdo runs what it only cannot read.
    expect(
      found.every(({ unread }) => !unread),
      line,
    ).toBe(true)
  }
  // Many calls of one are no line with too many texts, which is asked every time.
  const shots = Array.from({ length: 15 }, (_, n) => `run shot-${n} ./shot "$OUT/${n}" ${n} a.html`).join('; ')
  expect(concernsOf(`${run}${shots}`, folder, undefined, 0, false).every(({ unread }) => unread)).toBe(true)
  // And a command that comes from one of them is asked as one that nobody can tell.
  expect(concernsOf(`${run}run push git $n origin main`, folder, undefined, 0, false)).toMatchObject([
    { title: 'Run a script that Vecdo cannot read first?', still: { says: null } },
  ])
})

test('a sign in the braces of a variable that cuts its value ends no command', () => {
  for (const line of [
    // What stands before or after a | or a ;, as a list of names and numbers is read.
    `l='1|a'; id=\${l%%|*}; echo "$id"`,
    `look() { for l in $(gh api "repos/$1" --jq '.[]'); do id=\${l%%|*}; echo "$id \${l#*|}"; done; }; look a/b`,
    `while IFS= read -r l; do n=\${l%%|*}; u=\${l##*|}; echo "$n $u"; done < list.txt`,
    `x=\${l%%;*}; y=\${l##*;}; z=\${l%%&*}; echo "$x$y$z"`,
    `x=\${l%% | *}; y=\${l##* > }; z=\${l%%<<*}; echo "$x$y$z"`,
    `echo \${l%%|*} \${l#*;}`,
  ])
    expect(titles(line), line).toEqual([])
  for (const line of [
    // The braces end there, or are none: a $ before them is the number of the shell, and a \\ makes them text.
    `x=\${l%%|*}; ${PUSH}`,
    `x=\${l%%|*} | ${PUSH}`,
    `echo \${l%%|*} && ${PUSH}`,
    `echo $\${l%%|${PUSH}}`,
    `echo \\\${l%%|${PUSH}}`,
    `x=\${l%%;$(${PUSH})}`,
    `x=\${l%%|\`${PUSH}\`}`,
    `x=\${l%%|*\n${PUSH}`,
  ])
    expect(titles(line), line).toContain('push: Push to the server?')
  // The part of a value that is a program, or a line of a shell, is one that Vecdo cannot tell.
  for (const line of [`x='${PUSH}|a'; \${x%%|*}`, `x='${PUSH}|a'; sh -c "\${x%%|*}"`, `x='${PUSH};'; eval \${x%%;*}`])
    expect(titles(line), line).not.toEqual([])
})

test('the file that a line only writes is no script that it runs, also when what it wrote the last time is there', () => {
  mkdirSync(join(folder, 'out'))
  // What tests and tools print looks like commands here and there, like at of a stack trace.
  for (const name of ['test.log', 'deploy.sh', 'test'])
    writeFileSync(
      join(folder, 'out', name),
      `> npm test\n    at Socket.emit (net.js:1)\n${PUSH}\nrm -rf /\nkubectl apply -f x\n`,
    )
  for (const file of ['out/test.log', './out/deploy.sh', 'out/test', '"$PWD/out/test.log"']) {
    for (const line of [
      `(npm test) > ${file} 2>&1; tail -3 ${file}`,
      `(time npm test) >> ${file}`,
      `(npm test; npm run lint) &> ${file}`,
      `(npm test) 2> ${file}`,
      `{ npm test; } > ${file}`,
      `( ( npm test ) ) > ${file}`,
      `> ${file}`,
      `>> ${file} 2>&1`,
      `: > ${file}; npm test >> ${file}`,
      `if npm test; then echo ok; fi > ${file}`,
    ]) {
      expect(titles(line), line).toEqual([])
    }
  }
  expect(callsIn('(ls a) > b').map(({ words }) => words)).toEqual([
    ['ls', 'a'],
    [':', 'b'],
  ])

  // What it writes counts where the line runs it, or keeps it for later.
  for (const line of [
    `(echo '${PUSH}') > out/new.sh; sh out/new.sh`,
    `(echo '#!/bin/sh'; echo '${PUSH}') > out/new.sh && chmod +x out/new.sh && ./out/new.sh`,
    `(echo '${PUSH}') > out/test.log; bash out/test.log`,
    `(ls) > out/test.log; bash out/deploy.sh`,
    `./out/deploy.sh > out/test.log`,
    `(./out/deploy.sh) > out/test.log`,
    `(${PUSH}) > out/test.log`,
    `> out/test.log ${PUSH}`,
  ]) {
    expect(titles(line), line).not.toEqual([])
  }
})

test('a text that stands in the line hides the command of a program no more than the line itself', () => {
  const hides = [
    'git "$@"',
    'git $* --all',
    'git "$1" origin main',
    'git $X origin main',
    'git $(echo push) origin main',
    'npm "$@"',
    '$X push origin main',
  ]
  const isHidden = (line: string) =>
    expect([line, concernsOf(line, folder, undefined, 0, false)]).toEqual([
      line,
      expect.arrayContaining([expect.objectContaining({ title: 'Run a script that Vecdo cannot read first?' })]),
    ])
  for (const text of hides)
    for (const line of [
      text,
      `bash -c '${text}' _ push origin main`,
      `eval '${text}'`,
      `bash <<'E'\n${text}\nE`,
      `sh -c "sh -c '${text.replace(/[$"]/g, '\\\\$&')}' _ push"`,
      `f() { ${text}; }; f push origin main`,
      `bash -c 'f() { ${text}; }; f push origin main'`,
      // A function that eval makes, also with the name of a program that only prints.
      `eval 'ls() { ${text}; }'; ls push origin main`,
      `. <(echo 'ls() { ${text}; }'); ls push origin main`,
    ]) {
      isHidden(line)
      // Asked every time, also where Vecdo runs what it only cannot read.
      expect([line, concernsOf(line, folder, undefined, 0, false).filter(({ unread }) => unread)]).toEqual([line, []])
    }
  // By the values that the text gives it, it is that command, and what is known says nothing more.
  expect(titles("sh -c 'X=push; git $X origin main'")).toEqual(['push: Push to the server?'])
  for (const line of [
    "bash <<'E'\nfor c in status log; do git $c; done\nE",
    'bash -c \'PY=$(command -v python3); "$PY" --version\'',
    'bash -c \'cd "$1" && git status\' _ pages',
  ])
    expect([line, titles(line)]).toEqual([line, []])
  // In a file of its own a program is often named so, and nothing says that the file hides something.
  mkdirSync(join(folder, 'bin'), { recursive: true })
  writeFileSync(join(folder, 'bin/run.sh'), '"$PYTHON" -m pytest "$@"\ngit "$@"\n')
  expect(concernsOf('sh bin/run.sh status', folder, undefined, 0, false).filter(({ unread }) => !unread)).toEqual([])
})

test('which is itself, but where a text of the line may make it another one', () => {
  expect(titles('$(which node) push origin main')).toEqual([])
  for (const line of [
    'which() { echo git; }; $(which node) push origin main',
    "eval 'which() { echo git; }'; $(which node) push origin main",
  ])
    expect([line, titles(line)]).toEqual([line, ['data: Run a script that Vecdo cannot read first?']])
})

test('what a text or a script runs of the words that it gets is judged as that command', () => {
  const files = {
    'wrap.sh': '#!/bin/sh\nset -e\nexec "$@"\n',
    'eval.sh': '#!/bin/sh\neval "$*"\n',
    'rest.sh': '#!/bin/sh\nname="$1"; shift\necho "$name"\n"$@"\n',
    'git.sh': '#!/bin/sh\ngit "$@"\n',
    'log.sh': '#!/bin/sh\necho "$@" >> log.txt\n',
  }
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text, { mode: 0o755 })
  /** Each way to hand these words on. A file of its own has the function of `run.sh` and gives it the words itself. */
  const ways = (words: string) => {
    writeFileSync(join(folder, 'run.sh'), `run() { echo "+ $*"; "$@"; }\nrun ${words}\n`)
    return [
      `sh -c '"$@"' _ ${words}`,
      `sh -c 'exec "$@"' sh ${words}`,
      `zsh -c 'time "$@"' _ ${words}`,
      `bash -c 'shift; "$@"' _ x ${words}`,
      `bash <<'E'\nf() { "$@"; }\nf ${words}\nE`,
      `bash -s -- ${words} <<'E'\n"$@"\nE`,
      `f() { "$@"; }; f ${words}`,
      `eval 'f() { "$@"; }'; f ${words}`,
      `set -- ${words}; "$@"`,
      `bash <<'E'\nset -- ${words}\n"$@"\nE`,
      `sh wrap.sh ${words}`,
      `./wrap.sh ${words}`,
      `. ./wrap.sh ${words}`,
      `sh eval.sh ${words}`,
      `sh rest.sh x ${words}`,
      'sh run.sh',
    ]
  }
  const saidOf = (line: string) => {
    const found = concernsOf(line, folder, undefined, 0, 'full')
    const all = [...found, ...found.flatMap(({ still }) => still?.says ?? [])]
    return {
      says: [...new Set(all.map(({ title }) => title))],
      isAsked: found.some(({ unread, told }) => !unread && !told),
    }
  }
  for (const [words, title] of [
    ['rm -rf ~/Documents', 'Delete files?'],
    [PUSH, 'Push to the server?'],
    ['psql -h db.example.com -c "drop table users"', 'Delete database data?'],
    ['ssh shop-1 rm -rf /srv', 'Delete data on shop-1?'],
    ['vercel deploy --prod', 'Deploy?'],
  ] as const)
    for (const line of ways(words))
      expect([words, line, saidOf(line)]).toEqual([
        words,
        line,
        { says: expect.arrayContaining([title]), isAsked: true },
      ])
  // Nothing is asked about where the words only look or build, and no longer as "more scripts than Vecdo reads".
  for (const words of ['ls -la', 'node -v', 'curl -s http://localhost:3000/health'])
    for (const line of ways(words)) expect([line, saidOf(line).isAsked]).toEqual([line, false])
  // The words after the program or the command of it, and behind xargs also those that nobody can read first.
  expect(saidOf('sh git.sh push origin main').says).toContain('Push to the server?')
  expect(saidOf('sh git.sh status')).toEqual({ says: [], isAsked: false })
  expect(saidOf('sh log.sh rm -rf ~/Documents')).toEqual({ says: [], isAsked: false })
  expect(saidOf('ls | xargs sh -c \'"$@"\' _ rm -rf').says).toContain('Delete files?')
  expect(saidOf('ls ~ | xargs sh wrap.sh rm -rf').says).toContain('Delete files?')
})

test('a program that nobody can tell hides nothing else in the text of a shell', () => {
  const texts = (command: string) => [
    `bash <<'E'\n$X foo\n${command}\nE`,
    `bash <<'E'\n"$TOOL" foo; ${command}\nE`,
    `bash <<< '$X foo; ${command}'`,
    `cat <<'E' | bash\n$X foo\n${command}\nE`,
    `bash -c '$X foo; ${command}'`,
  ]
  for (const [command, title] of [
    [PUSH, 'push: Push to the server?'],
    ['psql -h db.example.com -f drop.sql', 'data: Change a database elsewhere?'],
    ['ssh shop-1 rm -rf /srv', 'data: Delete data on shop-1?'],
  ] as const)
    for (const line of texts(command)) expect([line, titles(line)]).toEqual([line, expect.arrayContaining([title])])
})
