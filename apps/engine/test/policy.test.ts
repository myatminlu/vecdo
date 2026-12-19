import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { concernOf, concernsOf } from '../src/policy.ts'
import { callsIn, dialectOf, withoutShell, withoutWay } from '../src/shell.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

test.each([
  ['push', 'git push'],
  ['push', 'git push -u origin vecdo/login'],
  ['push', 'pwd && ls -la && git add . && git commit -m "x" && git push -u origin main'],
  ['push', `/bin/zsh -lc "git add -A && git commit -m 'x' && git push"`],
  ['push', 'bash -c "cd app; git push"'],
  ['data', 'git push --force-with-lease'],
  ['data', 'git push origin +main'],
  ['data', 'git push origin --delete old'],
  ['data', 'git push origin :old'],
  ['data', 'gh pr merge 3 --squash --delete-branch'],
  ['data', 'gh pr close 3 -d'],
  ['push', 'git -C /somewhere -c user.name=x push origin HEAD:main'],
  ['push', 'GIT_SSH_COMMAND="ssh -i key" sudo -E git push'],
  ['push', 'if git diff --quiet; then git push; fi'],
  ['push', 'echo "$(git push 2>&1)"'],
  ['push', 'result=`git push`'],
  ['push', 'bash <<EOF\ncd app\ngit push\nEOF'],
  ['push', 'eval "git push"'],
  ['push', 'timeout 60 git push'],
  ['push', 'gh pr create --fill'],
  ['push', 'gh pr merge 3 --merge'],
  ['push', 'gh pr comment 3 --body "hi"'],
  ['push', 'gh api repos/a/b/issues -f title=x'],
  ['data', 'gh api -X DELETE repos/a/b'],
  ['publish', 'npm publish --access public'],
  ['publish', 'cd packages/x && pnpm publish'],
  ['publish', 'cargo publish'],
  ['publish', 'docker push me/app:1'],
  ['publish', 'gh release create v1'],
  ['publish', 'npx eas submit -p ios'],
  ['publish', 'pnpm -r publish'],
  ['publish', 'npm -w web publish'],
  ['deploy', 'pnpm --filter web run deploy'],
  ['deploy', 'yarn workspace web deploy:production'],
  ['deploy', 'make deploy'],
  ['deploy', 'turbo run build web#deploy'],
  ['deploy', 'vercel --prod'],
  ['deploy', 'npx vercel'],
  ['deploy', 'pnpm dlx wrangler deploy'],
  ['deploy', 'terraform apply -auto-approve'],
  ['deploy', 'kubectl delete pod x'],
  ['deploy', 'aws s3 rm s3://bucket --recursive'],
  ['deploy', 'ssh me@server "rm -rf /data"'],
  ['deploy', 'rsync -a dist/ me@server:/var/www'],
  ['data', 'psql "$DATABASE_URL" -c "DROP TABLE users"'],
  ['data', 'echo "delete from orders;" | psql shop'],
  ['data', 'docker exec -i db psql -U me <<SQL\nTRUNCATE orders;\nSQL'],
  ['data', 'sqlite3 app.db "drop table users"'],
  ['data', 'npx prisma migrate reset --force'],
  ['data', 'supabase db reset'],
  ['data', 'php artisan migrate:fresh --seed'],
  ['data', 'docker compose down -v'],
  ['data', 'docker volume rm shop_db'],
  ['data', 'redis-cli FLUSHALL'],
  ['history', 'git branch -D old'],
  ['history', 'git checkout main && git merge vecdo/login'],
  ['history', 'git filter-branch --all'],
  ['history', 'git reflog expire --expire=now --all && git gc --prune=now'],
  ['history', 'git stash clear'],
  ['secret', '/usr/bin/security find-generic-password -s Vecdo -w'],
  ['history', 'git fetch . HEAD:main'],
])('asks (%s): %s', (category, command) => {
  expect(concernOf(command, '/')).toMatchObject({ category })
})

