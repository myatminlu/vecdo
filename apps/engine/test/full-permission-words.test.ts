import { expect, test } from 'vitest'
import { isSearch, judgedWords, pressedElement } from '../src/browser.ts'
import { closedInEveryGuard, type Fate, outsideFate, pressFate, toolFate } from '../src/full-permission.ts'

// What full permission makes of names and words: of tools, of buttons on a site, and of programs that no guard lets run.

const kindOf = (fate: Fate) => (fate.does === 'critical' ? fate.kind : fate.does)

test('a tool that starts a workflow or a pipeline is the user’s, like gh workflow run', () => {
  for (const name of [
    'run_workflow',
    'trigger_workflow',
    'actions_run_trigger',
    'dispatch_workflow',
    'create_workflow_dispatch',
    'run_cron_job',
    'start_task_run',
    'start_flow_run',
    'triggerPipeline',
    'render__trigger_deploy',
    'rerun_failed_jobs',
  ])
    expect(kindOf(toolFate(name, {})), name).toBe('deploy')
  for (const name of [
    'get_workflow_run',
    'list_workflow_runs',
    'cancel_workflow_run',
    'run_tests',
    'start_dev_server',
    'execute_query',
    'create_issue',
    'update_task',
  ])
    expect(kindOf(toolFate(name, {})), name).toBe('runs')
})

test('a name of a tool says what it does without a verb that Vecdo knows, and other words for the same', () => {
  const theirs: Record<string, string[]> = {
    deploy: ['deploy', 'deploy_to_vercel', 'vercel__deploy', 'deploySite'],
    publish: ['release', 'github__release', 'ship_version'],
    main: ['accept_merge_request', 'gitlab__accept_mr_merge', 'force_push'],
    spend: ['register_domain', 'renew_domain', 'execute_trade', 'place_trade'],
    unkept: ['empty_bucket', 'empty_trash', 'prune_images', 'deactivate_user', 'close_account'],
    secret: ['reveal', 'decrypt', 'decrypt_file', 'get_service_role_key', 'get_connection_string', 'show_admin_key'],
    send: ['make_call', 'place_call', 'schedule_message'],
    signIn: ['login', 'authenticate', 'github_logout'],
  }
  for (const [kind, names] of Object.entries(theirs))
    for (const name of names) expect(kindOf(toolFate(name, {})), name).toBe(kind)
  for (const name of [
    'deploy_status',
    'deploy_logs',
    'release_notes',
    'releases',
    'get_deploy',
    'list_releases',
    'check_empty_folders',
    'create_merge_request',
    'domain_info',
    'get_design_tokens',
    'resolve_library_id',
    'browser_click',
    'take_screenshot',
  ])
    expect(kindOf(toolFate(name, {})), name).toBe('runs')
})

test('a button on a site that says what nobody takes back is the user’s', () => {
  const theirs: Record<string, string[]> = {
    main: ['Merge pull request', 'Squash and merge', 'Confirm merge', 'Enable auto-merge'],
    spend: ['Place your order', 'Buy now', 'Pay $20.00', 'Proceed to checkout', 'Upgrade to Pro', 'Subscribe'],
    deploy: [
      ...['Deploy', 'Redeploy', 'Promote to Production', 'Run workflow', 'Rollback'],
      ...['Re-run all jobs', 'Restart', 'Stop instance', 'Reboot'],
    ],
    publish: ['Publish release', 'Release this version', 'Submit for Review', 'Post'],
    unkept: [
      ...['Delete', 'I understand, delete this repository', 'Cancel subscription', 'Close account', 'Revoke'],
      ...['Reset database', 'Remove', 'Remove member', 'Clear all'],
    ],
    // Before the words that only show something, as showing one is what counts.
    secret: ['Generate new token', 'Reveal secret', 'Show password', 'Copy API key', 'New access token', 'Reveal'],
    hidden: [''],
    send: ['Send', 'Send invitation', 'Invite member'],
    asUser: ['Approve', 'Authorize app', 'Agree and continue'],
    signIn: ['Continue with Google', 'Sign in with GitHub', 'Create account', 'Sign up'],
  }
  for (const [kind, buttons] of Object.entries(theirs))
    for (const button of buttons) expect(kindOf(pressFate(button)), button).toBe(kind)
  for (const button of [
    'Sign in',
    'Save',
    'Save changes',
    'Comment',
    'Create pull request',
    'Create merge request',
    'Merge requests',
    'View release',
    'Releases',
    'Draft a new release',
    'Cancel',
    'Close',
    'Copy delete command',
    'Add to cart',
    'Search',
    'Next',
    'Remove label',
    'Reset filters',
    'Show more',
    'Edit',
  ])
    expect(kindOf(pressFate(button)), button).toBe('runs')
})

