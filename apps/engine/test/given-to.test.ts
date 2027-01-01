import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { concernsOf } from '../src/policy.ts'

// run.sh is not there, so nobody can read it: it may run each text of the line that reaches it, and no other.

const folder = realpathSync(mkdtempSync(join(tmpdir(), 'vecdo-given-to-')))
const PUSH = 'git push origin main'

/** What is asked of a line besides that Vecdo cannot read all of it. */
const askedOf = (line: string): string[] =>
  concernsOf(line, folder, folder, 0, 'full').flatMap(({ title, unread }) => (unread ? [] : [title]))

/** Those of the lines in which the text counts as what run.sh may do, and those in which nothing does. */
function sorted(lines: readonly string[]): { counts: string[]; free: string[] } {
  const counts = lines.filter((line) => askedOf(line).length > 0)
  return { counts, free: lines.filter((line) => !counts.includes(line)) }
}

const reaches = (lines: readonly string[]) => expect(sorted(lines)).toEqual({ counts: lines, free: [] })
const reachesNothing = (lines: readonly string[]) => expect(sorted(lines)).toEqual({ counts: [], free: lines })

test('a text counts when a script that nobody can read gets it as a word or through a variable', () => {
  reaches([
    `sh run.sh "${PUSH}"`,
    `CMD="${PUSH}" sh run.sh`,
    `CMD="${PUSH}"; sh run.sh "$CMD"`,
    `CMD="${PUSH}"; sh run.sh`,
    `export CMD="${PUSH}"; sh run.sh`,
    `CMD="${PUSH}"; export CMD; sh run.sh`,
    `declare -x CMD="${PUSH}"; sh run.sh`,
    `set -a; CMD="${PUSH}"; sh run.sh`,
    `env CMD="${PUSH}" sh run.sh`,
    `A=("${PUSH}" b); sh run.sh "\${A[0]}"`,
    `A=("${PUSH}"); sh run.sh`,
    `set -- "${PUSH}"; sh run.sh "$1"`,
    `printf -v C '${PUSH}'; sh run.sh "$C"`,
    `: "\${C:=${PUSH}}"; sh run.sh "$C"`,
    `for c in "${PUSH}" x; do sh run.sh "$c"; done`,
    `while read -r c; do sh run.sh "$c"; done <<E\nx\n${PUSH}\nE`,
    `mapfile -t A < <(echo "${PUSH}"); sh run.sh "\${A[0]}"`,
    `find . -name x -exec sh run.sh "${PUSH}" \\;`,
  ])
})

test('a text counts when a function of the line hands it on, however that is called', () => {
  reaches([
    `f() { sh run.sh "$1"; }; f "${PUSH}"`,
    `function f { sh run.sh "$1"; }; f "${PUSH}"`,
    `function f() { sh run.sh "$@"; }; f "${PUSH}"`,
    `f() { sh run.sh "$*"; }; f "${PUSH}"`,
    `f() { sh run.sh "\${1}"; }; f "${PUSH}"`,
    `f() { sh run.sh "\${@:2}"; }; f x "${PUSH}"`,
    `f() { sh run.sh "\${!#}"; }; f x "${PUSH}"`,
    `f() { local c="$1"; sh run.sh "$c"; }; f "${PUSH}"`,
    `f() { shift; sh run.sh "$@"; }; f x "${PUSH}"`,
    `f() { for c; do sh run.sh "$c"; done; }; f "${PUSH}"`,
    `f() { eval 'sh run.sh "$1"'; }; f "${PUSH}"`,
    `f() { sh run.sh; }; CMD="${PUSH}" f`,
    `f() { sh run.sh "$c"; }; c="${PUSH}"; f`,
    `f() { c="${PUSH}"; }; f; sh run.sh "$c"`,
    `f() { CMD="${PUSH}"; }; f; sh run.sh`,
    `a() { sh run.sh "$1"; }; b() { a "$1"; }; b "${PUSH}"`,
    `a() { b() { sh run.sh "$1"; }; echo x; }; a; b "${PUSH}"`,
    `f() { sh run.sh "$1"; }; g=f; $g "${PUSH}"`,
    `f() { sh run.sh "$1"; }; for g in f h; do $g "${PUSH}"; done`,
    `f() { sh run.sh "$1"; }; run() { "$@"; }; run f "${PUSH}"`,
    `s() { "$@"; }; s ${PUSH}; sh run.sh`,
  ])
})

test('a text counts when it comes in through a pipe, or stands in a file that the line writes', () => {
  reaches([
    `echo "${PUSH}" | sh run.sh`,
    `echo "${PUSH}" | sort | sh run.sh`,
    `{ echo "${PUSH}"; } | sh run.sh`,
    `( echo "${PUSH}" ) | sh run.sh`,
    `{ echo x; { echo "${PUSH}"; }; } | sh run.sh`,
    `f() { echo "${PUSH}"; }; f | sh run.sh`,
    `f() { echo "$1"; }; f "${PUSH}" | sh run.sh`,
    `f() { sh run.sh; }; echo "${PUSH}" | f`,
    `g() { sh run.sh; }; f() { g; }; echo "${PUSH}" | f`,
    `sh run.sh "$(echo "${PUSH}")"`,
    `sh run.sh \`echo "${PUSH}"\``,
    `X=$(echo "${PUSH}"); sh run.sh "$X"`,
    `f() { echo "${PUSH}"; }; sh run.sh "$(f)"`,
    `sh run.sh < <(echo "${PUSH}")`,
    `printf '%s\\n' "${PUSH}" | xargs -I{} sh run.sh {}`,
    `echo "${PUSH}" > x.sh; sh run.sh`,
    `echo "${PUSH}" >> x.sh && sh run.sh`,
    `{ echo "${PUSH}"; echo c; } > x.sh; sh run.sh`,
    `echo "${PUSH}" | tee x.sh; sh run.sh`,
    `echo "${PUSH}" | sudo tee x.sh; sh run.sh`,
    `exec 3> x.sh; echo "${PUSH}" >&3; sh run.sh`,
    `exec > x.sh; echo "${PUSH}"; sh run.sh`,
    `echo "${PUSH}" > >(sh run.sh)`,
    `mkfifo p; sh run.sh < p & echo "${PUSH}" > p`,
    `coproc sh run.sh; echo "${PUSH}" >&"\${COPROC[1]}"`,
  ])
})