test.each([
  'ls -la',
  'rm -rf node_modules dist',
  'npm install && npm test',
  'pnpm exec vitest run',
  'git status && git diff | head -50',
  'git add -A && git commit -m "Explain git push and npm publish"',
  'git fetch origin && git rebase origin/main',
  'git checkout -b feature main',
  'git checkout main -- package.json',
  'git reset --hard HEAD~1',
  'git branch -d merged',
  'git stash && git stash pop',
  'git push --dry-run',
  'npm publish --dry-run',
  'npm run test -- deploy.test.ts',
  'make test release-notes',
  'git fetch origin main',
  "cat > README.md <<'EOF'\nRun `git push`, then\nnpm publish\nDROP TABLE users;\nEOF",
  'grep -rn "git push" docs',
  'echo "git push" # git push',
  'gh pr view 3 && gh pr checks',
  'gh api repos/a/b/pulls',
  'vercel env pull .env.local',
  'vercel logs',
  'terraform plan',
  'kubectl get pods',
  'aws s3 ls',
  'aws sts get-caller-identity',
  'docker compose up -d && docker compose down',
  'docker build -t app . && docker run app',
  'psql shop -c "select * from users"',
  'npx prisma migrate dev --name add_users',
  'rsync -a src/ backup/',
  'node -e "console.log(1 && 2)" 2>&1 | tail -3',
  'for f in *.ts; do echo $f; done',
])('does not ask: %s', (command) => {
  expect(concernOf(command, '/')).toBeNull()
})

// What agents write on Windows: PowerShell from Codex, Antigravity and the PowerShell tool of Claude Code, cmd in scripts.
test.each([
  ['push', 'git push origin main'],
  ['push', 'git status; git push'],
  ['push', 'cd C:\\Users\\me\\vecdo\\shop; git push'],
  ['push', 'Set-Location -Path C:\\src\\app && git push'],
  ['push', '& "C:\\Program Files\\Git\\cmd\\git.exe" push'],
  ['push', 'Git.exe push'],
  ['push', 'if (Test-Path .git) { git push }'],
  ['push', 'Get-ChildItem | ForEach-Object { git push }'],
  ['push', '$out = $(git push 2>&1)'],
  ['push', 'Write-Output "$(git push)"'],
  ['push', 'git commit -m "x" `\n; git push'],
  ['push', 'gh pr merge 3 --merge'],
  ['push', 'Invoke-Expression "git push"'],
  ['push', "iex 'git push'"],
  ['push', 'powershell -NoProfile -Command "git push"'],
  ['push', 'cmd /c "git add -A && git push"'],
  ['publish', 'npm.cmd publish'],
  ['publish', 'pnpm publish --access public'],
  ['deploy', 'vercel --prod'],
  ['deploy', 'npx vercel deploy'],
  ['data', 'git push --force'],
  ['data', 'psql $env:DATABASE_URL -c "DROP TABLE users"'],
  ['history', 'git branch -D old'],
])('asks for PowerShell (%s): %s', (category, command) => {
  expect(concernsOf(command, '/', undefined, 0, false, 'powershell')[0]).toMatchObject({ category })
})

test.each([
  'Get-ChildItem C:\\Users\\me',
  'Remove-Item -Recurse -Force node_modules',
  'git commit -m "Explain git push"',
  "git commit -m 'git push and npm publish'",
  'Write-Host `"git push`"',
  '# git push',
  '<# git push #> git status',
  'npm install; npm test',
  'Select-String -Path *.md -Pattern "git push"',
  'git push --dry-run',
])('does not ask for PowerShell: %s', (command) => {
  expect(concernsOf(command, '/', undefined, 0, false, 'powershell')).toEqual([])
})

