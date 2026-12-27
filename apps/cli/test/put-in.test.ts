import { stripVTControlCharacters } from 'node:util'
import { expect, test } from 'vitest'
import { describeApplied, describeTakenOut } from '../src/print.ts'

// What `vecdo apply` says it did with the folder of a project without git.

const nothing = { written: [], removed: [] }
const failed = [{ path: 'month', why: 'the disk is full' }]

test('a file that could not be put into the folder is told with why, beside what was', () => {
  const said = stripVTControlCharacters(describeApplied({ written: ['new.md'], removed: [], failed }, '~/Reports'))
  expect(said.split('\n')).toEqual([
    'Put into ~/Reports: new.md',
    'Could not be put into ~/Reports, so it is as it was there:',
    '  month: the disk is full',
    'What the folder was before is kept in the history of Vecdo.',
  ])
  expect(describeTakenOut({ written: ['new.md'], removed: [], failed }, '~/Reports')).toBe(
    'Put back into ~/Reports as before: new.md\nCould not be put back into ~/Reports, so it is as it was there:\n  month: the disk is full',
  )
})

test('a folder where nothing could be written is not told as one that has it all', () => {
  expect(describeApplied({ ...nothing, failed }, '~/Reports')).toMatch(/^Could not be put into ~\/Reports/)
  expect(describeTakenOut({ ...nothing, failed }, '~/Reports')).toMatch(/^Could not be put back into ~\/Reports/)
  expect(describeApplied(nothing, '~/Reports')).toBe('~/Reports has all changes of this task already.')
  expect(describeTakenOut(nothing, '~/Reports')).toBe('~/Reports is as it was before already.')
})
