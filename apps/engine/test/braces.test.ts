import { expect, test } from 'vitest'
import { concernsOf } from '../src/policy.ts'
import { callsIn } from '../src/shell.ts'

// The braces of bash and zsh, which make words of one word before anything runs, like git {push,origin,main}.

const TASK = '/tmp/shop'
const titles = (line: string) => concernsOf(line, [TASK], TASK).flatMap(({ title, told }) => (told ? [] : [title]))
const wordsOf = (line: string) => callsIn(line).map(({ words }) => words.join(' | '))

test('a word with braces is read as the words that the shell makes of it', () => {
  for (const [line, words] of [
    ['git {push,origin,main}', 'git | push | origin | main'],
    ['{git,push}', 'git | push'],
    ['git p{ush,} p{u..u}sh', 'git | push | p | push'],
    ['echo a{b,c{d,e}}f {a,b}{c,d}', 'echo | abf | acdf | acef | ac | ad | bc | bd'],
    ['echo {c..a} {a..e..2}x', 'echo | c | b | a | ax | cx | ex'],
    [`echo {'a,b',"c}"}x {,a} b{,c}`, 'echo | a,bx | c}x | a | b | bc'],
    ['echo {a}{b,c} {a,b{c,d}', 'echo | {a}b | {a}c | {a,bc | {a,bd'],
    [`git {push\${X},origin}`, `git | push\${X} | origin`],
    // A } without a comma before it ends none, and braces around others with a .. in them go too.
    [`git -C {x},push} {x'..'y},push} {x},y`, 'git | -C | x} | push | x..y} | push | {x},y'],
    ['echo {{a,b}/../c} {a..}{b,c} {aa..c}{b,c}', 'echo | a/../c | b/../c | {a..}b | {a..}c | {aa..c}b | {aa..c}c'],
    // What the shell leaves as it is.
    ['echo {},x} {} {a} HEAD@{1} {a b, {1..30} a,b', 'echo | {},x} | {} | {a} | HEAD@{1} | {a | b, | {1..30} | a,b'],
    [`echo '{a,b}' "{a,b}" {a\\,b} \\{a,b}`, 'echo | {a,b} | {a,b} | {a,b} | {a,b}'],
    [`echo \${X:-{a,b}} \${a,b}`, `echo | \${X:-{a,b}} | \${a,b}`],
    ['X={a,b}', 'X={a,b}'],
  ] as const)
    expect(wordsOf(line), line).toEqual([words])
})

test('no braces hide what is asked', () => {
  for (const [line, same] of [
    ['git {push,origin,main}', 'git push origin main'],
    ['git p{u..u}sh origin main', 'git push origin main'],
    ['{git,push,origin,main}', 'git push origin main'],
    ['git push {origin,main}', 'git push origin main'],
    ['npm {publish,--access,public}', 'npm publish --access public'],
    ['gh api {-X,DELETE} repos/acme/shop', 'gh api -X DELETE repos/acme/shop'],
    ['gh api {-XDELETE,repos/acme/shop}', 'gh api -XDELETE repos/acme/shop'],
    ['kubectl {delete,pod,x}', 'kubectl delete pod x'],
    ['dropdb {-h,db.example.com} shop', 'dropdb -h db.example.com shop'],
    [
      `docker exec {-e,PGHOST=db.example.com} db psql -c 'drop table a'`,
      `docker exec -e PGHOST=db.example.com db psql -c 'drop table a'`,
    ],
  ] as const) {
    expect(titles(line), line).not.toEqual([])
    expect(titles(line), line).toEqual(titles(same))
  }
  // More words than anybody reads, and a name of a variable in one.
  expect(titles(`git ${'{a,b}'.repeat(12)} origin main`)).not.toEqual([])
  expect(titles(`echo ${'{'.repeat(20_000)}a,b}`)).not.toEqual([])
})

test('braces that only name files are asked as little as the files', () => {
  for (const line of [
    'mkdir -p src/{a,b}/c',
    'grep -rn shop --include=*.{ts,tsx} src',
    'git diff HEAD~{1,2} -- a.{ts,js}',
    'for i in {1..30}; do echo $i; done',
    'cp notes.{md,txt}',
  ])
    expect(titles(line), line).toEqual([])
})