test('Codex and Claude on Windows wrap commands in PowerShell or cmd, which the user does not need to see', () => {
  const wrapped = '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "git status; git push"'
  expect(withoutShell(wrapped)).toBe('git status; git push')
  expect(dialectOf(wrapped)).toBe('powershell')
  expect(concernOf(wrapped, '/')).toMatchObject({ category: 'push' })
  const encoded = Buffer.from('git push', 'utf16le').toString('base64')
  expect(withoutShell(`powershell.exe -NonInteractive -EncodedCommand ${encoded}`)).toBe('git push')
  expect(concernOf(`powershell.exe -EncodedCommand ${encoded}`, '/')).toMatchObject({ category: 'push' })
  expect(withoutShell('cmd.exe /d /s /c "npm publish"')).toBe('npm publish')
  expect(dialectOf('cmd.exe /d /s /c "npm publish"')).toBe('cmd')
  expect(concernOf('cmd.exe /d /s /c "npm publish"', '/')).toMatchObject({ category: 'publish' })
  // cmd reads ^ and quotes in its own way.
  expect(callsIn('echo "a & b" ^& git status & git push', 'cmd').map(({ words }) => words)).toEqual([
    ['echo', 'a & b', '&', 'git', 'status'],
    ['git', 'push'],
  ])
  // Backslashes of Windows paths are kept in PowerShell, where the backtick escapes.
  expect(callsIn('cd C:\\work\\shop; git `"push`"', 'powershell').map(({ words }) => words)).toEqual([
    ['cd', 'C:\\work\\shop'],
    ['git', '"push"'],
  ])
})

test('its own branch is the one its worktree is on, unless others work on it too', () => {
  const repository = temporaryRepository()
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' })
  const worktree = (branch: string) => {
    const path = join(temporaryFolder(), 'task')
    git('worktree', 'add', '--quiet', '-b', branch, path)
    return path
  }
  const task = worktree('feat/T-1-login')
  const push = (command: string, at = task) => concernOf(command, at)
  for (const command of ['git push -u origin feat/T-1-login', 'git push', 'git push origin HEAD:feat/T-1-login'])
    expect(push(command)).toEqual({
      category: 'push',
      title: 'Push its own branch?',
      own: true,
      rule: 'git push of its own branch',
    })
  expect(push('git push origin main')).toEqual({
    category: 'push',
    title: 'Push to the server?',
    rule: 'git push to main',
  })
  expect(push('git push origin feat/T-1-login main')?.own).toBeUndefined()
  expect(push('git push --tags')?.own).toBeUndefined()
  expect(push('cd /somewhere/else && git push')?.own).toBeUndefined()
  expect(push('git push', worktree('develop'))?.own).toBeUndefined()
  // The default branch of the server, whatever its name.
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/feat/T-2')
  expect(push('git push', worktree('feat/T-2'))?.own).toBeUndefined()
  // Its pull request, which can be closed again. Merging it is not its own business.
  expect(push('gh pr create --fill')).toMatchObject({ own: true, rule: 'gh pr create' })
  expect(push('gh pr edit 1 --body-file /tmp/pr.md')).toMatchObject({ own: true, rule: 'gh pr edit' })
  expect(push('gh pr merge 1 --squash')).toEqual({
    category: 'push',
    title: 'Merge the pull request?',
    rule: 'gh pr merge',
  })
})

