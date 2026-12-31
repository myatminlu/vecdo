import { type Dirent, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

// Whether a project has a web frontend, for what the user said stays their own there (`Settings.fullAccess`), like
// merging it. Vecdo finds it in the files of the project itself, never in what an agent says, and rather once too often:
// what is not one costs the user a "yes", and what is one and was not found would go live without them. So an app of the
// desktop or of a phone is none, although it is drawn with the same tools, but for a site that has a package of its own
// somewhere in it. A folder that cannot be read counts as one.

/** What only a page of the web needs, as a `package.json` names it. */
const FRAMEWORKS =
  /^(?:react-dom|next|nuxt|vue|svelte|astro|solid-js|preact|gatsby|lit|htmx\.org|alpinejs|jquery|ember-source|vitepress|vuepress|@(?:sveltejs\/kit|angular\/core|remix-run\/.+|react-router\/dev|builder\.io\/qwik|docusaurus\/core|11ty\/eleventy|tanstack\/(?:react|solid)-start))$/
/** With one of these its pages are drawn in an app of its own, which nobody opens in a browser. */
const APPS = /^(?:electron|expo|react-native|@tauri-apps\/api|@capacitor\/core|nativescript)$/
/** Settings that only a site has. */
const SETTINGS =
  /^(?:(?:next|nuxt|svelte|astro|gatsby|remix|docusaurus|eleventy)[.-]config\.[cm]?[jt]s|\.eleventy\.js|angular\.json|hugo\.(?:toml|ya?ml)|_config\.ya?ml)$/
/** Pages of a site, and where servers keep theirs. */
const PAGE = /^index\.(?:html?|php)$/
const VIEWS = ['resources/views', 'app/views', 'templates'].map((path) => path.split('/').join(sep))
/** What is made, brought in or only there to try something says nothing of the project. */
const PASSED = new Set(
  `node_modules bower_components dist build out target vendor coverage Pods DerivedData tmp temp test tests __tests__
  spec e2e fixtures __fixtures__ examples example samples ios android macos windows linux`.split(/\s+/),
)
/** Pages in it may be made by a program, to read about the code. A site has settings, or a package, of its own. */
const DOCS = 'docs'
/** How deep it looks, and in how many folders, the nearest first. */
const DEEP = 4
const MOST = 1_500
/** What stood there a moment ago stands there still. */
const KNOWN_MS = 60_000

/**
 * The file that says it, from the folder of the project, `null` where nothing does. `sure`: only what a framework needs
 * counts, and neither a page alone, like a report that an agent wrote, nor what could not be looked at.
 */
export function webFrontendIn(folder: string, sure = false): string | null {
  let looked = 0
  // `quiet`: pages alone say nothing there, like in the folder of an app, which are of that app.
  let folders = [{ at: folder, quiet: sure }]
  const named = (path: string) => relative(folder, path) || path
  for (let deep = 0; deep < DEEP && folders.length > 0; deep++) {
    const next: typeof folders = []
    for (const { at, quiet } of folders) {
      if (++looked > MOST) return sure ? null : 'it has more folders than Vecdo looks through'
      let found: Dirent[]
      try {
        found = readdirSync(at, { withFileTypes: true })
      } catch {
        if (at === folder && !sure) return 'its folder cannot be read'
        continue
      }
      const files = found.filter((one) => !one.isDirectory()).map(({ name }) => name)
      const has = files.includes('package.json') ? dependenciesIn(join(at, 'package.json')) : []
      const isApp = has.some((name) => APPS.test(name)) || files.includes('pubspec.yaml')
      const framework = isApp ? undefined : has.find((name) => FRAMEWORKS.test(name))
      if (framework) return `${named(join(at, 'package.json'))} names ${framework}`
      const isQuiet = quiet || isApp
      const says = files.find((name) => SETTINGS.test(name) || (!isQuiet && PAGE.test(name)))
      if (says) return `it has ${named(join(at, says))}`
      const views = VIEWS.find(
        (path) =>
          at.endsWith(`${sep}${path}`) && files.some((name) => /\.(?:html?|php|erb|haml|slim|ejs|pug)$/.test(name)),
      )
      if (views && !isQuiet) return `it has pages in ${named(at)}`
      next.push(
        ...found
          .filter((one) => one.isDirectory() && !one.name.startsWith('.') && !PASSED.has(one.name))
          .map(({ name }) => ({ at: join(at, name), quiet: isQuiet || name === DOCS })),
      )
    }
    folders = next
  }
  return null
}

function dependenciesIn(path: string): string[] {
  try {
    const all = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    return ['dependencies', 'devDependencies', 'peerDependencies'].flatMap((kind) => Object.keys(all[kind] ?? {}))
  } catch {
    return []
  }
}

/** The same, asked once in a while for each folder: a line of an agent and a page of the settings both ask. */
export class WebFrontends {
  readonly #known = new Map<string, { at: number; by: string | null }>()
  readonly #now: () => number

  constructor(now: () => number = Date.now) {
    this.#now = now
  }

  of(folder: string, sure = false): string | null {
    const key = `${sure} ${folder}`
    const known = this.#known.get(key)
    if (known && this.#now() - known.at < KNOWN_MS) return known.by
    const by = webFrontendIn(folder, sure)
    if (this.#known.size > 500) this.#known.clear()
    this.#known.set(key, { at: this.#now(), by })
    return by
  }
}
