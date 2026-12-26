import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { concernsOf } from '../src/policy.ts'
import type { Dialect } from '../src/shell.ts'

// Where a line of a shell goes, and where its commands run then. Nothing here runs: these are only read.

/** A folder that is not there, and not among the temporary ones, which are free; and as sh writes it. */
const TASK = join(homedir(), 'vecdo-no-such-folder', 'task')
const HERE = TASK.replaceAll('\\', '/')

/** Lines that delete outside of the task, or may. */
const ELSEWHERE: Record<Dialect, string[]> = {
  sh: [
    'pushd ~/Documents; (popd); rm -rf x',
    'pushd ~/Documents; popd | cat; rm -rf x',
    'pushd ~/Documents; popd & rm -rf x',
    'pushd ~/Documents; false && popd; rm -rf x',
    'pushd ~/Documents || popd; rm -rf x',
    'pushd ~/Documents; f() { popd; }; rm -rf x',
    'pushd ~/Documents; if false; then popd; fi; rm -rf x',
    'pushd ~/Documents; echo $(popd); rm -rf x',
    'pushd -n ~/Documents; popd; rm -rf x',
    `cd ~/Documents; (cd ${HERE}); rm -rf x`,
    `cd ~/Documents; false && cd ${HERE}; rm -rf x`,
    `cd ~/Documents; cd ${HERE} | cat; rm -rf x`,
    `cd ~/Documents; cd ${HERE} & rm -rf x`,
    `cd ~/Documents; if a; then cd ${HERE}; else rm -rf x; fi`,
    `cd ~/Documents; for i in; do cd ${HERE}; done; rm -rf x`,
    `cd ~/Documents; while false; do cd ${HERE}; done; rm -rf x`,
    `cd ~/Documents; case a in b) cd ${HERE};; esac; rm -rf x`,
    `cd ~/Documents; case a in b) cd ${HERE};; *) rm -rf x;; esac`,
    `cd ~/Documents; f() { cd ${HERE}; }; rm -rf x`,
    `cd ~/Documents; function f { cd ${HERE}; }; rm -rf x`,
    `cd ~/Documents; f() ( cd ${HERE} ); rm -rf x`,
    `cd ~/Documents; echo $(cd ${HERE}); rm -rf x`,
    `cd ~/Documents; echo \`cd ${HERE}\`; rm -rf x`,
    `cd ~/Documents; cat <(cd ${HERE}); rm -rf x`,
    `cd ~/Documents; echo "$(cd ${HERE})"; rm -rf x`,
    `cd ~/Documents; true || cd ${HERE}; rm -rf x`,
    `cd ~/Documents; { false && cd ${HERE}; }; rm -rf x`,
    `cd ~/Documents; coproc cd ${HERE}; rm -rf x`,
    'f() { rm -rf x; }; cd ~/Documents; f',
    'trap "rm -rf x" EXIT; cd ~/Documents',
    `go() { cd ~/Documents; }; cd ${HERE}; go; rm -rf x`,
    'command cd ~/Documents; rm -rf x',
    'X=1 cd ~/Documents; rm -rf x',
    'time cd ~/Documents; rm -rf x',
    'builtin cd ~/Documents; rm -rf x',
    'for i in 1 2; do rm -rf x; cd ..; done',
    'while true; do cd ..; rm -rf y; done',
    `cd ~/Documents; cd ${HERE}/nope; rm -rf x`,
    'pushd ~/Documents; cd nope && popd; rm -rf x',
    `cd ~/Documents && cd ${HERE}/nope || rm -rf x`,
    'cd "$X"; cd web; rm -rf dist',
    'pushd ~/Documents\nfalse &&\npopd\nrm -rf x',
    'pushd ~/Documents; git status && popd; rm -rf x',
    'pushd ~/Documents; select a in b; do popd; done; rm -rf x',
    'pushd ~/Documents; until true; do popd; done; rm -rf x',
    'pushd ~/Documents; [ -d a ] && { popd; }; rm -rf x',
    'pushd ~/Documents; popd -n; rm -rf x',
    'pushd ~/Documents; a || b && popd; rm -rf x',
    'pushd ~/Documents; a && b && popd; rm -rf x',
    `cd ~/Documents; (cd ${HERE}; exit) ; rm -rf x`,
    'f() { cd ~/Documents || return; }; f; rm -rf x',
    `cd ~/Documents; if cd ${HERE}; then :; fi; (rm -rf ../x)`,
    'pushd ~/Documents; pushd; popd; popd; rm -rf x',
    'eval "cd ~/Documents"; rm -rf x',
    'pushd -n ..; rm -rf x',
    'pushd ~/Documents; pushd +1; popd; popd; rm -rf x',
    `cd ~/Documents; if ! cd ${HERE}; then rm -rf x; fi`,
    `cd ~/Documents; if cd ${HERE}; then ls; else rm -rf x; fi`,
    `cd ~/Documents; ! cd ${HERE} && rm -rf x`,
    `cd ~/Documents; until cd ${HERE}; do rm -rf x; done`,
    `cd ~/Documents; if cd ${HERE}; then ls; elif rm -rf x; then ls; fi`,
    `cd ~/Documents; cd ${HERE} || rm -rf x`,
    `for i in 1 2; do pushd ~/Documents; done; if true; then cd ${HERE}; else cd web; fi; if popd; then true; fi && case a in a) rm -rf x;; esac`,
    'pushd web; pushd web; for i in 1 2 3 4; do pushd ~/Documents; done; popd; popd; rm -rf x',
    'cd a/b/c/d; for i in 1 2 3 4 5; do cd ..; done; rm -rf x',
    'cd a/b/c/d; while cd ..; do ls; done; rm -rf x',
    'cd a/b/c/d; until [ -f package.json ]; do cd ..; done; rm -rf x',
    'cd a/b/c/d; for i in 1 2 3 4 5 6; do rm -rf x; cd ..; done',
    'cd a/b/c/d; for i in 1 2 3; do for j in 1 2; do cd ..; done; done; rm -rf x',
    `true && pushd ~/Documents && cd ${HERE} & wait; rm -rf x`,
    `cd ~/Documents && cd ${HERE} && npm run dev & sleep 2; rm -rf x`,
  ],
  cmd: [
    'pushd %USERPROFILE%\\Documents & if exist nope popd & rd /s /q x',
    'pushd %USERPROFILE%\\Documents & ver > nul || popd & rd /s /q x',
    `cd /d %USERPROFILE%\\Documents & ver > nul && cd /d ${TASK} & rd /s /q x`,
    'pushd %USERPROFILE%\\Documents & if exist nope (popd) & rd /s /q x',
    'pushd %USERPROFILE%\\Documents\nif exist nope (popd) else (echo a)\nrd /s /q x',
    'pushd %USERPROFILE%\\Documents\nif exist nope echo a & popd\nrd /s /q x',
    'pushd %USERPROFILE%\\Documents\ngoto end\npopd\n:end\nrd /s /q x',
    'pushd %USERPROFILE%\\Documents & for %i in (*.no) do popd & rd /s /q x',
    'pushd %USERPROFILE%\\Documents & popd | more & rd /s /q x',
    'pushd %USERPROFILE%\\Documents & @if exist nope popd & rd /s /q x',
    'pushd %USERPROFILE%\\Documents\nif exist nope (cd x) else (rd /s /q x)',
    'pushd %USERPROFILE%\\Documents & cmd /c popd & rd /s /q x',
    'cd a\\b\\c\\d & (for %i in (1 2 3 4 5 6) do cd ..) & rmdir /s /q x',
  ],
  powershell: [
    'pushd ~\\Documents; function f { popd }; rm x -r',
    'pushd ~\\Documents; if ($false) { popd }; rm x -r',
    'pushd ~\\Documents; $b = { popd }; rm x -r',
    'pushd ~\\Documents; Start-Job { popd }; rm x -r',
    'pushd ~\\Documents; try { git status } catch { popd }; rm x -r',
    'cd FileSystem::C:\\Users\\me; git clean -fdx',
    'New-PSDrive Foo FileSystem $HOME; cd Foo:\\; rm Documents -r',
    'New-PSDrive Foo FileSystem $HOME; cd Foo:\\; git clean -fdx',
    'function f { rm x -r }; cd ~\\Documents; f',
    '$b = { rm x -r }; cd ~\\Documents; & $b',
    'Push-Location ~\\Documents -StackName a; Pop-Location; rm x -r',
    'Push-Location -StackName a ~\\Documents; rm x -r',
    'cd FileSystem::~; git clean -fdx',
    'cd Microsoft.PowerShell.Core\\FileSystem::~; rm x -r',
    'cd ~\\Documents; cd Bar:\\; git clean -fdx',
    'pushd ~\\Documents; try { git status; popd } catch {}; rm x -r',
    'pushd ~\\Documents; foreach ($i in $no) { popd }; rm x -r',
    'pushd ~\\Documents; 1..3 | % { popd }; rm x -r',
    'pushd ~\\Documents; gci *.no | ForEach-Object { popd }; rm x -r',
    'pushd ~\\Documents; switch (1) { 2 { popd } }; rm x -r',
    'pushd ~\\Documents; while ($false) { popd }; rm x -r',
    'pushd ~\\Documents; git status && popd; rm x -r',
    'pushd ~\\Documents; git status || popd; rm x -r',
    'pushd ~\\Documents; popd &; rm x -r',
    'pushd ~\\Documents; if ($a) { popd } else { rm x -r }',
    '$ExecutionContext.SessionState.Path.SetLocation("~\\Documents"); rm x -r',
    'pushd ~\\Documents; trap { popd }; rm x -r',
    'pushd ~\\Documents; filter f { popd }; rm x -r',
    'New-PSDrive -Name Foo -PSProvider FileSystem -Root ~\\Documents; Set-Location Foo:; rm x -r',
    'pushd ~\\Documents; Start-ThreadJob { popd }; rm x -r',
    'pushd ~\\Documents; Invoke-Command { if ($a) { popd } }; rm x -r',
    'do { rm x -r; cd .. } while ($true)',
    'pushd ~\\Documents; $x = if ($a) { popd }; rm x -r',
    'pushd ~\\Documents; Register-EngineEvent PowerShell.Exiting -Action { popd }; rm x -r',
    'New-PSDrive Foo FileSystem ..; cd web; cd Foo:\\; rm x -r',
    'iex "cd ~\\Documents"; rm x -r',
    `cd ~\\Documents; try { cd ${TASK} -ErrorAction Stop } catch { rm x -r }`,
    'cd a\\b\\c\\d; 1..6 | % { cd .. }; rm x -r',
    'cd a\\b\\c\\d; while (-not (Test-Path x)) { cd .. }; rm x -r',
    'pushd web; pushd web; foreach ($i in 1..4) { pushd ~\\Documents }; popd; popd; rm x -r',
    'cd a\\b\\c\\d; do { Set-Location .. } until (Test-Path package.json); rm x -r',
    'cd HKCU:\\Software; cd ~; git clean -fdx',
    'cd HKCU:\\Nope; cd ..; git clean -fdx',
    'a || cd HKCU:\\Software; cd ~; git clean -fdx',
    '(cd HKCU:\\Software); a || Push-Location ~ -StackName s\ngit clean -fdx',
  ],
}

