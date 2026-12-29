import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { WebFrontends, webFrontendIn } from '../src/web-frontend.ts'
import { temporaryFolder } from './helpers.ts'

// Whether a project has a web frontend, by its files, for what the user keeps for themselves there (stays-yours.ts).

/** A folder with these files: an object is what a `package.json` has. */
function folder(files: Record<string, string | object>): string {
  const root = temporaryFolder()
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), typeof text === 'string' ? text : JSON.stringify(text))
  }
  return root
}
const needs = (...names: string[]) => ({ dependencies: Object.fromEntries(names.map((name) => [name, '1'])) })

test('a framework of the web, its settings or a page say it, also further down', () => {
  for (const [files, by] of [
    [{ 'package.json': needs('next', 'react') }, 'package.json names next'],
    [{ 'package.json': { devDependencies: { '@sveltejs/kit': '2' } } }, 'package.json names @sveltejs/kit'],
    [{ 'package.json': { workspaces: ['apps/*'] }, 'apps/web/package.json': needs('react-dom') }, 'names react-dom'],
    [{ 'site/astro.config.mjs': '' }, 'it has site/astro.config.mjs'],
    [{ 'angular.json': '{}' }, 'it has angular.json'],
    [{ 'public/index.html': '<p>Hello</p>' }, 'it has public/index.html'],
    [{ 'resources/views/welcome.blade.php': '' }, 'it has pages in resources/views'],
  ] as const)
    expect(webFrontendIn(folder(files))?.replaceAll('\\', '/'), by).toContain(by)
})

test('a server, an app of a phone or of the desktop, and what is only brought in, made or tried are none', () => {
  const none: Record<string, string | object>[] = [
    { 'package.json': needs('fastify', 'react-email') },
    { 'package.json': needs('react-native', 'react-dom', 'expo'), 'web/index.html': '' },
    { 'package.json': needs('electron', 'react-dom'), 'index.html': '' },
    { 'pubspec.yaml': '', 'web/index.html': '' },
    { 'node_modules/next/package.json': needs('react-dom'), 'dist/index.html': '', 'docs/index.html': '' },
    { 'main.go': '', '.cache/index.html': '', 'test/fixtures/index.html': '' },
    { 'package.json': 'no JSON' },
    {},
  ]
  for (const files of none) expect(webFrontendIn(folder(files)), JSON.stringify(files)).toBeNull()
  // An app of the phone beside a site of its own does not hide that one.
  const both = { 'app/package.json': needs('expo'), 'site/package.json': needs('vue') }
  expect(webFrontendIn(folder(both))?.replaceAll('\\', '/')).toBe('site/package.json names vue')
  // Nor does one that names its tools at the top of all: a site in it has a package of its own.
  const inside = { 'package.json': needs('expo'), 'index.html': '', 'apps/web/package.json': needs('next') }
  expect(webFrontendIn(folder(inside))?.replaceAll('\\', '/')).toBe('apps/web/package.json names next')
  // What a program writes to read about the code is none, but a site for it is.
  const docs = { 'docs/index.html': '', 'docs/site/package.json': needs('@docusaurus/core') }
  expect(webFrontendIn(folder(docs))).toContain('names @docusaurus/core')
  expect(webFrontendIn(folder({ 'docs/_config.yml': '' }))).toContain('_config.yml')
})

test('what cannot be looked at counts as one, but not where only what is sure counts', () => {
  const gone = join(folder({}), 'gone')
  expect(webFrontendIn(gone)).toBe('its folder cannot be read')
  expect(webFrontendIn(gone, true)).toBeNull()
  // A page that an agent wrote into its folder, like a report, makes no web frontend of a server.
  const report = folder({ 'report/index.html': '<p>Done</p>' })
  expect(webFrontendIn(report)).not.toBeNull()
  expect(webFrontendIn(report, true)).toBeNull()
  expect(webFrontendIn(folder({ 'web/package.json': needs('nuxt') }), true)).toContain('names nuxt')
})

test('it is asked once a minute for each folder, and after that what is new counts', () => {
  let now = 0
  const known = new WebFrontends(() => now)
  const shop = folder({ 'main.go': '' })
  expect(known.of(shop)).toBeNull()
  writeFileSync(join(shop, 'index.html'), '')
  expect(known.of(shop)).toBeNull()
  expect(known.of(shop, true)).toBeNull()
  now += 61_000
  expect(known.of(shop)).toBe('it has index.html')
  expect(known.of(shop, true)).toBeNull()
})
