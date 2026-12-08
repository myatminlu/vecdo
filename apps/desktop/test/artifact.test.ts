import { expect, test } from 'vitest'
import { framed } from '../src/renderer/task/artifact.ts'

test('a page that an agent showed gets a policy first that lets it load nothing from outside', () => {
  const page = framed('<!doctype html><html><head><title>Plan</title></head><body><h1>Plan</h1></body></html>')
  expect(page).toMatch(
    /^<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none';/,
  )
  expect(page.indexOf('Content-Security-Policy')).toBeLessThan(page.indexOf('<title>'))
  // A piece of a page gets a whole page around it.
  expect(framed('<h1>Only this</h1>')).toMatch(
    /<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy".*<body><h1>Only this<\/h1><\/body>/,
  )
})
