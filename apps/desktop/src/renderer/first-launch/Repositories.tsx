import type { EngineClient } from '@vecdo/client'
import type { GithubRepo } from '@vecdo/protocol'
import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { Since } from '../accounts/SigningIn.tsx'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconPlus from '../assets/icon-plus-14.svg'
import iconRepository from '../assets/icon-repository.svg'
import iconSearch from '../assets/icon-search.svg'
import { copyLabel, GithubSteps, GithubWhy, githubWords } from '../git/ConnectGithub.tsx'
import type { GithubHere } from '../git/useGithub.ts'
import { relativeDay } from '../new-conversation/plan.ts'
import { Button, Icon, StateMark } from '../parts/parts.tsx'
import { thisComputer } from '../where.ts'
import styles from './FirstLaunch.module.css'
import { type Doing, Problem } from './ProjectStep.tsx'
import { Choice, Screen, Way } from './Screen.tsx'
import { folderName, freeName, hasPassword, MOST_REPOS, type RepoRow, repoRows } from './steps.ts'

/** So many repositories are shown before the user searches or asks for more. */
const SHOWN_REPOS = 5
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The repositories of the user on GitHub, once it is connected. `null` until they came. */
function useRepos(client: EngineClient, { name }: GithubHere) {
  const [found, setFound] = useState<GithubRepo[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    if (!name) return
    let gone = false
    setProblem(null)
    client.request('github.repos', {}).then(
      (repos) => !gone && setFound(repos),
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [client, name])
  return name ? { found, problem } : { found: [], problem: null }
}

/** One search over the repositories of this computer and of GitHub, which also takes an address of anywhere else. */
export function Repos({ doing }: { doing: Doing }) {
  const { client, here, github, now, change, busy, problem } = doing
  const { projects } = here
  const { words } = now
  const repos = useRepos(client, github)
  const rows = useMemo(() => repoRows(projects, repos.found ?? [], words), [projects, repos.found, words])
  const isWhole = now.more || words.trim() !== '' || rows.length <= SHOWN_REPOS + 1
  const shown = rows.slice(0, isWhole ? MOST_REPOS : SHOWN_REPOS)
  const picked = shown.find(({ key }) => key === now.picked) ?? shown[0]
  const looks = !here.knowsProjects || (github.name !== null && repos.found === null && !repos.problem)

  /** There is nothing to take yet, so GitHub is the way on, and no row says it once more. */
  const asksGithub = !github.name && !looks && !words.trim() && rows.length === 0
  const toGithub = () => doing.go({ is: 'github' })

  const use = ({ name, path, url }: RepoRow) => {
    if (path) return doing.take(path, true)
    doing.run(async (still) => {
      const folder = await freeName(client, doing.place, folderName(name), false)
      if (!url || !still()) return
      doing.choose({ kind: 'clone', id: crypto.randomUUID(), url, parent: doing.place, name: folder })
    })
  }
  return (
    <Screen
      is="repos"
      title="Which project?"
      text={
        github.name ? (
          <span className={styles.good}>
            <StateMark is="done" />
            <span>GitHub is connected, as {github.name}.</span>
          </span>
        ) : projects.length > 0 ? (
          `These are on ${thisComputer()}. Connect GitHub to search there too.`
        ) : (
          'Connect GitHub to find your projects there, or paste the address of one.'
        )
      }
      onBack={doing.back}
      over={<Problem text={problem} />}
      main={
        asksGithub
          ? { label: github.connecting ? 'Go on with GitHub' : 'Connect GitHub', onPress: toGithub }
          : {
              label: picked ? `Use ${folderName(picked.name)}` : 'Use',
              disabled: busy || !picked,
              onPress: () => picked && use(picked),
            }
      }
    >
      <label className={styles.search}>
        <Icon src={iconSearch} />
        <input
          data-first=""
          className={styles.searchField}
          value={words}
          maxLength={2_000}
          spellCheck={false}
          placeholder="Search your projects, or paste an address"
          aria-label="Search your projects, or paste an address"
          onChange={(event) => {
            change({ words: event.target.value, picked: null })
            doing.onProblem(null)
          }}
        />
      </label>
      <div
        className={shown.length > SHOWN_REPOS + 1 ? styles.scrolls : styles.list}
        role="radiogroup"
        aria-label="Project"
      >
        {shown.map((repo) => (
          <Choice
            key={repo.key}
            group="repos"
            checked={repo === picked}
            icon={iconRepository}
            name={repo.name}
            title={repo.title}
            mid={whereOf(repo)}
            end={repo.at > 0 && relativeDay(repo.at)}
            onPick={() => change({ picked: repo.key })}
          />
        ))}
        {shown.length < rows.length && !isWhole && (
          <button type="button" className={styles.row} onClick={() => change({ more: true })}>
            <Icon src={iconChevronDown} />
            <span className={styles.softName}>Show {rows.length - shown.length} more</span>
          </button>
        )}
        {looks && (
          <p className={styles.row} role="status">
            <StateMark is="works" />
            <span className={styles.softName}>Looking for your projects…</span>
          </p>
        )}
        {shown.length === 0 && !looks && (words.trim() || github.name) && (
          <p className={styles.row}>
            <span className={styles.softName}>
              {hasPassword(words)
                ? 'There is a password or a token in this address. Paste it without that.'
                : words.trim()
                  ? 'No project is called like that. You can also paste its address.'
                  : 'No project was found. You can also paste the address of one.'}
            </span>
          </p>
        )}
        {repos.problem && (
          <p className={styles.row} role="alert">
            <StateMark is="failed" />
            <span className={styles.small}>{repos.problem}</span>
          </p>
        )}
        {!github.name && !asksGithub && (
          <Way
            lead={<Icon src={iconRepository} size={18} />}
            name="Connect GitHub"
            small={
              github.connecting ? (
                <>
                  Waiting for GitHub, <Since at={github.connecting.since} />
                </>
              ) : (
                'To find your projects there too. You do it once.'
              )
            }
            onPress={toGithub}
          />
        )}
      </div>
      <Others doing={doing} />
    </Screen>
  )
}

const whereOf = ({ where, title }: RepoRow) =>
  where === 'here'
    ? `On ${thisComputer()}`
    : where === 'private'
      ? 'GitHub, private'
      : where === 'github'
        ? 'GitHub'
        : title

/** A folder with git that the user has, or a new one. */
const Others = ({ doing }: { doing: Doing }) => (
  <div className={styles.buttons}>
    <Button look="secondary" onClick={() => doing.pick(true)}>
      <span className={styles.withIcon}>
        <Icon src={iconFolder} />
        Choose a folder on {thisComputer()}
      </span>
    </Button>
    <Button look="secondary" onClick={() => doing.go({ is: 'new', parent: null })}>
      <span className={styles.withIcon}>
        <Icon src={iconPlus} size={14} />
        Make a new one
      </span>
    </Button>
  </div>
)

/** Connecting GitHub, which the user begins here, after they read what it lets an agent do. */
export function Github({ doing }: { doing: Doing }) {
  const { github, who, back } = doing
  const { connecting, name, problem, cancelled } = github
  // Connected: the search has their repositories then.
  const goOn = useEffectEvent(() => doing.replace({ is: 'repos' }))
  useEffect(() => {
    if (name) goOn()
  }, [name])
  const words = githubWords(github)
  if (connecting) {
    const waits = connecting.step === 'waits' && connecting.code
    return (
      <Screen
        is={`github ${waits ? waits.code : connecting.step}`}
        {...words}
        beside={
          <>
            <Button look="ghost" onClick={github.stop}>
              Cancel
            </Button>
            <Button look="ghost" onClick={() => doing.replace({ is: 'folder' })}>
              Start with a folder instead
            </Button>
          </>
        }
        main={waits ? { label: copyLabel(github), onPress: github.open } : undefined}
      >
        <GithubSteps github={github} />
      </Screen>
    )
  }
  return (
    <Screen
      is="github"
      {...words}
      onBack={back}
      over={<Problem text={problem && `GitHub is not connected. ${problem}`} />}
      main={{ label: 'Connect GitHub', onPress: github.connect }}
    >
      {cancelled && (
        <p className={styles.note} role="status">
          Cancelled. Nothing was changed.
        </p>
      )}
      <GithubWhy who={who.at} />
    </Screen>
  )
}
