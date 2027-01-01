import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { STATUS_FENCE } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { answeredDocs, describeDocs, describeOffer } from '../src/docs.ts'
import { setup } from './cli-setup.ts'

// The documents that finished work leaves behind, in the terminal. What the engine offers is in its own tests
// (docs-offer.test.ts), and the screen in ui.test.ts.

test('the question says which documents, what would go in and how it is answered', () => {
  const offer = { files: ['README.md', 'docs/export.md'], what: 'How orders are exported', at: 1 }
  const always = 'Or "always": without asking in this project from now on'
  expect(describeOffer(offer, 'vecdo docs export')).toEqual([
    'Bring README.md and docs/export.md up to date?',
    'How orders are exported',
    `Answer with: vecdo docs export yes, or no. ${always}`,
  ])
  // An agent that did not say what: nothing is made up.
  expect(describeOffer({ ...offer, files: ['README.md'], what: '' }, '/docs')).toEqual([
    'Bring README.md up to date?',
    `Answer with: /docs yes, or no. ${always}`,
  ])
  // What the agent does after a yes stands in the chat.
  expect(answeredDocs('yes')).toBeNull()
  expect(answeredDocs('no')).toBe('The documents stay as they are, and nobody asks again in this task.')
  expect(answeredDocs('always')).toMatch(/^Agents bring the documents up to date .* Change it: vecdo docs ask$/)
  // An engine of before does not say it: it asks nothing yet, and will.
  expect(describeDocs({ name: 'shop' })[0]).toBe('Documents of shop: Ask once')
})

test('whether documents are brought up to date is the word of the user for a project', async () => {
  const { vecdo } = setup()
  expect((await vecdo('docs')).output).toContain(
    'Documents of shop: Ask once\nWhen finished work changed something that a document tells',
  )
  const always = (await vecdo('docs', 'always')).output
  expect(always).toContain('Documents of shop: Always\nAgents bring the documents up to date')
  expect(always).toContain('Change it: vecdo docs ask, vecdo docs always, or vecdo docs never')
  expect((await vecdo('docs')).output).toContain('Documents of shop: Always')
  expect((await vecdo('docs', 'never')).output).toContain('Documents of shop: Never\nAgents leave the documents alone')
  // Anything else is the name of a task.
  expect((await vecdo('docs', 'sometimes')).output).toContain('There is no task "sometimes". See: vecdo tasks')
}, 150_000)

test('finished work asks once under its answer, and a yes lets its agent do that and nothing else', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const started = (await vecdo('new', 'Add the export')).output
  expect(started).not.toContain('up to date?')
  expect((await vecdo('docs', 'add-the-export', 'yes')).output).toBe('add-the-export asks about no documents now.\n')
  // Its agent changed code, and names the document that does not say it yet.
  writeFileSync(join(/Folder (.+)/.exec(started)?.[1] ?? '', 'export.ts'), 'export const csv = 1\n')
  const names = JSON.stringify({ docs: { files: ['README.md'], what: 'How orders are exported' } })
  const says = `It is there.\n\n\`\`\`${STATUS_FENCE}\n${names}\n\`\`\``
  const question =
    'Bring README.md up to date?\nHow orders are exported\nAnswer with: vecdo docs add-the-export yes, or no.'
  expect((await vecdo('say', 'add-the-export', says)).output).toMatch(
    new RegExp(`Done\\.\n\n${question.replace(/[.?]/g, '\\$&')} [^\n]+\nFolder `),
  )
  // It stands there until somebody has answered it, also for the project, and needs nobody.
  expect((await vecdo('watch', 'add-the-export')).output).toContain(question)
  expect((await vecdo('docs')).output).toContain(`\n\n${question}`)
  expect((await vecdo('docs', 'add-the-export')).output).toContain(question)
  expect((await vecdo('decisions')).output).toContain('Nobody waits for you.')
  expect((await vecdo('docs', 'add-the-export', 'maybe')).output).toContain(
    'Say "vecdo docs add-the-export yes", "no" or "always".',
  )
  const yes = await vecdo('docs', 'add-the-export', 'yes')
  expect(yes.code).toBe(0)
  expect(yes.output).toContain('You let this task bring README.md up to date\n')
  expect(yes.output).toMatch(/Done\.\nFolder .+\nBranch /)
  expect((await vecdo('docs', 'add-the-export', 'yes')).output).toContain('asks about no documents now')

  // A no holds for the task: the same words again ask nothing.
  expect((await vecdo('say', 'add-the-export', says)).output).toContain(question)
  expect((await vecdo('docs', 'add-the-export', 'no')).output).toBe(
    'The documents stay as they are, and nobody asks again in this task.\n',
  )
  expect((await vecdo('say', 'add-the-export', says)).output).not.toContain('up to date?')
}, 150_000)
