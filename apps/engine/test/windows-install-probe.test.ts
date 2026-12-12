// PROBE, never merged (myatminlu/windows-install-probe): the real installers of Claude Code, Codex and Antigravity,
// through install() of #223 and its file path, on windows-latest, with a data folder whose path has a space, like
// C:\Users\Future Point\vecdo of the second tester. Nothing signs in: after each install only `<cli> --version` runs.
import { execFile, spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { AntigravityAdapter } from '../src/adapters/antigravity.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { install } from '../src/install.ts'

const last = (text: string, lines = 12) => text.split(/\r?\n/).filter(Boolean).slice(-lines).join('\n  ')

test.runIf(process.platform === 'win32')(
  'PROBE the installers of the makers run as files from a folder with a space',
  async () => {
    const dataDir = join(tmpdir(), 'Future Point', 'vecdo')
    mkdirSync(dataDir, { recursive: true })
    process.env.VECDO_HOME = dataDir
    console.log(`PROBE data folder: ${dataDir}`)
    const guard = (command: string[]) => command
    const adapters = {
      claude: new ClaudeAdapter({
        ...{ guard, historyDir: join(dataDir, 'history'), linkDir: join(dataDir, 'links') },
        checkDir: join(dataDir, 'cli'),
      }),
      codex: new CodexAdapter({ guard }),
      antigravity: new AntigravityAdapter({ guard, rootDir: join(dataDir, 'antigravity'), open: () => {} }),
      echo: echoAdapter(),
    }
    // The command lines of the Windows PowerShell that runs a script of an installer, as Windows has them.
    const seen = new Set<string>()
    const watch = setInterval(() => {
      execFile(
        'powershell.exe',
        [
          ...['-NoProfile', '-NonInteractive', '-Command'],
          "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | ForEach-Object { $_.CommandLine }",
        ],
        { windowsHide: true },
        (_, stdout) => {
          for (const line of String(stdout ?? '').split(/\r?\n/)) {
            if (/installers/i.test(line) && !seen.has(line)) {
              seen.add(line)
              console.log(`PROBE command line: ${line}`)
            }
          }
        },
      )
    }, 300)
    const results: string[] = []
    try {
      for (const what of ['claude', 'codex', 'antigravity'] as const) {
        const started = Date.now()
        const result = await install({ what }, { adapters, dataDir })
        const took = Math.round((Date.now() - started) / 1000)
        console.log(
          `PROBE ${what} install ok=${result.ok} in ${took} s${result.help ? ` help=${result.help}` : ''}\n  ${last(result.output)}`,
        )
        const found = await adapters[what].detect()
        console.log(`PROBE ${what} found ${JSON.stringify(found)}`)
        if (found) {
          const ran = spawnSync(found.path, ['--version'], { encoding: 'utf8', timeout: 60_000, windowsHide: true })
          console.log(
            `PROBE ${what} --version exit=${ran.status}${ran.error ? ` error=${ran.error.message}` : ''}\n  ${last(`${ran.stdout}\n${ran.stderr}`, 5)}`,
          )
          results.push(`${what}: install ${result.ok}, --version ${ran.status}`)
        } else results.push(`${what}: install ${result.ok}, not found`)
      }
    } finally {
      clearInterval(watch)
    }
    console.log(`PROBE summary: ${results.join('; ')}`)
    expect.soft(seen.size, 'a command line was seen').toBeGreaterThan(0)
    for (const line of seen) {
      expect.soft(line).toMatch(/-ExecutionPolicy Bypass -File "?[^"]*Future Point[^"]*\.ps1"?/i)
      expect.soft(line).not.toMatch(/-EncodedCommand|\biex\b/i)
    }
    expect(results).toEqual([
      'claude: install true, --version 0',
      'codex: install true, --version 0',
      'antigravity: install true, --version 0',
    ])
  },
  30 * 60_000,
)
