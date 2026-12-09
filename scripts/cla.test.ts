import { expect, test } from 'vitest'
import cla from './cla.cjs'

// The check of the CLA against a pretended GitHub, which keeps its comments, statuses and signatures in memory.

type User = { id: number; login: string; type: 'User' | 'Bot' }
type Comment = { id: number; user: User; body: string; created_at: string; html_url: string }
type Signature = { id: number; login: string }

const owner: User = { id: 1, login: 'myatminlu', type: 'User' }
const ana: User = { id: 2, login: 'ana', type: 'User' }
const ben: User = { id: 3, login: 'ben', type: 'User' }
const bot: User = { id: 9, login: 'github-actions[bot]', type: 'Bot' }

const commit = (author: User | null, name = author?.login ?? 'someone') => ({
  author,
  commit: { author: { name, email: `${name}@example.com` } },
})
let ids = 0
const said = (user: User, body: string): Comment => {
  const id = ++ids
  return { id, user, body, created_at: '2026-12-09T08:00:00Z', html_url: `https://github.com/x/pull/7#c${id}` }
}

function github(author: User, commits: ReturnType<typeof commit>[], signatures?: Signature[]) {
  const state = {
    comments: [] as Comment[],
    statuses: [] as { state: string; description: string; sha: string }[],
    file: signatures && { sha: 'v1', list: signatures as object[] },
    saves: 0,
    /** Another run that saves its signature just before this one. */
    other: null as object | null,
  }
  const failed = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status })
  const api = {
    paginate: async (method: (params: object) => Promise<{ data: unknown }>, params: object) =>
      (await method(params)).data,
    rest: {
      pulls: {
        get: async () => ({
          data: {
            ...{ number: 7, state: 'open', user: author, head: { sha: 'head' } },
            base: { repo: { html_url: 'https://github.com/myatminlu/vecdo', default_branch: 'main' } },
          },
        }),
        listCommits: async () => ({ data: commits }),
      },
      issues: {
        listComments: async () => ({ data: [...state.comments] }),
        createComment: async ({ body }: { body: string }) => {
          state.comments.push(said(bot, body))
          return { data: {} }
        },
        updateComment: async ({ comment_id, body }: { comment_id: number; body: string }) => {
          const comment = state.comments.find(({ id }) => id === comment_id)
          if (comment) comment.body = body
          return { data: {} }
        },
      },
      repos: {
        getContent: async () => {
          if (!state.file) throw failed(404)
          const content = Buffer.from(JSON.stringify(state.file.list)).toString('base64')
          return { data: { sha: state.file.sha, content } }
        },
        createOrUpdateFileContents: async ({ sha, content }: { sha?: string; content: string }) => {
          if (state.other) {
            state.file = { sha: 'other', list: [...(state.file?.list ?? []), state.other] }
            state.other = null
          }
          if (sha !== state.file?.sha) throw failed(409)
          state.saves++
          state.file = { sha: `v${state.saves + 1}`, list: JSON.parse(Buffer.from(content, 'base64').toString()) }
          return { data: {} }
        },
        createCommitStatus: async (status: { state: string; description: string; sha: string }) => {
          state.statuses.push(status)
          return { data: {} }
        },
      },
    },
  }
  const run = () =>
    cla({
      github: api,
      context: { repo: { owner: 'myatminlu', repo: 'vecdo' }, payload: { pull_request: { number: 7 } } },
    })
  return { state, run, comment: (user: User, body: string) => state.comments.push(said(user, body)) }
}

test('the owner signs nothing, and a pull request of the owner gets no comment', async () => {
  // A commit whose email belongs to no account is the owner's, like one of an agent with another email.
  const pr = github(owner, [commit(owner), commit(null, 'Agent'), commit(bot)])
  expect(await pr.run()).toMatchObject({ state: 'success' })
  expect(pr.state.statuses).toEqual([
    expect.objectContaining({
      sha: 'head',
      state: 'success',
      description: 'Only the owner of Vecdo and bots wrote it',
    }),
  ])
  expect(pr.state.comments).toEqual([])
})

test('a contributor signs once with the exact words, kept by the id of the account', async () => {
  const pr = github(ana, [commit(ana), commit(owner)])
  await pr.run()
  expect(pr.state.statuses.at(-1)).toMatchObject({ state: 'failure', description: 'Waiting for @ana' })
  expect(pr.state.comments).toHaveLength(1)
  expect(pr.state.comments[0]?.body).toContain(cla.SIGN_TEXT)
  expect(pr.state.comments[0]?.body).toContain('Still to sign: @ana')

  // Other words, or the words of someone who wrote no commit, sign nothing.
  pr.comment(ana, 'I agree')
  pr.comment(ben, cla.SIGN_TEXT)
  await pr.run()
  expect(pr.state.statuses.at(-1)).toMatchObject({ state: 'failure' })
  expect(pr.state.file).toBeUndefined()

  // Case, spaces and the last full stop do not matter.
  pr.comment(ana, '  i have read the Vecdo CLA   and I agree to it ')
  expect(await pr.run()).toMatchObject({ state: 'success', missing: [] })
  expect(pr.state.file?.list).toEqual([
    expect.objectContaining({ id: 2, login: 'ana', pullRequest: 7, signedAt: '2026-12-09T08:00:00Z' }),
  ])
  expect(pr.state.statuses.at(-1)).toMatchObject({
    state: 'success',
    description: 'Everyone who wrote it has signed the CLA',
  })
  // The one comment of the check now says thank you, and no other comment was added.
  expect(pr.state.comments.filter(({ user }) => user.type === 'Bot')).toHaveLength(1)
  expect(pr.state.comments[0]?.body).toContain('has signed')

  // Once is enough.
  await pr.run()
  expect(pr.state.saves).toBe(1)
})

test('a signature of an earlier pull request counts, also after the account was renamed', async () => {
  const pr = github(ana, [commit(ana)], [{ id: 2, login: 'ana-before' }])
  expect(await pr.run()).toMatchObject({ state: 'success' })
  expect(pr.state.saves).toBe(0)
  expect(pr.state.comments).toEqual([])
})

test('a commit of a contributor whose email belongs to no account cannot be signed for', async () => {
  const pr = github(ana, [commit(ana), commit(null, 'Carol')], [{ id: 2, login: 'ana' }])
  expect(await pr.run()).toMatchObject({ state: 'failure', missing: [], unknown: ['Carol'] })
  expect(pr.state.statuses.at(-1)?.description).toBe('Waiting for Carol')
  expect(pr.state.comments[0]?.body).toContain('Commits by Carol have an email that belongs to no GitHub account')
})

test('when another run saved a signature meanwhile, both are kept', async () => {
  const pr = github(ana, [commit(ana)], [])
  pr.state.other = { id: 3, login: 'ben' }
  pr.comment(ana, cla.SIGN_TEXT)
  expect(await pr.run()).toMatchObject({ state: 'success' })
  expect(pr.state.file?.list).toEqual([
    expect.objectContaining({ id: 3, login: 'ben' }),
    expect.objectContaining({ id: 2, login: 'ana' }),
  ])
})