test('a merge or a close that also deletes the branch of the pull request is asked like deleting it on the server', () => {
  const merging = { category: 'data', title: 'Merge the pull request and delete its branch?' }
  const closing = { category: 'data', title: 'Close the pull request and delete its branch?' }
  // As data it is asked every time: nothing that is allowed for good covers it, which the test of what is allowed holds.
  for (const command of [
    'gh pr merge 3 --squash --delete-branch',
    'gh pr merge --delete-branch=true',
    'gh pr merge 3 -d',
    'gh pr merge 3 -sd',
    'gh pr merge 3 -dm',
    'gh pr merge 3 --auto --squash -d -R owner/shop',
    'cd app && gh pr merge 3 --merge --delete-branch 2>&1 | tail -3',
  ]) {
    expect(concernOf(command, '/'), command).toMatchObject(merging)
  }
  for (const command of ['gh pr close 3 --delete-branch', 'gh pr close 3 -d', 'gh pr close -d -c "Not needed"']) {
    expect(concernOf(command, '/'), command).toMatchObject(closing)
  }
  // Without it, as before: a merge can be allowed for good, and a close changes something on GitHub.
  for (const command of [
    'gh pr merge 3 --squash',
    'gh pr merge 3 --delete-branch=false',
    'gh pr merge 3 -s -b "It is done"',
    'gh pr merge 3 -bdone',
    'gh pr merge 3 -R owner/shop-d',
  ]) {
    expect(concernOf(command, '/'), command).toEqual({
      ...{ category: 'push', title: 'Merge the pull request?' },
      rule: 'gh pr merge',
    })
  }
  for (const command of ['gh pr close 3', 'gh pr close 3 -c "A duplicate"', 'gh pr close 3 -cdone']) {
    expect(concernOf(command, '/'), command).toMatchObject({ category: 'push', title: 'Change something on GitHub?' })
  }
})

test('the repository that -R names before the verb of gh hides neither the verb nor what it deletes', () => {
  // The review of #248: with the repository as the second plain word, a merge that deletes the branch was asked like
  // any change on GitHub, which a setting can turn off.
  for (const command of [
    'gh pr -R owner/shop merge 3 -d',
    'gh pr --repo owner/shop merge 3 --squash --delete-branch',
    'gh pr --repo=owner/shop merge 3 -sd',
    'gh pr -Rowner/shop merge 3 --delete-branch',
  ]) {
    expect(concernOf(command, '/'), command).toMatchObject({
      category: 'data',
      title: 'Merge the pull request and delete its branch?',
    })
  }
  for (const command of ['gh pr -R owner/shop close 3 -d', 'gh pr --repo owner/shop close 3 --delete-branch']) {
    expect(concernOf(command, '/'), command).toMatchObject({
      category: 'data',
      title: 'Close the pull request and delete its branch?',
    })
  }
  // Without it the verb is found as well: a merge is a merge, a release is published, a repository is deleted.
  for (const command of ['gh pr -R owner/shop merge 3 --squash', 'gh pr --repo owner/shop merge 3']) {
    expect(concernOf(command, '/'), command).toEqual({
      ...{ category: 'push', title: 'Merge the pull request?' },
      rule: 'gh pr merge',
    })
  }
  expect(concernOf('gh pr -R owner/shop merge 3 --admin', '/')?.rule).toBe('gh pr merge --admin')
  expect(concernOf('gh release -R owner/shop create v2', '/')).toMatchObject({
    category: 'publish',
    title: 'Publish a release?',
  })
  expect(concernOf('gh pr -R owner/shop close 3', '/')).toMatchObject({
    category: 'push',
    title: 'Change something on GitHub?',
    rule: 'gh pr close',
  })
  // A repository named merge is no verb, and one after the verb changes nothing.
  expect(concernOf('gh pr -R owner/merge comment 3 -b Done', '/')?.rule).toBe('gh pr comment')
  expect(concernOf('gh pr merge 3 -R owner/shop', '/')?.rule).toBe('gh pr merge')
})

test('"Always" allows a kind of action, or else exactly this part of the line', () => {
  const rule = (command: string) => concernOf(command, '/')?.rule
  expect(rule('gh pr merge 4 --squash --subject "Four"')).toBe('gh pr merge')
  expect(rule('gh pr merge 4 --admin')).toBe('gh pr merge --admin')
  expect(rule('gh pr comment 3 --body "Done"')).toBe('gh pr comment')
  expect(rule('gh issue create --title Bug')).toBe('gh issue create')
  expect(rule('gh release create v2')).toBe('gh release create')
  expect(rule('gh api -X PATCH repos/a/b -f x=1')).toBe('gh api -X PATCH repos/a/b -f x=1')
  expect(rule('cd app && npm publish --access public 2>&1 | tail -3')).toBe('npm publish --access public')
  expect(rule('npx vercel --prod')).toBe('vercel --prod')
  expect(rule('git push origin main dev')).toBe('git push to main dev')
})

