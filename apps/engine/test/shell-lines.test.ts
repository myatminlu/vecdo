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
