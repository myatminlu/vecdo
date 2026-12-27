import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DecisionCategory, daysOf } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { judge, type Part, SITE_ACTS, toolOf, WITHIN } from '../src/authority.ts'
import { type Asked, teachesOf } from '../src/learned.ts'
import { concernsOf } from '../src/policy.ts'
import { temporaryRepository } from './helpers.ts'

// What an answer of the user may teach Vecdo Bot (R6), without an engine: by what the question is about, never by words.

const BRANCH = 'vecdo/login'

/** A task on its own branch, of a repository whose server takes `main` for its main branch. */
function taskIn(main: string | null = 'main'): string {
  const folder = temporaryRepository()
  const git = (path: string, text: string) => {
    mkdirSync(join(folder, '.git', path, '..'), { recursive: true })
    writeFileSync(join(folder, '.git', path), text)
  }
  git('HEAD', `ref: refs/heads/${BRANCH}\n`)
  git('config', '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://example.com/shop.git\n')
  if (main) git('refs/remotes/origin/HEAD', `ref: refs/remotes/origin/${main}\n`)
  git('refs/tags/nightly', '0'.repeat(40))
  return folder
}

const learnsIn = (folder: string, line: string, { computer = false, at = null as string | null } = {}) => {
  const concerns = concernsOf(line, folder)
  const asked = concerns.map(({ category, title, rule = line }) => ({ category, title, rule }))
  const parts: Part[] = concerns.map(({ category, own, apart }) => ({ category, own, apart }))
  const judged = judge(parts, { computer, minimum: true, outside: null })
  return teachesOf({ asked, parts, line, folder: at }, judged, { branch: BRANCH, computer }).learns
}

test('what can be undone is learned by its kind, and what cannot as exactly one line', () => {
  const folder = taskIn()
  const of = (line: string) => learnsIn(folder, line)
  expect(of('git push -u origin HEAD')).toEqual({ rule: 'git push of its own branch', class: 'A' })
  expect(of(`git push origin ${BRANCH}`)).toEqual({ rule: 'git push of its own branch', class: 'A' })
  expect(of('gh pr create --fill')).toEqual({ rule: 'gh pr create', class: 'A' })
  expect(of('render deploy nanlu-staging')).toBeNull() // nothing that is asked
  expect(of('vercel deploy')).toEqual({ rule: 'vercel deploy', class: 'C' })
  expect(of('cd apps/web && vercel deploy')).toEqual({ rule: 'cd apps/web && vercel deploy', class: 'C' })
  expect(learnsIn(folder, 'vercel deploy', { at: 'apps/web' })?.rule).toBe('vercel deploy (in apps/web)')
  expect(of('npm publish')).toEqual({ rule: 'npm publish', class: 'C' })
  // How much of its output is read says nothing of what it does.
  for (const line of ['vercel deploy 2>&1 | tail -20', 'vercel deploy | head -n 5', 'vercel deploy 2>&1'])
    expect(of(line)).toEqual({ rule: 'vercel deploy', class: 'C' })
  expect(of('npx -y vercel deploy')?.rule).toBe('npx -y vercel deploy')
  // The branch of its task differs each time and says nothing else.
  expect(of('git push origin HEAD:develop')).toEqual({ rule: 'git push origin HEAD:develop', class: 'C' })
  expect(of(`git push origin ${BRANCH}:develop`)).toEqual({
    rule: 'git push origin <its branch>:develop',
    class: 'C',
  })
})