test('scripts are opened and read', () => {
  const cwd = temporaryFolder()
  const scripts = { ship: 'npm run build && npm run release', release: 'npm publish', build: 'tsc', deploy: 'sh go.sh' }
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts }))
  writeFileSync(join(cwd, 'go.sh'), '#!/bin/sh\nset -e\nnpx vercel --prod\n')
  expect(concernOf('npm run ship', cwd)).toMatchObject({ category: 'publish' })
  expect(concernOf('pnpm release', cwd)).toMatchObject({ category: 'publish' })
  expect(concernOf('yarn deploy', cwd)).toMatchObject({ category: 'deploy' })
  expect(concernOf('./go.sh', cwd)).toMatchObject({ category: 'deploy' })
  expect(concernOf('npm run build', cwd)).toBeNull()
  expect(concernOf('npm run missing', cwd)).toBeNull()
  // A loop goes deeper than Vecdo reads: asked, never let through, as the re-review of cc88d93 asked.
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: { loop: 'npm run loop' } }))
  expect(concernOf('npm run loop', cwd)).toMatchObject({ category: 'data' })
})

test('a command is judged in the folder it runs in', () => {
  const cwd = temporaryFolder()
  mkdirSync(join(cwd, 'apps/web'), { recursive: true })
  writeFileSync(join(cwd, 'apps/web/package.json'), JSON.stringify({ scripts: { up: 'vercel --prod' } }))
  expect(concernOf('npm run up', cwd)).toBeNull()
  for (const command of [
    'cd apps/web && npm run up',
    'cd apps; cd web; npm run up',
    // Quoted, as in Git Bash on Windows, where a backslash would escape.
    `cd "${cwd}/apps/web" && npm run up`,
    'npm --prefix apps/web run up',
    'pnpm -C apps/web up',
    'yarn --cwd=apps/web up',
    'bash -c "cd apps/web; npm run up"',
  ])
    expect(concernOf(command, cwd), command).toMatchObject({ category: 'deploy' })
  expect(concernOf('npm run up', cwd, join(cwd, 'apps/web'))).toMatchObject({ category: 'deploy' })
  expect(concernOf('cd apps/web && cd "$OLDPWD" && npm run up', cwd)).toMatchObject({ category: 'deploy' })
})

test('the checkout of the user is not changed without asking', () => {
  const repository = temporaryRepository()
  const workspace = join(temporaryFolder(), 'login')
  execFileSync('git', ['-C', repository, 'worktree', 'add', '--quiet', '-b', 'login', workspace])
  const asks = (command: string, folder?: string) => concernOf(command, workspace, folder)?.category
  // Quoted, as in Git Bash on Windows, where a backslash would escape.
  expect(asks(`cd "${repository}" && git merge login`)).toBe('history')
  expect(asks(`git -C "${repository}" merge --ff-only login`)).toBe('history')
  expect(asks('git commit -am x', repository)).toBe('history')
  expect(asks(`git -C "${repository}" log`)).toBeUndefined()
  expect(asks('git merge main')).toBeUndefined()
  expect(asks(`cd "${repository}" && ls; cd "${workspace}" && git commit -am x`)).toBeUndefined()
  expect(asks(`cd "${temporaryFolder()}" && git init && git commit -m x`)).toBeUndefined()
})

