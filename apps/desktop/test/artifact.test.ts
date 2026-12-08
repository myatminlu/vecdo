import { expect, test } from 'vitest'
import { aspectOf, framed } from '../src/renderer/task/artifact.ts'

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

test('a page in the chat has the shape it asks for, like a page of Conductor, else 16:9', () => {
  expect(aspectOf('<head><meta name="embed-aspect" content="4:3"></head>')).toBeCloseTo(4 / 3)
  expect(aspectOf("<meta name='conductor-embed-aspect' content='1:1'>")).toBe(1)
  expect(aspectOf('<meta name="embed-aspect" content="2:1">')).toBe(2)
  expect(aspectOf('<meta name="embed-aspect" content="7:3">')).toBeCloseTo(16 / 9)
  expect(aspectOf('<p>No shape</p>')).toBeCloseTo(16 / 9)
})
