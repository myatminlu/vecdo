import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ImportedSite, ImportProfile, ImportResult, ImportSite } from '../../shared/cookies.ts'
import dialog from '../accounts/AddAccount.module.css'
import { bridge } from '../engine.ts'
import { Button, CheckBox } from '../parts/parts.tsx'
import { thisComputer } from '../where.ts'
import styles from './ImportDialog.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const cookies = (count: number) => `${count} ${count === 1 ? 'cookie' : 'cookies'}`
const sitesWord = (count: number) => `${count} ${count === 1 ? 'site' : 'sites'}`

/** The sites that are ticked at first: all but those worth a look, like email and banks, and never those Vecdo never takes. */
export const ticked = (sites: ImportSite[]) =>
  new Set(sites.filter(({ kind }) => kind === 'usual').map(({ site }) => site))

/** Whether all the sites in the list that can be chosen are ticked, some of them, or none. */
export function allChosen(shown: ImportSite[], chosen: ReadonlySet<string>): 'all' | 'some' | 'none' {
  const open = shown.filter(({ kind }) => kind !== 'never')
  const ticked = open.filter(({ site }) => chosen.has(site)).length
  if (open.length > 0 && ticked === open.length) return 'all'
  return ticked === 0 ? 'none' : 'some'
}

/**
 * Select all: ticks every site in the list that can be chosen, also email and banks, or takes them all off. With a
 * search, only the sites it shows. Never the sites that Vecdo never takes.
 */
export function chooseAll(shown: ImportSite[], chosen: ReadonlySet<string>, on: boolean): Set<string> {
  const next = new Set(chosen)
  for (const { site, kind } of shown) {
    if (kind === 'never') continue
    if (on) next.add(site)
    else next.delete(site)
  }
  return next
}

/**
 * Brings the sign-ins of the user's own browser into the browser of Vecdo: a profile of Chrome, Brave, Edge, Arc,
 * Vivaldi or Chromium, then its sites, all ticked but email, passwords, sign-in and money, and never Claude, ChatGPT or
 * Google. macOS then asks whether Vecdo may use the key of that browser.
 */