test('what a loop, an if or a case prints goes where its end takes it', () => {
  reaches([
    `for f in a b; do echo '${PUSH}'; done > x.sh; sh run.sh`,
    `for f in a b; do echo '${PUSH}'; done | cat | sh run.sh`,
    `for c in '${PUSH}' b; do echo "$c"; done | sh run.sh`,
    `while read -r l; do echo "$l"; done <<E | sh run.sh\nx\n${PUSH}\nE`,
    `if true; then echo '${PUSH}'; fi | sh run.sh`,
    `case $x in a) echo '${PUSH}';; esac | sh run.sh`,
    `if true; then for f in a; do echo '${PUSH}'; done; fi | sh run.sh`,
    `{ for f in a; do echo '${PUSH}'; done; } | sh run.sh`,
    `f() { for c in "$@"; do echo "$c"; done; }; f '${PUSH}' | sh run.sh`,
    `sh run.sh "$(for f in a; do echo '${PUSH}'; done)"`,
  ])
  reachesNothing([
    `for f in a b; do echo '${PUSH}'; done; sh run.sh`,
    `for f in a b; do echo '${PUSH}'; done | wc -l; sh run.sh`,
    `if true; then echo '${PUSH}'; fi | grep -c x; sh run.sh`,
  ])
})

test('a variable that the line sets may be one that was exported before, also where a command gives its value', () => {
  reaches([
    `x=$(echo '${PUSH}'); sh run.sh`,
    `f() { echo '${PUSH}'; }; x=$(f); sh run.sh`,
    `x=$(echo '${PUSH}' | cat) y=1; sh run.sh`,
    `a=( $(echo '${PUSH}') ); sh run.sh`,
  ])
})

test('what the shell itself says of the line counts as all of it', () => {
  reaches([
    `echo '${PUSH}'; $_`,
    `echo '${PUSH}'; sh run.sh "$_"`,
    `echo '${PUSH}'; sh run.sh "\${_}"`,
    `echo '${PUSH}'; x=$_; sh run.sh "$x"`,
    `echo '${PUSH}'; echo "$BASH_EXECUTION_STRING" | sh run.sh`,
    `trap 'sh run.sh "$BASH_COMMAND"' DEBUG; echo '${PUSH}'`,
  ])
  // That of Perl is another one.
  reachesNothing([`echo '${PUSH}' | wc -c; perl -ne 'print $_' notes.txt | sh run.sh`])
})

test('a text counts in a line of its own, and where another shell reads the rest', () => {
  reaches([
    `sh -c 'CMD="${PUSH}"; sh run.sh "$CMD"'`,
    `sh -c 'sh run.sh "$1"' _ "${PUSH}"`,
    `CMD="${PUSH}"; sh -c 'sh run.sh "$CMD"'`,
    `sh <<'E'\nCMD="${PUSH}"\nsh run.sh "$CMD"\nE`,
    `sh <<'E'\nexport CMD="${PUSH}"\nsh run.sh\nE`,
    `. ./env.sh; run "${PUSH}"`,
    `source env.sh && run "${PUSH}"`,
    `trap "${PUSH}" EXIT; sh run.sh`,
    `CMD="${PUSH}"; eval "$CMD"; sh run.sh`,
  ])
})

test('a text counts when a program gets it that may keep it somewhere', () => {
  reaches([
    `npm pkg set go="${PUSH}"; sh run.sh`,
    `git config shop.go "${PUSH}"; sh run.sh`,
    `git config --global shop.go "${PUSH}"; sh run.sh`,
    `sed "s/x/; ${PUSH}/" a.sh | sponge a.sh; sh run.sh`,
    `yq -i "${PUSH}" shop.yml; sh run.sh`,
    `keep "${PUSH}"; sh run.sh`,
    `f() { keep "$1"; }; f "${PUSH}"; sh run.sh`,
    `echo "${PUSH}" | keep; sh run.sh`,
  ])
})

test('a text that another program gets is no command of what nobody can read', () => {
  const text = 'Delete from phone'
  reachesNothing([
    `tap() { adb shell input text "$1"; }; tap "${text}"; sh run.sh`,
    `node tap.mjs "${text}"; sh run.sh`,
    `sh run.sh; adb shell input text "${text}"`,
    `dump() { adb exec-out uiautomator dump > /tmp/ui.xml; }; tap() { dump; adb shell input tap $(python3 find.py "$1"); }; tap "${text}"; sh run.sh`,
    `tap() { c=$(python3 find.py "$1" | awk '{print $1}'); adb shell input tap $c; }; tap "${text}"; sh run.sh`,
    `for t in "${text}" OK; do node tap.mjs "$t"; done; sh run.sh`,
    `sh run.sh | grep "${text}"`,
    `git commit -m "${text} works again"; sh run.sh`,
    `git -C shop commit -qm "${text} works again" && sh run.sh`,
    `gh pr list --search "${text}"; sh run.sh`,
  ])
})