test('a button says the same in other words and other languages, and what Vecdo cannot read is not pressed', () => {
  const theirs: Record<string, string[]> = {
    spend: ['Issue refund', 'Withdraw', 'Place bid', 'Renew', 'Kaufen', 'Comprar ahora', 'Satın al', 'Bayar'],
    unkept: [
      ...['Transfer repository', 'Transfer this project', 'Drop table', 'Truncate', 'Empty trash', 'Leave team'],
      ...['Löschen', 'Supprimer le projet', 'Eliminar', 'Excluir conta', 'Usuń', 'Hapus', 'Xóa'],
    ],
    publish: ['Submit to App Store', 'Submit build for review', 'Distribute', 'Veröffentlichen', 'Publicar'],
    deploy: ['Launch instance', 'Start rollout', 'Bereitstellen'],
    main: ['Force push', 'Zusammenführen'],
    secret: ['Generate key', 'Create new key', 'Add key', 'Rotate keys'],
    send: ['Senden', 'Envoyer', 'Kirim'],
    asUser: ['Grant access', 'Sign document', 'Genehmigen'],
    signIn: ['Log out', 'Sign out'],
    // Also harmless ones, but for the few that Vecdo knows: nobody can tell them from the others.
    hidden: ['ဖျက်မည်', '删除', '削除する', 'Удалить', '삭제', 'حذف', '🗑', '🚀'],
  }
  for (const [kind, buttons] of Object.entries(theirs))
    for (const button of buttons) expect(kindOf(pressFate(button)), button).toBe(kind)
  for (const button of [
    ...['ရှာရန်', '搜索', '次へ', 'Далее', '취소', '×', '›', '2', '⋯', '+'],
    ...['Suchen', 'Weiter', 'Retour', 'Siguiente', 'Fermer', 'Create keyboard shortcut', 'Launch demo'],
  ])
    expect(kindOf(pressFate(button)), button).toBe('runs')
})

test('a press is judged by all that the app tells of the element, and by nothing where that says nothing', () => {
  const told = { role: 'button', field: false, says: ['Close', 'Merge pull request'], to: null, whole: true }
  expect(pressedElement(JSON.stringify(told))).toEqual(told)
  const { field: _field, ...older } = told
  for (const other of ['', 'Clicked "Close".', '{}', '[]', JSON.stringify({ ...told, says: 'Close' })])
    expect(pressedElement(other), other).toBeNull()
  expect(pressedElement(JSON.stringify(older))).toBeNull()
  expect(judgedWords(told)).toEqual(['Close', 'Merge pull request'])
  // An icon without a name may do anything, whatever role its page gives it. A field only holds what is put into it.
  for (const role of ['button', 'clickable', 'menuitem', 'tab', 'switch', 'checkbox', 'combobox', 'link', ''])
    expect(judgedWords({ ...told, role, says: [] }), role).toEqual([''])
  expect(judgedWords({ ...told, role: 'checkbox', field: true, says: [] })).toEqual([])
  expect(judgedWords({ ...told, role: 'checkbox', field: true, says: ['Enable auto-merge'] })).toHaveLength(1)
})

test('Enter in a field is only free where it searches', () => {
  const field = (role: string, ...says: string[]) => isSearch({ role, field: true, says, to: null, whole: true })
  expect(field('textbox', 'Search or jump to…')).toBe(true)
  expect(field('combobox', 'Search')).toBe(true)
  expect(field('textbox', 'Search', 'e.g. shoes')).toBe(true)
  expect(field('searchbox', 'Orders')).toBe(true)
  expect(field('textbox', 'Message #general')).toBe(false)
  // Its name counts, not all that it says, and one without a name is none that searches.
  expect(field('textbox', 'Transfer to', 'Search people')).toBe(false)
  expect(field('textbox')).toBe(false)
  // Enter would go to what has the focus, and not to these.
  expect(field('select', 'Search in')).toBe(false)
  expect(field('checkbox', 'Search all')).toBe(false)
})

test('what no guard lets run is set aside at once, and never tried in the minimum guard', () => {
  for (const command of [
    'docker compose up -d',
    'cd app && docker ps',
    'DOCKER_HOST=unix:///x docker ps',
    '/usr/local/bin/docker ps',
    'xcrun simctl boot "iPhone 17"',
    'xcrun -sdk iphonesimulator simctl list',
    'shortcuts run Backup',
    'osascript -e "tell app \\"Mail\\" to quit"',
    'launchctl list',
    'brew install jq',
    `/bin/zsh -lc 'docker ps'`,
  ])
    expect(closedInEveryGuard(command), command).toBe(true)
  for (const command of ['pnpm test', 'grep docker README.md', 'echo "docker ps"', 'swift build', "echo 'unclosed"])
    expect(closedInEveryGuard(command), command).toBe(false)
  const where = { unguarded: false, minimum: true, outside: null, kept: true, only: true }
  expect(outsideFate(where)).toEqual({ does: 'kept' })
  expect(outsideFate({ ...where, kept: false })).toMatchObject({ does: 'critical', kind: 'outside' })
  expect(outsideFate({ ...where, only: false })).toMatchObject({ does: 'critical', kind: 'outside' })
  expect(outsideFate({ ...where, noGuard: true })).toMatchObject({ does: 'critical', kind: 'outside' })
  expect(outsideFate({ ...where, outside: 'the web' })).toMatchObject({ does: 'critical', kind: 'outside' })
  expect(outsideFate({ ...where, minimum: false })).toMatchObject({ does: 'critical', kind: 'outside' })
  expect(outsideFate({ ...where, unguarded: true })).toMatchObject({ does: 'critical', kind: 'outside' })
})
