import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { expect, test } from 'vitest'

// What only the build of the window finds, and then nothing of the app opens: a style that takes others with `composes`
// has to be one class alone, and the classes that it names have to be there.

const RENDERER = join(import.meta.dirname, '../src/renderer')
const read = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const classesOf = (file: string) => new Set([...read(file).matchAll(/\.([a-zA-Z_][\w-]*)/g)].map(([, name]) => name))

test('each style that takes others is of one class, and takes only what is there', () => {
  const files = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' }).filter((name) =>
    name.endsWith('.module.css'),
  )
  expect(files.length).toBeGreaterThan(50)
  const wrong: string[] = []
  for (const name of files) {
    const file = join(RENDERER, name)
    for (const [, selector = '', inside = ''] of read(file).matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
      for (const [, names = '', from] of inside.matchAll(/composes:\s*([^;]+?)(?:\s+from\s+"([^"]+)")?\s*;/g)) {
        for (const one of selector.split(','))
          if (!/^\s*\.[a-zA-Z_][\w-]*\s*$/.test(one)) wrong.push(`${name}: ${one.trim()} composes`)
        const there = classesOf(from ? resolve(dirname(file), from) : file)
        for (const one of names.split(/\s+/)) if (!there.has(one)) wrong.push(`${name}: there is no .${one}`)
      }
    }
  }
  expect(wrong).toEqual([])
})
