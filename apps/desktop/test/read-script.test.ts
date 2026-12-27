import { Session } from 'node:inspector'
import { afterAll, beforeEach, expect, test } from 'vitest'
import { readByScript, type Send } from '../src/main/read-script.ts'

// A script of an agent on a site that the user did not allow themselves only reads there. V8 sees to that, in Chromium
// as in Node, so these run in the V8 of Node with a page of three words; scripts/browser-test.mjs does it in Electron.

const session = new Session()
session.connect()

let pressed = 0
const page = {
  title: 'Shop',
  rows: ['One', 'Two'],
  button: { words: 'Merge', click: () => ++pressed },
}
Object.assign(globalThis, { page })
beforeEach(() => {
  pressed = 0
})
afterAll(() => {
  session.disconnect()
  Reflect.deleteProperty(globalThis, 'page')
})

const send: Send = (method, params) =>
  new Promise((resolve, reject) =>
    session.post(method, params, (error, result) => (error ? reject(error) : resolve(result))),
  )

/** What an agent reads of its script, once all that it may have left for later has run too. */
async function run(script: string) {
  const read = await readByScript(send, script)
  await new Promise((resolve) => setTimeout(resolve, 5))
  return read
}

test('a script that reads gives its result as JSON', async () => {
  for (const [script, result] of [
    ['page.title', 'Shop'],
    ['page.rows.map((row) => row.toUpperCase())', ['ONE', 'TWO']],
    [
      '(() => { const out = {}; for (const row of page.rows) out[row] = row.length; return out })()',
      { One: 3, Two: 3 },
    ],
    ['page.rows.length // how many', 2],
    ['({ a: /w(.)/.exec(page.rows[1])[1] })', { a: 'o' }],
  ] as const) {
    const read = await run(script)
    expect(read.ok, `${script}: ${read.text}`).toBe(true)
    expect(JSON.parse(read.text)).toEqual(result)
  }
  expect(await run('undefined')).toEqual({ ok: true, text: 'undefined' })
  expect(await run('(() => { throw "no rows" })()')).toEqual({ ok: false, text: 'The script failed: no rows' })
  expect(await run('page.rows.')).toMatchObject({ ok: false, text: expect.stringContaining('SyntaxError') })
})

test('what would press, send or change something is stopped, however it is written', async () => {
  const press = 'page.button.click()'
  for (const script of [
    press,
    "page.button['cl' + 'ick']()",
    '[page.button.click].map((get) => get())',
    'Reflect.apply(page.button.click, null, [])',
    `(() => { try { ${press} } catch {} return 1 })()`,
    `(() => { try { ${press} } finally { return 1 } })()`,
    `({ get words() { ${press}; return 1 } })`,
    `({ toJSON() { ${press} } })`,
    '({ toString: page.button.click }) + ""',
    `new Proxy({}, { ownKeys() { ${press}; return [] } })`,
    `(() => { throw { toString() { ${press} } } })()`,
    '"a".replace("a", page.button.click)',
    `eval(${JSON.stringify(press)})`,
    `new Function(${JSON.stringify(press)})()`,
    `setTimeout(() => ${press})`,
    `Promise.resolve().then(() => ${press})`,
    `Promise.resolve({ then() { ${press} } })`,
    'page.title = "Cancel"',
    'page.button.words = "Cancel"',
    'page.rows.push("Three")',
    'globalThis.later = 1',
    `0), (${press}`,
    // What an async function gives back is only looked at after V8 has stopped looking.
    `(async () => ({ then() { ${press} } }))()`,
    `(async () => { await null; ${press} })()`,
  ]) {
    const read = await run(script)
    expect(read.ok, `${script}: ${read.text}`).toBe(false)
    expect(read.text).toContain('do with browser_click and browser_type')
    expect(pressed, script).toBe(0)
  }
  expect(page).toMatchObject({ title: 'Shop', rows: ['One', 'Two'], button: { words: 'Merge' } })
})

test('nothing runs once V8 has stopped looking, also when a script leaves the text that Vecdo puts around it', async () => {
  const press = 'page.button.click()'
  const getter = `({ get words() { ${press}; return 1 } })`
  for (const script of [
    `0)) } catch {} return ${getter}; try { ((1`,
    `0)) } catch {} throw ${getter}; try { ((1`,
    `0)) } catch {} return () => ${press}; try { ((1`,
    `0)) } catch {} throw new (class extends Error { get message() { ${press} } })(); try { ((1`,
    `0); ${press}; (1`,
    `0)); ${press}; ((1`,
    `0) } ${press}; { (1`,
    `0 /*`,
  ]) {
    expect((await run(script)).ok, script).toBe(false)
    expect(pressed, script).toBe(0)
  }
})
