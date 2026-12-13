import type { FileChange } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { aboutLines, diffLines, nameAndFolder, totals } from '../src/renderer/panel/diff.ts'
import { behindCard, behindLabel, clashText, moreLine, updateWords } from '../src/renderer/panel/update.ts'
import { lastChecks, transcript } from '../src/renderer/task/transcript.ts'

const patch = [
  'diff --git a/app/page.tsx b/app/page.tsx',
  'index 1111111..2222222 100644',
  '--- a/app/page.tsx',
  '+++ b/app/page.tsx',
  '@@ -3,6 +3,7 @@ import x',
  " import { getProduct } from '@/lib/products'",
  ' ',
  '-type Props = { params: { slug: string } }',
  '+type Props = { params: Promise<{ slug: string }> }',
  '+// waits for the params',
  ' ',
  ' export default function Page() {',
  '\\ No newline at end of file',
  '',
].join('\n')

test('a patch becomes the lines of the diff, with their numbers in the old and the new file', () => {
  const lines = diffLines(patch)
  expect(lines.map(({ kind, old, new: next }) => [kind, old, next])).toEqual([
    ['same', 3, 3],
    ['same', 4, 4],
    ['removed', 5, null],
    ['added', null, 5],
    ['added', null, 6],
    ['same', 6, 7],
    ['same', 7, 8],
  ])
  expect(lines[3]?.text).toBe('type Props = { params: Promise<{ slug: string }> }')
  expect(lines[1]?.text).toBe('')
  expect(diffLines('')).toEqual([])
})

test('a selection is about the lines of the new file; a removed line counts as the line after it', () => {
  const lines = diffLines(patch)
  expect(aboutLines(lines, 2, 4)).toEqual({ from: 5, to: 6 })
  expect(aboutLines(lines, 4, 2)).toEqual({ from: 5, to: 6 })
  expect(aboutLines(lines, 2, 2)).toEqual({ from: 5, to: 5 })
  expect(aboutLines(lines, 0, 6)).toEqual({ from: 3, to: 8 })
  expect(aboutLines([{ kind: 'removed', old: 1, new: null, text: 'gone' }], 0, 0)).toBeNull()
})

test('a changed file has its name and folder, and all of them their lines together', () => {
  expect(nameAndFolder('app/product/[slug]/page.tsx')).toEqual({ name: 'page.tsx', folder: 'app/product/[slug]' })
  expect(nameAndFolder('package.json')).toEqual({ name: 'package.json', folder: 'Top folder' })
  const files: FileChange[] = [
    { path: 'a.ts', status: 'modified', from: null, added: 4, removed: 3 },
    { path: 'b.png', status: 'added', from: null, added: null, removed: null },
    { path: 'c.ts', status: 'added', from: null, added: 7, removed: 0 },
  ]
  expect(totals(files)).toEqual({ added: 11, removed: 3 })
})

test('the panel shows the checks of the last turn only', () => {
  const at = (seq: number) => ({ chatId: 'c', seq, turnId: 't', at: seq })
  const blocks = transcript([
    { ...at(1), event: { type: 'turn.started', accountId: 'a', model: 'm', text: 'First' } },
    { ...at(2), event: { type: 'check.started', name: 'build', command: 'npm run build' } },
    { ...at(3), event: { type: 'check.finished', name: 'build', ok: false, seconds: 1, output: 'x' } },
    { ...at(4), event: { type: 'turn.started', accountId: 'a', model: 'm', text: 'Again' } },
    { ...at(5), event: { type: 'check.started', name: 'build', command: 'npm run build' } },
    { ...at(6), event: { type: 'check.finished', name: 'build', ok: true, seconds: 1, output: '' } },
    { ...at(7), event: { type: 'check.started', name: 'test', command: 'npm test' } },
  ])
  expect(lastChecks(blocks).map(({ name, ok }) => [name, ok])).toEqual([
    ['build', true],
    ['test', null],
  ])
  expect(lastChecks([])).toEqual([])
})

test('the card of the line says what came to main, the newest first, and how many more', () => {
  const behind = {
    branch: 'main',
    commits: 5,
    titles: ['fix(lint): the eslint errors (#17)', 'fix(web): close the ?next= open redirect (#16)', 'ဈေးနှုန်း (#15)'],
    more: 0,
  }
  expect(behindCard(behind, false)).toEqual({
    heading: 'New on main, not in this task yet',
    titles: behind.titles,
    more: 0,
    note: 'Update from main merges them into this task.',
  })
  // While the agent works, the button waits.
  expect(behindCard(behind, true)?.note).toBe('Update from main can start when the agent is done.')
  // At most 10 come; the rest are counted.
  const many = { ...behind, commits: 16, titles: Array.from({ length: 10 }, (_, n) => `Step ${12 - n}`), more: 2 }
  expect(behindCard(many, false)?.more).toBe(2)
  // The card counts too the titles that do not fit in the window.
  expect(moreLine(2)).toBe('+2 more')
  expect(moreLine(0)).toBeNull()
  // An engine of before says no titles: the line has no card, and its button says what it does.
  expect(behindCard({ branch: 'main', commits: 2 }, false)).toBeNull()
  expect(behindCard({ branch: 'main', commits: 2, titles: [], more: 0 }, false)).toBeNull()
})

test('main that went on is named on the Changes, and what git cannot merge alone is put to the agent', () => {
  // In the words of git, about the task, so that nobody takes it for their own main.
  expect(behindLabel({ branch: 'main', commits: 1 })).toBe('This task is 1 commit behind main')
  expect(behindLabel({ branch: 'main', commits: 5 })).toBe('This task is 5 commits behind main')
  // In a task with several repositories, each part says which.
  expect(behindLabel({ branch: 'develop', commits: 3 }, 'api')).toBe("This task's api is 3 commits behind develop")
  const clash = { state: 'agent' as const, branch: 'main', commits: 2, files: ['checkout.ts', 'cart.ts'] }
  expect(clashText(clash)).toBe(
    'main changes checkout.ts and cart.ts, which this task has changed too, so git cannot merge it alone. The agent can merge it and fix what clashes, then the checks run.',
  )
  expect(updateWords(clash)).toBe(
    'Bring the newest of main into this branch: merge origin/main, or main when there is no origin, fix what clashes in checkout.ts and cart.ts, and run the checks.',
  )
})