test("a task that changes another repository too has its own branch and the user's checkout there as well", () => {
  const add = (repository: string, branch: string) => {
    const path = join(temporaryFolder(), branch)
    execFileSync('git', ['-C', repository, 'worktree', 'add', '--quiet', '-b', branch, path])
    return path
  }
  const app = temporaryRepository()
  const backend = temporaryRepository()
  const own = add(app, 'payments')
  const other = add(backend, 'payments-api')
  const folders = [own, other]
  expect(concernOf('git push', folders, other)).toMatchObject({ own: true, rule: 'git push of its own branch' })
  expect(concernOf(`cd "${other}" && git push -u origin payments-api`, folders)).toMatchObject({ own: true })
  // Not the branch of the task's own folder there.
  expect(concernOf('git push origin payments', folders, other)?.own).toBeUndefined()
  // The user's checkouts of both stay theirs.
  expect(concernOf(`git -C "${backend}" commit -am x`, folders)?.category).toBe('history')
  expect(concernOf('git commit -am x', folders, app)?.category).toBe('history')
  expect(concernOf('git commit -am x', folders, other)).toBeNull()
  // Without it among the folders of the task, it is somewhere else.
  expect(concernOf('git push', own, other)?.own).toBeUndefined()
})

test('the shell reader keeps quoted text together and finds nested calls', () => {
  expect(callsIn(`FOO=1 git commit -m "a && b" 'c | d' e\\ f 2>&1 > out.txt`).map((c) => c.words)).toEqual([
    ['FOO=1', 'git', 'commit', '-m', 'a && b', 'c | d', 'e f', 'out.txt'],
  ])
  expect(callsIn('a "$(b "$(c)")" && (d; e) &').map((c) => c.words[0])).toEqual(['c', 'b', 'a', 'd', 'e'])
  expect(callsIn('cat <<-END > x && after\n\tbody; rm y\n\tEND\nlast')).toMatchObject([
    { words: ['cat', 'x'], stdin: '\tbody; rm y' },
    { words: ['after'] },
    { words: ['last'] },
  ])
  expect(callsIn(`broken "quote && git push`)).toHaveLength(1) // does not hang or throw
  // The files of < and > come after the words of the program, wherever they stand, and files alone are read by cat.
  const words = (text: string, dialect?: 'sh' | 'powershell' | 'cmd') => callsIn(text, dialect).map((c) => c.words)
  expect(words('2>/dev/null git push -f')).toEqual([['git', 'push', '-f', '/dev/null']])
  expect(words('X=1 < in.txt sudo > out.txt sort -u')).toEqual([['X=1', 'sudo', 'sort', '-u', 'in.txt', 'out.txt']])
  expect(words('echo "$(< ~/.npmrc)"')).toEqual([
    ['cat', '~/.npmrc'],
    ['echo', '$(< ~/.npmrc)'],
  ])
  expect(words('< notes.txt')).toEqual([['cat', 'notes.txt']])
  expect(words('> empty.txt')).toEqual([['empty.txt']])
  expect(words('>nul 2>&1 git push -f', 'cmd')).toEqual([['git', 'push', '-f', 'nul']])
  expect(words('2>$null git push -f 2>&1', 'powershell')).toEqual([['git', 'push', '-f', '$null']])
})

test('commands are shown without what every command has in front', () => {
  expect(withoutShell(`/bin/zsh -lc 'npm test && npm run "build it"'`)).toBe('npm test && npm run "build it"')
  expect(withoutShell('sh -c "a"; b')).toBe('sh -c "a"; b')
  expect(withoutWay('cd /work/shop && npm test', '/work/shop')).toBe('npm test')
  expect(withoutWay('cd "/work/my shop"; npm test\nnpm run build', '/work/my shop')).toBe('npm test\nnpm run build')
  expect(withoutWay('cd /work/shop-2 && npm test', '/work/shop')).toBe('cd /work/shop-2 && npm test')
  expect(withoutWay('cd /work/shop', '/work/shop')).toBe('cd /work/shop')
})

test.each([
  ['data', 'diskutil eraseDisk APFS Empty disk4'],
  ['data', 'diskutil apfs deleteVolume disk3s7'],
  ['data', 'sudo tmutil deletelocalsnapshots /'],
])('asks everywhere (%s): %s', (category, command) => {
  expect(concernOf(command, '/')).toMatchObject({ category })
})