export function ImportDialog({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const imports = bridge?.browser.imports
  const [profiles, setProfiles] = useState<ImportProfile[] | null>(null)
  const [profile, setProfile] = useState<ImportProfile | null>(null)
  const [sites, setSites] = useState<ImportSite[] | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [words, setWords] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)

  useEffect(() => {
    imports?.profiles().then(
      (found) => {
        setProfiles(found)
        if (found.length === 1) setProfile(found[0] ?? null)
      },
      (error: unknown) => setProblem(messageOf(error)),
    )
  }, [imports])

  useEffect(() => {
    if (!imports || !profile) return
    let gone = false
    setSites(null)
    setProblem(null)
    imports.sites(profile.id).then(
      (found) => {
        if (gone) return
        setSites(found)
        setChosen(ticked(found))
      },
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [imports, profile])

  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && !busy && onClose()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [busy, onClose])

  const shown = useMemo(() => {
    const search = words.trim().toLowerCase()
    return (sites ?? []).filter(({ site }) => !search || site.includes(search))
  }, [sites, words])

  const bring = async () => {
    if (!imports || !profile || chosen.size === 0) return
    setBusy(true)
    setProblem(null)
    try {
      setResult(await imports.run(profile.id, [...chosen]))
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  const toggle = (site: string, on: boolean) => {
    const next = new Set(chosen)
    if (on) next.add(site)
    else next.delete(site)
    setChosen(next)
  }

  const body = (() => {
    if (result) {
      return (
        <p className={styles.text}>
          {result.sites === 0
            ? 'No sign-in came in. The browser may have nothing for these sites now.'
            : `Signed in to ${sitesWord(result.sites)} in the browser of Vecdo, with ${cookies(result.cookies)}. Every task uses them, and they last a month at most.`}
          {result.failed > 0 && ` ${cookies(result.failed)} could not be brought in.`}
        </p>
      )
    }
    if (profiles === null) return <p className={styles.text}>Looking for your browsers…</p>
    if (profiles.length === 0) {
      return (
        <p className={styles.text}>
          No profile of Chrome, Brave, Edge, Arc, Vivaldi or Chromium is on {thisComputer()}.
        </p>
      )
    }
    return (
      <>
        <p className={styles.text}>
          The sites you choose open signed in, in every task, apart from your own browser. Their cookies go straight
          into the browser of Vecdo, and last a month at most. Claude, ChatGPT and Google never come along.
        </p>
        {profiles.length > 1 && (
          <div className={styles.profiles}>
            {profiles.map((found) => (
              <button
                key={found.id}
                type="button"
                aria-pressed={found.id === profile?.id}
                className={found.id === profile?.id ? styles.profileChosen : styles.profile}
                onClick={() => setProfile(found)}
              >
                {found.browser} · {found.name}
              </button>
            ))}
          </div>
        )}
        {profile && (
          <div className={styles.sites}>
            <div className={styles.head}>
              <input
                className={styles.search}
                value={words}
                placeholder="Search sites"
                aria-label="Search sites"
                spellCheck={false}
                onChange={(event) => setWords(event.target.value)}
              />
              <span className={styles.count}>
                {chosen.size} of {sitesWord((sites ?? []).filter(({ kind }) => kind !== 'never').length)}
              </span>
            </div>
            {shown.some(({ kind }) => kind !== 'never') && (
              <label htmlFor="import-all" className={styles.all}>
                <CheckBox
                  id="import-all"
                  checked={allChosen(shown, chosen) === 'all'}
                  mixed={allChosen(shown, chosen) === 'some'}
                  disabled={busy}
                  onChange={() => setChosen(chooseAll(shown, chosen, allChosen(shown, chosen) !== 'all'))}
                />
                <span className={styles.siteName}>{words.trim() ? 'Select all that are shown' : 'Select all'}</span>
              </label>
            )}
            <div className={styles.list}>
              {sites === null && !problem && <p className={styles.quiet}>Reading the sites of {profile.name}…</p>}
              {sites !== null && shown.length === 0 && <p className={styles.quiet}>No site is called like that.</p>}
              {shown.map(({ site, cookies: count, kind, why }) => (
                <label
                  key={site}
                  htmlFor={`import-${site}`}
                  className={kind === 'never' ? styles.siteNever : styles.site}
                  title={why ?? undefined}
                >
                  <CheckBox
                    id={`import-${site}`}
                    checked={chosen.has(site)}
                    disabled={kind === 'never' || busy}
                    label={site}
                    onChange={(on) => toggle(site, on)}
                  />
                  <span className={styles.siteName}>{site}</span>
                  {kind === 'sensitive' && <span className={styles.why}>{why}</span>}
                  {kind === 'never' && <span className={styles.never}>Never</span>}
                  <span className={styles.cookies}>{cookies(count)}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        {busy && (
          <p className={styles.text}>
            macOS asks whether Vecdo may use the key of {profile?.browser}'s cookies. Choose Allow.
          </p>
        )}
      </>
    )
  })()

  return createPortal(
    <div className={dialog.dim} data-dim>
      <div className={`${dialog.dialog} ${styles.dialog}`} role="dialog" aria-modal aria-label="Bring in your sign-ins">
        <h2 className={dialog.title}>Bring in your sign-ins</h2>
        {body}
        {problem && <p className={styles.problem}>{problem}</p>}
        <div className={styles.buttons}>
          {result ? (
            <Button
              onClick={() => {
                onDone()
                onClose()
              }}
            >
              Done
            </Button>
          ) : (
            <>
              <Button look="ghost" disabled={busy} onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={busy || !profile || chosen.size === 0} onClick={() => void bring()}>
                {busy ? 'Bringing in…' : `Bring in ${sitesWord(chosen.size)}`}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** The sites that came in, each of which can be taken out of the browser of Vecdo again. */
export function ImportedDialog({ onClose }: { onClose: () => void }) {
  const imports = bridge?.browser.imports
  const [sites, setSites] = useState<ImportedSite[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    imports?.imported().then(setSites, (error: unknown) => setProblem(messageOf(error)))
  }, [imports])
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])
  const remove = (site: string) =>
    imports?.remove(site).then(
      () => setSites((before) => (before ?? []).filter((imported) => imported.site !== site)),
      (error: unknown) => setProblem(messageOf(error)),
    )
  return createPortal(
    <div className={dialog.dim} data-dim>
      <div className={`${dialog.dialog} ${styles.dialog}`} role="dialog" aria-modal aria-label="Sign-ins brought in">
        <h2 className={dialog.title}>Sign-ins brought in</h2>
        <div className={styles.list}>
          {sites?.length === 0 && <p className={styles.quiet}>No sign-in was brought in from another browser.</p>}
          {sites?.map(({ site, browser, at }) => (
            <div key={site} className={styles.site}>
              <span className={styles.siteName}>{site}</span>
              <span className={styles.cookies}>
                {browser}, {new Date(at).toLocaleDateString()}
              </span>
              <button type="button" className={styles.remove} onClick={() => void remove(site)}>
                Take out
              </button>
            </div>
          ))}
        </div>
        {problem && <p className={styles.problem}>{problem}</p>}
        <div className={styles.buttons}>
          <Button onClick={onClose}>Done</Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
