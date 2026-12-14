// Where electron-updater of Vecdo for Windows looks for new versions: resources\app-update.yml, which scripts/win.mjs
// writes. It is the releases of Vecdo on GitHub, which it reads without a token.
//
// VECDO_UPDATE_URL is a setting ONLY for the test of updates (scripts/win-update-test.mjs): a server of this computer
// instead of GitHub. A release never has it. release.yml does not set it, this refuses it in release.yml, and
// win-release-files.mjs refuses it and an app-update.yml that is not of GitHub before anything goes into a release.

/** The text of app-update.yml for the environment of a build. */
export function appUpdateYml(env: Record<string, string | undefined>): string {
  const url = env.VECDO_UPDATE_URL
  if (!url) return 'provider: github\nowner: myatminlu\nrepo: vecdo\nupdaterCacheDirName: vecdo-updater\n'
  if (/\/\.github\/workflows\/release\.yml@/.test(env.GITHUB_WORKFLOW_REF ?? '')) {
    throw new Error('VECDO_UPDATE_URL is only for the test of updates, never for a release')
  }
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}\/$/.test(url)) {
    throw new Error(`VECDO_UPDATE_URL is a server of this computer, like http://127.0.0.1:45873/, not ${url}`)
  }
  return `provider: generic\nurl: ${url}\nupdaterCacheDirName: vecdo-updater\n`
}