test('never the main branch, what goes live, a release, a tag, or what Vecdo cannot tell', () => {
  const folder = taskIn()
  const never = [
    ...['git push origin main', 'git push origin HEAD:main', 'git push origin HEAD:release/1.4'],
    ...[
      'git push origin HEAD:production',
      ...['git push origin HEAD:gh-pages', 'git push origin HEAD:release-1.4', 'git push origin HEAD:Production'],
      ...['git push origin HEAD:shop-prod', 'git push origin HEAD:deploy/live'],
      'git push origin v1.4.0',
      'git push --tags',
    ],
    ...['git push origin nightly', 'git push origin tag nightly', 'git push elsewhere HEAD:develop'],
    ...['git push https://example.com/x.git HEAD:develop', 'git push origin HEAD:develop HEAD:main'],
    // A server that the repository does not know, by whatever way the line says it, and what makes it known.
    ...[`git push https://example.com/x.git ${BRANCH}`, `git push --repo=https://example.com/x.git origin ${BRANCH}`],
    'git -c remote.origin.url=https://example.com/x.git push origin HEAD:develop',
    ...['git push --receive-pack=/tmp/x origin HEAD:develop', 'gh pr create --fill -R someone/public'],
    'git remote set-url origin https://example.com/x.git',
    ...['gh pr merge 3', 'gh pr merge --squash', 'gh release create v1', 'gh workflow run deploy.yml'],
    ...[
      'vercel deploy --prod',
      'vercel --prod',
      'netlify deploy -p',
      'fly deploy -a shop-production',
      'fly deploy -a live',
    ],
    ...['make deploy', 'kubectl apply -f x.yml', 'terraform apply', 'npm owner add me shop', 'fastlane beta'],
    // The same words may do something else the next time, or do more than the card says in full.
    ...['vercel deploy $TARGET', 'vercel deploy `cat x`', 'npm publish ./*.tgz', 'vercel deploy && npm publish'],
    ...['vercel deploy; git push -u origin HEAD', `vercel deploy ${'x'.repeat(500)}`, 'vercel deploy\nvercel deploy'],
    // Money, keys and data that no backup of Vecdo keeps.
    ...['security find-generic-password -w -s github', 'rm -rf ~/Documents', 'git branch -D main'],
    'psql -h db.example.com -c "delete from orders"',
  ]
  for (const line of never) expect([line, learnsIn(folder, line)]).toEqual([line, null])
  // Where the main branch has another name, that one is it, and where nobody says which it is, it may be any.
  expect(learnsIn(taskIn('develop'), 'git push origin HEAD:develop')).toBeNull()
  expect(learnsIn(taskIn(null), 'git push origin HEAD:develop')).toBeNull()
  // In This computer nothing is.
  for (const line of ['git push -u origin HEAD', 'vercel deploy'])
    expect([line, learnsIn(folder, line, { computer: true })]).toEqual([line, null])
})

test('a script that a line only calls is not handed over, because it may do something else the next time', () => {
  const folder = taskIn()
  const calls = [
    'npm run ship',
    './ship.sh',
    'sh ship.sh',
    './ship.sh # vercel deploy',
    'echo vercel deploy; ./ship.sh',
  ]
  for (const real of [
    'vercel deploy',
    'vercel deploy --prod',
    'FLY_APP=shop-production fly deploy',
    'npm publish',
    'git push origin HEAD:develop',
  ]) {
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ scripts: { ship: real } }))
    writeFileSync(join(folder, 'ship.sh'), `${real}\n`)
    for (const line of calls) expect([real, line, learnsIn(folder, line)]).toEqual([real, line, null])
  }
  // The own branch of the task is always that, whatever calls it.
  writeFileSync(join(folder, 'ship.sh'), 'git push -u origin HEAD\n')
  expect(learnsIn(folder, 'sh ship.sh')).toEqual({ rule: 'git push of its own branch', class: 'A' })
})

test('by the kind of a question, with all that the engine may know of it: a new kind is never learned by itself', () => {
  const line = 'some command'
  const may: Partial<Record<DecisionCategory, string>> = { tool: 'A', guard: 'A', push: 'A', data: 'B' }
  expect(DecisionCategory.options).toHaveLength(11)
  for (const category of DecisionCategory.options) {
    const part: Part = { category, own: true, kept: true, tool: WITHIN, apart: true }
    const judged = judge([part], { computer: false, minimum: true, outside: null })
    const lesson = { asked: [{ category, title: 'Do it?', rule: line }], parts: [part], line, folder: null }
    const { learns } = teachesOf(lesson, judged, { branch: BRANCH, computer: false })
    expect([category, learns?.class]).toEqual([category, may[category]])
  }
})