/** Lines that delete only in the task, wherever they go in it. */
const INSIDE: Record<Dialect, string[]> = {
  sh: [
    'pushd src && npm test && popd && rm -rf dist',
    'pushd src; npm test; popd; rm -rf dist',
    '(cd src; npm test); rm -rf dist',
    '(cd src && npm test) && rm -rf dist',
    'if [ -d web ]; then cd web; fi; rm -rf dist',
    'cd web && npm run build; cd ..; rm -rf dist',
    'mkdir -p build && cd build && cmake .. && make; cd ..; rm -rf build',
    'cd web || exit 1; rm -rf ../dist',
    'cd web || { echo no; exit 1; }; rm -rf ../dist',
    `cd ${HERE} && rm -rf dist`,
    `cd ${HERE}\nrm -rf dist\nnpm ci`,
    'npm ci && (cd web && npm ci) && rm -rf dist',
    'for p in a b; do (cd packages/a && npm run build); done; rm -rf dist',
    'pushd web > /dev/null && npm run build && popd > /dev/null; rm -rf dist',
    'build() { npm run build; }; build && rm -rf dist',
    'build() { (cd web && npm run build); }; build; rm -rf dist',
    'cd web && rm -rf dist && npm run build && cd .. && git status',
    '[ -d node_modules ] || npm ci; rm -rf dist',
    'cd web; rm -rf dist; cd ../api; rm -rf dist; cd ..; rm -rf build',
    'pushd web && pushd src && popd && popd && rm -rf dist',
    'cd web && npm run build && cd .. && cd api && npm run build; rm -rf dist',
    'test -f a && rm -rf dist || echo no',
    'a=(); cd web; rm -rf ../dist',
    'rm -rf dist | tee log; git status',
    'while read f; do rm -f "dist/x"; done < list',
    `cd ${HERE}/web && npm ci; cd ${HERE}; rm -rf dist`,
    'eval "$(fnm env)"; rm -rf dist',
    'eval "$(direnv hook bash)"; cd web; rm -rf dist',
    `cd ~/Documents; ls; cd ${HERE}; rm -rf x`,
    `cd ~/Documents && ls && cd ${HERE} && rm -rf x`,
    'if cd web; then npm test; else exit 1; fi; rm -rf ../dist',
    'if ! cd web; then exit 1; fi; rm -rf dist',
    'if ! npm test; then rm -rf dist; fi',
    'until curl -s localhost:3000; do sleep 1; done; rm -rf dist',
    'for i in 1 2 3; do cd web; pnpm build; cd ..; done; rm -rf dist',
    'for p in web api; do pushd $p; npm test; popd; done; rm -rf dist',
    'build() { cd web && pnpm build; }; build; rm -rf dist',
    'rm -rf dist; mkdir -p dist/js; cd dist; ls; cd ..; rm -rf x',
    'if [ ! -d build ]; then mkdir build; fi; cd build; cmake ..; cd ..; rm -rf dist',
    'test -d build || mkdir build; cd build; cmake ..; cd ..; rm -rf dist',
    'cd web && npm run dev & sleep 2; rm -rf dist',
    '(cd web && npm run dev) & sleep 2; rm -rf dist',
  ],
  cmd: [
    'pushd src & npm test & popd & rd /s /q dist',
    'pushd src && npm test && popd && rd /s /q dist',
    'if exist dist rd /s /q dist',
    'if exist dist (rd /s /q dist) else (echo no)',
    'cd web && npm run build & cd .. & rd /s /q dist',
    'if exist web (cd web & npm ci & cd ..) & rd /s /q dist',
    'for %i in (a b) do rd /s /q dist',
    'if exist web (cd web & npm ci) & rd /s /q dist',
    'if not exist node_modules npm ci & rd /s /q dist',
    'for %i in (web api) do (pushd %i & npm test & popd) & rmdir /s /q dist',
  ],
  powershell: [
    'Push-Location src; pnpm test; Pop-Location; Remove-Item dist -Recurse',
    'foreach ($d in $dirs) { Push-Location $d; pnpm test; Pop-Location }; Remove-Item dist -Recurse',
    'Push-Location $PSScriptRoot; try { pnpm build } finally { Pop-Location }; Remove-Item dist -Recurse',
    'try { Push-Location web; pnpm build } finally { Pop-Location }; Remove-Item dist -Recurse',
    'if (Test-Path web) { cd web; pnpm build; cd .. }; Remove-Item dist -Recurse',
    'if (Test-Path dist) { Remove-Item dist -Recurse }',
    'cd web; pnpm build; cd ..; rm dist -r',
    'Set-Location web | Out-Null; rm dist -r',
    '$j = Start-Job { Set-Location $using:PWD; pnpm dev }; Remove-Item dist -Recurse',
    'function Clean { Remove-Item dist -Recurse }; Clean',
    'cd web && pnpm build && cd .. && rm dist -r',
    'Get-ChildItem -Directory | ForEach-Object { Push-Location $_.FullName; pnpm test; Pop-Location }; rm dist -r',
    'cd HKCU:\\Software; Get-ChildItem; cd C:',
    'cd FileSystem::web; rm dist -r',
    'try { cd web; pnpm build } catch { Write-Host no }; rm dist -r',
    'foreach ($i in 1..3) { cd web; pnpm build; cd .. }; rm dist -r',
    "foreach ($p in 'web','api') { pushd $p; npm test; popd }; rm dist -r",
  ],
}

