import type { EngineClient } from '@vecdo/client'
import { useEffect, useEffectEvent } from 'react'
import { createPortal } from 'react-dom'
import dialog from '../accounts/AddAccount.module.css'
import { Button } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import { copyLabel, GithubSteps, GithubWhy, githubWords } from './ConnectGithub.tsx'
import { useGithub } from './useGithub.ts'

/**
 * Connecting GitHub from a list of the user's repositories, for whoever has none there because it is not connected. The
 * user begins it here, after they read what it lets an agent do. `onDone`: it is connected, so the list has them now.
 */
export function ConnectGithubDialog({
  client,
  onDone,
  onBack,
}: {
  client: EngineClient
  onDone: () => void
  onBack: () => void
}) {
  const github = useGithub(client)
  const { connecting, name, problem, cancelled } = github
  const code = connecting?.step === 'waits' ? connecting.code : null
  const meant = useMeant(code?.code ?? connecting?.step ?? '')
  const done = useEffectEvent(onDone)
  useEffect(() => {
    if (name) done()
  }, [name])

  const back = connecting ? github.stop : onBack
  const escaped = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    back()
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => escaped(event)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const { title, text } = githubWords(github)
  return createPortal(
    <div className={dialog.dim} data-dim>
      <div ref={meant} className={dialog.dialog} data-dialog role="dialog" aria-modal aria-label="Connect GitHub">
        <h2 className={dialog.title}>{title}</h2>
        <p className={dialog.how}>{text}</p>
        {connecting ? <GithubSteps github={github} /> : <GithubWhy who="An agent" />}
        {!connecting && problem && (
          <p className={dialog.problem} role="alert">
            GitHub is not connected. {problem}
          </p>
        )}
        <div className={dialog.buttons}>
          <span className={dialog.note} role="status">
            {!connecting && cancelled && 'Cancelled. Nothing was changed.'}
          </span>
          <Button look="secondary" onClick={back}>
            {connecting ? 'Cancel' : 'Back'}
          </Button>
          {!connecting && <Button onClick={github.connect}>Connect GitHub</Button>}
          {code && <Button onClick={github.open}>{copyLabel(github)}</Button>}
        </div>
      </div>
    </div>,
    document.body,
  )
}