test('a tool is learned by its name only when it can be undone, and a command outside the guard as it is', () => {
  const teach = (part: Part, title: string, line: string | null, rule: string | null = null) => {
    const judged = judge([part], { computer: false, minimum: true, outside: null })
    const asked = [{ category: part.category, title, rule }]
    return teachesOf({ asked, parts: [part], line, folder: null }, judged, { branch: BRANCH, computer: false }).learns
  }
  const trusted = { trusted: true, deletes: undefined }
  const make = toolOf('create_issue', trusted)
  expect(teach({ category: 'tool', tool: make }, 'Use create_issue of tracker', '{"title":"x"}')).toEqual({
    ...{ rule: '', class: 'A' },
  })
  for (const name of ['send_mail', 'execute_sql', 'delete_issue'])
    expect(teach({ category: 'tool', tool: toolOf(name, trusted) }, `Use ${name} of tracker`, '{}')).toBeNull()
  expect(teach({ category: 'tool', tool: SITE_ACTS }, 'Use example.com in the browser', 'click')).toBeNull()
  const guard: Part = { category: 'guard' }
  const outside = 'Run outside the data guard'
  expect(teach(guard, outside, 'pnpm check', 'pnpm check')).toEqual({ rule: 'pnpm check', class: 'A' })
  expect(teach({ ...guard, unguarded: true }, outside, 'pnpm check', 'pnpm check')).toBeNull()
  // A value that Vecdo hides would be the same words for another value.
  expect(teach(guard, outside, 'login 🔑 token (hidden)', 'login 🔑 token (hidden)')).toBeNull()
})

test('a database that a line takes besides is never learned with it, and one alone as exactly its line', () => {
  const learns = (asked: Asked[], parts: Part[], line: string) => {
    const judged = judge(parts, { computer: false, minimum: true, outside: null })
    return [
      judged.class,
      teachesOf({ asked, parts, line, folder: null }, judged, { branch: BRANCH, computer: false }).learns,
    ]
  }
  const drop = 'psql -h localhost -d shop -c "drop table customer"'
  const guard = { category: 'guard' as const, title: 'Run outside the data guard', rule: drop }
  // The question names only the guard. That the line empties a database the engine knows, and says in the parts.
  expect(learns([guard], [{ category: 'guard' }, { category: 'data', kept: true }], drop)).toEqual(['B', null])
  expect(learns([guard], [{ category: 'guard' }, { category: 'data', kept: false }], drop)).toEqual(['C', null])
  const push = { category: 'push' as const, title: 'Push its own branch?', rule: 'git push of its own branch' }
  const both = `${drop} && git push`
  const pushed: Part[] = [
    { category: 'push', own: true },
    { category: 'data', kept: true },
  ]
  expect(learns([push], pushed, both)).toEqual(['C', null])
  // A file of SQLite in the project, which the engine keeps and proves each time.
  const file = 'sqlite3 dev.db "DROP TABLE customer"'
  const data = { category: 'data' as const, title: 'Change or delete data?', rule: file }
  expect(learns([data], [{ category: 'data', kept: true }], file)).toEqual(['B', { rule: file, class: 'B' }])
  expect(learns([data], [{ category: 'data', kept: false }], file)).toEqual(['C', null])
})

test('what Vecdo cannot read first is never learned: the same line may run something else the next time', () => {
  const line = 'sh build.sh'
  const asked = [{ category: 'data' as const, title: 'Run a script that Vecdo cannot read first?', rule: line }]
  const whole = { files: [{ name: 'build.sh', text: 'echo hi\n' }], others: [], mark: '', hidden: null }
  for (const [script, is] of [
    [whole, 'A'],
    [{ ...whole, hidden: 'With all that it runs, it is longer than Vecdo Bot reads.' }, 'C'],
  ] as const) {
    const parts: Part[] = [{ category: 'data', script }]
    const judged = judge(parts, { computer: false, minimum: true, outside: null })
    expect(judged.class).toBe(is)
    const lesson = { asked, parts, line, folder: null }
    expect(teachesOf(lesson, judged, { branch: BRANCH, computer: false }).learns).toBeNull()
  }
})

test('a refusal of a line ends all that it is about', () => {
  const folder = taskIn()
  const line = 'vercel deploy && git push -u origin HEAD'
  const concerns = concernsOf(line, folder)
  const asked = concerns.map(({ category, title, rule = line }) => ({ category, title, rule }))
  const parts = concerns.map(({ category, own }) => ({ category, own }))
  const teaches = teachesOf({ asked, parts, line, folder: null }, null, { branch: BRANCH, computer: false })
  expect(teaches.parts.map(({ covers }) => covers).sort()).toEqual(['git push of its own branch', 'vercel deploy'])
  expect(teaches.learns).toBeNull()
})

test('days are each said once', () => {
  const at = (month: number, day: number, hour = 9) => new Date(2026, month, day, hour).getTime()
  expect(daysOf([at(11, 16), at(11, 14), at(11, 14, 20), at(11, 30), at(12, 2)])).toBe('Dec 14, 16, 30, Jan 2')
})
