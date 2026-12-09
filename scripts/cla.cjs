// The check of the Contributor License Agreement (CLA.md) for pull requests, which .github/workflows/cla.yml runs with
// actions/github-script. It never runs the code of a pull request: it reads its commits and comments through the API of
// GitHub, and writes a status, one comment and the signatures.
//
// Everyone who wrote a commit of a pull request signs once, with a comment of SIGN_TEXT in a pull request. A signature
// is kept in signatures.json on the branch cla-signatures, by the id of the GitHub account, which stays the same when
// the account is renamed. The status "CLA" of the last commit of the pull request says whether all have signed.

/** The exact words that sign, so that nobody signs by accident. */
const SIGN_TEXT = 'I have read the Vecdo CLA and I agree to it.'
/** The owner of Vecdo signs nothing, also not for the agents that work with the owner's login. */
const OWNERS = ['myatminlu']
const BRANCH = 'cla-signatures'
const FILE = 'signatures.json'
const STATUS = 'CLA'
/** Marks the one comment of this check in a pull request, which is changed instead of adding more. */
const MARK = '<!-- vecdo-cla -->'
/** Tries to save the signatures again when another run saved them meanwhile. */
const SAVE_TRIES = 3

const words = (text) => text.trim().replace(/\s+/g, ' ').replace(/\.$/, '').toLowerCase()
const signs = (body) => words(body ?? '') === words(SIGN_TEXT)

/**
 * Checks the pull requests of the event, `github` and `context` as actions/github-script gives them: the one of a
 * comment, the one whose CI was just requested, or all that are open, for the hourly and the manual run.
 */
module.exports = async function cla({ github, context }) {
  const repo = context.repo
  const results = []
  for (const number of await pullRequestsOf(github, context)) results.push(await check(github, repo, number))
  return results
}

/**
 * Which pull requests the event is about. A run of CI names its pull request only when it comes from this repository,
 * so one from a fork is found by its last commit.
 */
async function pullRequestsOf(github, context) {
  const { payload, repo } = context
  if (payload.issue?.pull_request) return [payload.issue.number]
  if (payload.pull_request) return [payload.pull_request.number]
  const named = payload.workflow_run?.pull_requests ?? []
  if (named.length > 0) return named.map(({ number }) => number)
  const open = await github.paginate(github.rest.pulls.list, { ...repo, state: 'open', per_page: 100 })
  const sha = payload.workflow_run?.head_sha
  return open.filter((pr) => !sha || pr.head.sha === sha).map(({ number }) => number)
}

/** Checks one pull request, and says what it found. */
async function check(github, repo, number) {
  const { data: pr } = await github.rest.pulls.get({ ...repo, pull_number: number })
  if (pr.state !== 'open') return { number, state: 'closed' }
  const document = `${pr.base.repo.html_url}/blob/${pr.base.repo.default_branch}/CLA.md`

  // Who wrote the commits. The owner and bots sign nothing. A commit whose email belongs to no GitHub account cannot
  // be signed for, unless the owner opened the pull request and vouches for it.
  const byOwner = OWNERS.includes(pr.user.login)
  const commits = await github.paginate(github.rest.pulls.listCommits, { ...repo, pull_number: number, per_page: 100 })
  const authors = new Map()
  const unknown = new Set()
  for (const { author, commit } of commits) {
    if (author && (author.type === 'Bot' || OWNERS.includes(author.login))) continue
    if (author) authors.set(author.id, author.login)
    else if (!byOwner) unknown.add(commit.author?.name || commit.author?.email || 'someone')
  }

  const comments = await github.paginate(github.rest.issues.listComments, {
    ...repo,
    issue_number: number,
    per_page: 100,
  })
  const signed = await sign(github, repo, number, authors, comments)
  const missing = [...authors].filter(([id]) => !signed.has(id)).map(([, login]) => login)
  const ok = missing.length === 0 && unknown.size === 0

  const waiting = [...missing.map((login) => `@${login}`), ...unknown]
  const description = ok
    ? authors.size === 0
      ? 'Only the owner of Vecdo and bots wrote it'
      : 'Everyone who wrote it has signed the CLA'
    : `Waiting for ${waiting.join(', ')}`
  await github.rest.repos.createCommitStatus({
    ...repo,
    sha: pr.head.sha,
    context: STATUS,
    state: ok ? 'success' : 'failure',
    description: description.length > 140 ? `${description.slice(0, 139)}…` : description,
    target_url: document,
  })

  const body = ok
    ? `${MARK}\nEveryone who wrote this pull request has signed the [Contributor License Agreement](${document}). Thank you!`
    : [
        MARK,
        `Thank you for this pull request! Before it can be merged, everyone who wrote one of its commits signs the [Contributor License Agreement](${document}) once. You keep the copyright of what you wrote; the agreement lets Vecdo be offered under the AGPL and under commercial licenses. To sign, read it, then write this comment here:`,
        '',
        '```',
        SIGN_TEXT,
        '```',
        '',
        ...(missing.length > 0 ? [`Still to sign: ${missing.map((login) => `@${login}`).join(', ')}`] : []),
        ...(unknown.size > 0
          ? [
              `Commits by ${[...unknown].join(', ')} have an email that belongs to no GitHub account. Add that email to your account, or make the commits again with an email that your account has.`,
            ]
          : []),
      ].join('\n')
  const mine = comments.find((comment) => comment.user?.type === 'Bot' && comment.body?.startsWith(MARK))
  if (mine && mine.body !== body) await github.rest.issues.updateComment({ ...repo, comment_id: mine.id, body })
  // A pull request that needs nothing gets no comment at all.
  else if (!mine && !ok) await github.rest.issues.createComment({ ...repo, issue_number: number, body })
  return { number, state: ok ? 'success' : 'failure', missing, unknown: [...unknown] }
}

/**
 * Saves the signatures that the authors wrote in this pull request, and gives the ids of all who have signed. When
 * another run saved the file meanwhile, it reads it again and tries once more.
 */
async function sign(github, repo, number, authors, comments) {
  for (let attempt = 1; ; attempt++) {
    const { list, sha } = await signatures(github, repo)
    const signed = new Set(list.map(({ id }) => id))
    const added = []
    for (const comment of comments) {
      const id = comment.user?.id
      if (!authors.has(id) || signed.has(id) || !signs(comment.body)) continue
      signed.add(id)
      added.push({
        ...{ id, login: comment.user.login, signedAt: comment.created_at },
        ...{ pullRequest: number, comment: comment.html_url },
      })
    }
    if (added.length === 0) return signed
    try {
      await github.rest.repos.createOrUpdateFileContents({
        ...repo,
        path: FILE,
        branch: BRANCH,
        sha,
        message: `${added.map(({ login }) => login).join(', ')} signed the CLA in #${number}`,
        content: Buffer.from(`${JSON.stringify([...list, ...added], null, 2)}\n`).toString('base64'),
      })
      return signed
    } catch (error) {
      if (![409, 422].includes(error.status) || attempt >= SAVE_TRIES) throw error
    }
  }
}

/** The signatures so far, with the version of the file, which saving it again needs. */
async function signatures(github, repo) {
  try {
    const { data } = await github.rest.repos.getContent({ ...repo, path: FILE, ref: BRANCH })
    return { list: JSON.parse(Buffer.from(data.content, 'base64').toString('utf8')), sha: data.sha }
  } catch (error) {
    if (error.status === 404) return { list: [], sha: undefined }
    throw error
  }
}

module.exports.SIGN_TEXT = SIGN_TEXT
