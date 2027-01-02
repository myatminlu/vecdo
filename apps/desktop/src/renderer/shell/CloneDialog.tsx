import type { EngineClient } from '@vecdo/client'
import type { GithubRepo, Project } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { below, folderOf, shortPath } from '../../shared/paths.ts'
import dialog from '../accounts/AddAccount.module.css'
import { bridge } from '../engine.ts'
import { ConnectGithubDialog } from '../git/ConnectGithubDialog.tsx'
import { isNotConnected } from '../git/useGithub.ts'
import { Button } from '../parts/parts.tsx'
import { theKeychain } from '../where.ts'
import styles from './CloneDialog.module.css'
import { githubRows, repositoryName } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * A repository from its address, or picked from those of the user's GitHub account, cloned into a new folder that the
 * user chooses, which then is a project. Next to the folder of the newest project at first, like ~/Code.
 */
export function CloneDialog({
  client,
  projects,
  onDone,
  onClose,
}: {
  client: EngineClient
  projects: Project[]
  onDone: (project: Project) => void
  onClose: () => void
}) {
  const newest = projects.toSorted((a, b) => (b.usedAt ?? b.createdAt) - (a.usedAt ?? a.createdAt))[0]
  const [url, setUrl] = useState('')
  const [parent, setParent] = useState(newest ? folderOf(newest.path) : (bridge?.home ?? ''))
  const [name, setName] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** The repositories of the user's GitHub account, `null` while they load. */
  const [repos, setRepos] = useState<GithubRepo[] | null>(null)
  const [reposProblem, setReposProblem] = useState<string | null>(null)
  /** GitHub is not connected. The user does that here, in the place of this dialog, which is as it was after it. */
  const [lacksGithub, setLacksGithub] = useState(false)
  const [connects, setConnects] = useState(false)
  const [words, setWords] = useState('')

  useEffect(() => {
    if (connects) return
    let gone = false
    setLacksGithub(false)
    client.request('github.repos', {}).then(
      (found) => !gone && setRepos(found),
      (error: unknown) => {
        if (gone) return
        if (isNotConnected(error)) setLacksGithub(true)
        else setReposProblem(messageOf(error))
      },
    )
    return () => {
      gone = true
    }
  }, [client, connects])
  const rows = githubRows(repos ?? [], words)
  const folder = name ?? repositoryName(url)
  const path = parent && folder ? below(parent, folder) : ''
  const shown = shortPath(path, bridge?.home ?? null)

  const clone = async () => {
    if (!url.trim() || !path || busy) return
    setBusy(true)
    setProblem(null)
    try {
      onDone(await client.request('project.clone', { id: crypto.randomUUID(), url: url.trim(), path }))
    } catch (error) {
      setProblem(messageOf(error))
      setBusy(false)
    }
  }

  if (connects) {
    const back = () => setConnects(false)
    return <ConnectGithubDialog client={client} onDone={back} onBack={back} />
  }
  return createPortal(
    <div className={dialog.dim} data-dim>
      <div className={dialog.dialog} data-dialog role="dialog" aria-modal aria-label="Clone a repository">
        <h2 className={dialog.title}>Clone a repository</h2>
        <label className={dialog.field}>
          <span className={dialog.label}>Address</span>
          <span className={dialog.input}>
            <input
              className={dialog.value}
              value={url}
              placeholder="https://github.com/me/shop.git"
              // biome-ignore lint/a11y/noAutofocus: the address is what the dialog asks first
              autoFocus
              spellCheck={false}
              onChange={(event) => setUrl(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && void clone()}
            />
          </span>
        </label>
        <div className={dialog.field}>
          <span className={dialog.label}>Your repositories on GitHub</span>
          <div className={styles.repos}>
            {lacksGithub ? (
              <div className={styles.connect}>
                <span className={styles.connectText}>Connect GitHub to find them here. You do it once.</span>
                <Button look="secondary" onClick={() => setConnects(true)}>
                  Connect GitHub
                </Button>
              </div>
            ) : (
              <>
                <input
                  className={styles.search}
                  value={words}
                  placeholder="Search repositories"
                  aria-label="Search your repositories on GitHub"
                  spellCheck={false}
                  onChange={(event) => setWords(event.target.value)}
                />
                <div className={styles.list} role="listbox" aria-label="Your repositories on GitHub">
                  {reposProblem && <p className={styles.quiet}>{reposProblem}</p>}
                  {!reposProblem && repos === null && <p className={styles.quiet}>Looking at your repositories…</p>}
                  {repos !== null && rows.length === 0 && (
                    <p className={styles.quiet}>
                      {repos.length > 0
                        ? 'No repository is called like that.'
                        : 'There is no repository in your GitHub account yet.'}
                    </p>
                  )}
                  {rows.map((repo) => (
                    <button
                      key={repo.name}
                      type="button"
                      role="option"
                      aria-selected={repo.url === url}
                      className={repo.url === url ? styles.repoChosen : styles.repo}
                      title={repo.description ?? repo.name}
                      onClick={() => {
                        setUrl(repo.url)
                        setName(null)
                      }}
                    >
                      <span className={styles.repoName}>{repo.name}</span>
                      <span className={styles.repoDetail}>{repo.detail}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
        <div className={styles.place}>
          <label className={`${dialog.field} ${dialog.grow}`}>
            <span className={dialog.label}>In</span>
            <span className={dialog.input}>
              <input
                className={dialog.value}
                value={parent}
                spellCheck={false}
                onChange={(event) => setParent(event.target.value)}
              />
            </span>
          </label>
          {bridge && (
            <Button
              look="secondary"
              onClick={() => void bridge?.pickFolder().then((chosen) => chosen && setParent(chosen))}
            >
              Choose…
            </Button>
          )}
        </div>
        <label className={dialog.field}>
          <span className={dialog.label}>Folder name</span>
          <span className={dialog.input}>
            <input
              className={dialog.value}
              value={folder}
              placeholder="shop"
              spellCheck={false}
              onChange={(event) => setName(event.target.value)}
            />
          </span>
        </label>
        {problem && <p className={dialog.problem}>{problem}</p>}
        <div className={dialog.buttons}>
          <span className={dialog.note}>
            {shown ? `Goes to ${shown}` : `Git signs in as always, with an SSH key or ${theKeychain()}.`}
          </span>
          <Button look="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!url.trim() || !path || busy} onClick={() => void clone()}>
            {busy ? 'Cloning…' : 'Clone'}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
