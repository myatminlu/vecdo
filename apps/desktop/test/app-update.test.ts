import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { appUpdateYml } from '../src/shared/app-update.ts'

// Where Vecdo for Windows looks for new versions (resources\app-update.yml, scripts/win.mjs). A server of this computer,
// for the test of updates, must never reach a release.
const RELEASE = 'myatminlu/vecdo/.github/workflows/release.yml@refs/heads/main'
const GITHUB = 'provider: github\nowner: myatminlu\nrepo: vecdo\nupdaterCacheDirName: vecdo-updater\n'

test('the app for Windows looks for new versions in the releases of Vecdo on GitHub', () => {
  expect(appUpdateYml({})).toBe(GITHUB)
  expect(appUpdateYml({ GITHUB_WORKFLOW_REF: RELEASE, VECDO_UPDATE_URL: '' })).toBe(GITHUB)
})

test('VECDO_UPDATE_URL, only for the test of updates, is a server of this computer, and never in a release', () => {
  expect(appUpdateYml({ VECDO_UPDATE_URL: 'http://127.0.0.1:45873/' })).toBe(
    'provider: generic\nurl: http://127.0.0.1:45873/\nupdaterCacheDirName: vecdo-updater\n',
  )
  expect(() => appUpdateYml({ VECDO_UPDATE_URL: 'http://127.0.0.1:45873/', GITHUB_WORKFLOW_REF: RELEASE })).toThrow(
    'never for a release',
  )
  for (const url of [
    'https://example.com/',
    'http://10.0.0.2:8080/',
    'http://127.0.0.1:45873',
    'http://127.0.0.1.example.com:80/',
    'http://127.0.0.1:45873/\nprovider: github',
  ]) {
    expect(() => appUpdateYml({ VECDO_UPDATE_URL: url }), url).toThrow('a server of this computer')
  }
  // The job of the release does not set it, and its check of the files refuses it.
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
  expect(read('../../../.github/workflows/release.yml')).not.toContain('VECDO_UPDATE_URL')
  expect(read('../scripts/win-release-files.mjs')).toContain('check(!process.env.VECDO_UPDATE_URL,')
})