const DIALECTS: Dialect[] = ['sh', 'cmd', 'powershell']

const titles = (line: string, dialect: Dialect) =>
  concernsOf(line, TASK, undefined, 0, 'full', dialect)
    .filter(({ told, unread }) => !told && !unread)
    .map(({ title }) => title)

test.each(DIALECTS)('what a line of %s deletes is asked by every place where the line may be', (dialect) => {
  expect(ELSEWHERE[dialect].filter((line) => titles(line, dialect).length === 0)).toEqual([])
})

test.each(DIALECTS)('a line of %s that stays in the task asks nothing', (dialect) => {
  expect(INSIDE[dialect].map((line) => [line, titles(line, dialect)]).filter(([, asked]) => asked?.length)).toEqual([])
})

test('a command that may run in two places is asked once', () => {
  const lines = ['pushd ~/Documents || popd; rm -rf x', 'cd ~/Documents; f() { cd ..; }; rm -rf x']
  for (const line of lines) expect([line, titles(line, 'sh')]).toEqual([line, ['Delete files?']])
})

test('a folder that is not there, and that nothing in the line makes, is not gone to', () => {
  // Beside this file, as the temporary folders are free to delete in.
  const task = mkdtempSync(join(import.meta.dirname, '.places-'))
  try {
    mkdirSync(join(task, 'web'))
    const asked = (line: string) =>
      concernsOf(line, task, undefined, 0, 'full', 'sh').filter(({ told, unread }) => !told && !unread).length > 0
    for (const line of [
      'cd nope; cd ..; rm -rf x',
      'cd nope && ls; cd ..; rm -rf x',
      'mkdir a; cd b; cd ..; rm -rf x',
      'for i in 1 2; do ls; done; cd nope; cd ..; rm -rf x',
      'X=1; cd nope; cd ..; rm -rf x',
      'rm -rf web; cd web; cd ..; rm -rf x',
      'mkdir a; rm -rf a; cd a; cd ..; rm -rf x',
      'mkdir web && cd web; cd ..; rm -rf x',
    ])
      expect([line, asked(line)]).toEqual([line, true])
    for (const line of [
      'cd web; cd ..; rm -rf x',
      'cd web && npm test; cd ..; rm -rf x',
      'mkdir build; cd build; cmake ..; cd ..; rm -rf build',
      'mkdir -p build && cd build && cmake .. && make; cd ..; rm -rf build',
      'npm run build; cd dist; ls; cd ..; rm -rf dist',
    ])
      expect([line, asked(line)]).toEqual([line, false])
  } finally {
    rmSync(task, { recursive: true, force: true })
  }
})

test.each([false, 'full'] as const)('a loop over folders asks nothing', (access) => {
  const asked = (line: string, dialect: Dialect) => concernsOf(line, TASK, undefined, 0, access, dialect)
  for (const line of [
    'for d in packages/*; do (cd "$d" && npm test); done',
    'for d in packages/*/; do cd "$d" && npm run build && cd - > /dev/null; done',
    'for d in packages/*; do (cd "$d" && ls); done; npm test',
  ])
    expect([line, asked(line, 'sh')]).toEqual([line, []])
  expect(asked('for /d %d in (packages\\*) do (cd %d & npm test & cd ..\\..)', 'cmd')).toEqual([])
})

test('many turns of a line end in a place that is not known', () => {
  const turns = Array.from({ length: 12 }, (_, n) => `[ -d a${n} ] && cd a${n}`).join('; ')
  expect(titles(`${turns}; rm -rf x`, 'sh')).toEqual(['Delete files?'])
  const deep = `${'(cd a; '.repeat(1000)}ls${')'.repeat(1000)}; rm -rf x`
  const started = performance.now()
  expect(titles(deep, 'sh')).toEqual(['Delete files?'])
  expect(performance.now() - started).toBeLessThan(process.platform === 'win32' ? 10_000 : 3_000)
})