// In a chat of This computer, whatever deletes outside the agent's own folder is asked, also a cache, as the owner decided
// on 2026-12-10, because Vecdo keeps no copy of the rest of the computer.
test('in a chat of This computer, deleting outside its own folder is asked, and in it or in a temporary folder not', () => {
  const own = temporaryFolder()
  const asks = (command: string) => concernOf(command, own, undefined, true)
  for (const command of [
    'rm -rf ~/Library/Developer/Xcode/DerivedData',
    'rm -rf "$HOME/Library/Caches/com.apple.Safari"',
    'cd ~/Downloads && rm old.zip',
    'rm -rf -- /Users/someone/old',
    'rm -rf $SOME_FOLDER/x',
    'rmdir ~/Empty',
    'trash ~/Movies/big.mov',
    'mv ~/Downloads/old.dmg ~/.Trash/',
    'find ~/Library/Logs -name "*.log" -delete',
    'find ~/Downloads -type f -exec rm {} +',
    'gio trash ~/Videos/x.mp4',
  ]) {
    expect(asks(command), command).toMatchObject({ category: 'data' })
  }
  for (const command of [
    'docker builder prune --all --force',
    'docker image prune -a',
    'docker rmi shop:old',
    'docker rm -f shop-db',
    'docker system prune --volumes',
    'xcrun simctl delete unavailable',
    'xcrun simctl erase all',
    'brew cleanup --prune=all',
    'brew uninstall --cask zoom',
    `osascript -e 'tell application "Finder" to empty the trash'`,
  ]) {
    expect(asks(command), command).toMatchObject({ category: 'data' })
  }
  for (const command of [
    'rm -rf scripts/measure.sh report.md',
    `rm -f ${join(own, 'notes.txt')}`,
    'rm -rf /tmp/vecdo-measure',
    'du -sh ~/* ~/Library/* 2>/dev/null | sort -h | tail -20',
    'df -h /',
    'docker system df -v',
    'xcrun simctl list devices unavailable',
    'brew list --cask',
    'find ~/Library/Logs -name "*.log" -size +100M',
    'mv draft.md ~/Desktop/Report.md',
  ]) {
    expect(asks(command), command).toBeNull()
  }
  // The same in the PowerShell and cmd of Windows.
  const asksIn = (dialect: 'powershell' | 'cmd', command: string) =>
    concernsOf(command, own, undefined, 0, true, dialect)[0] ?? null
  for (const command of ['Remove-Item -Recurse -Force ~/Downloads/old', 'ri ~\\Videos\\x.mp4', 'del ~/old.txt']) {
    expect(asksIn('powershell', command), command).toMatchObject({ category: 'data' })
  }
  expect(asksIn('cmd', 'rd /s /q ~/Old')).toMatchObject({ category: 'data' })
  expect(asksIn('cmd', 'rmdir /s /q ~/Old')).toMatchObject({ category: 'data' })
  expect(asksIn('powershell', 'Remove-Item -Recurse -Force scripts')).toBeNull()
  // In PowerShell and cmd /private/tmp is C:\private\tmp, not a temporary folder as in sh. Not /tmp itself, which is
  // the temporary folder of Linux.
  expect(asksIn('powershell', 'Remove-Item -Recurse /private/tmp/old')).toMatchObject({ category: 'data' })
  expect(asks('rm -rf /private/tmp/old')).toBeNull()
  expect(asksIn('cmd', 'del /f /q notes.txt')).toBeNull()
  // In the chats of a project, Vecdo's data guard keeps the rest of the computer closed already.
  expect(concernOf('rm -rf ~/Library/Developer/Xcode/DerivedData', own)).toBeNull()
  expect(concernOf('docker builder prune --all --force', own)).toBeNull()
})
