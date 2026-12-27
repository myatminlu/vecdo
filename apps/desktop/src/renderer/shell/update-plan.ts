import type { DownloadProgress, UpdateStatus } from '../../shared/updates.ts'
import { formatBytes } from '../settings/storage.ts'

// What the window says about the updates of Vecdo, without React, so that tests can check it.

const tasks = (count: number) => (count === 1 ? '1 task' : `${count} tasks`)

/** The card above Settings in the sidebar, or `null` for none. `close` puts an × in it instead of a button. */
export interface UpdateCardText {
  title: string
  detail: string
  /** The detail opens the page of the release. */
  whatsNew: boolean
  button: string | null
  /** The button looks for the new version again, instead of restarting. */
  again?: boolean
  close: boolean
}

/** The page of a release has the installer too, for a user whose Vecdo cannot install it itself. */
const BY_HAND = 'Download it yourself'

/** How many downloads break off, one after the other, before the sidebar says so: one is often only the network. */
const TOLD_AFTER = 2

/** The version whose page the card and the row open. */
export const pageVersion = ({ state, notInstalled, version }: UpdateStatus): string =>
  state.kind === 'ready' ? state.version : (notInstalled ?? version)

export function updateCard(status: UpdateStatus | null): UpdateCardText | null {
  if (!status) return null
  const { state, waitingFor, updatedFrom, notInstalled, version } = status
  const missed = { title: `Vecdo ${notInstalled} was not installed`, detail: BY_HAND, whatsNew: true }
  if (state.kind === 'ready' && state.version === notInstalled && !waitingFor)
    return { ...missed, button: 'Try again', close: false }
  if (state.kind === 'ready') {
    return waitingFor
      ? {
          title: `Restarts after ${tasks(waitingFor)}`,
          detail: `Vecdo ${state.version} is ready`,
          whatsNew: false,
          button: 'Now',
          close: false,
        }
      : {
          title: `Vecdo ${state.version} is ready`,
          detail: "What's new",
          whatsNew: true,
          button: 'Restart',
          close: false,
        }
  }
  if (state.kind === 'elsewhere') {
    return waitingFor
      ? {
          title: `Moves after ${tasks(waitingFor)}`,
          detail: 'Vecdo updates only in Applications',
          whatsNew: false,
          button: 'Now',
          close: false,
        }
      : {
          title: 'Move to Applications',
          detail: 'Vecdo updates only there',
          whatsNew: false,
          button: 'Move',
          close: false,
        }
  }
  if (notInstalled) return { ...missed, button: null, close: true }
  if (state.kind === 'failed' && (state.brokeOff ?? 0) >= TOLD_AFTER) {
    return {
      title: 'Vecdo could not update',
      detail: 'The download broke off',
      ...{ whatsNew: false, button: 'Try again', again: true, close: false },
    }
  }
  if (updatedFrom)
    return { title: `Vecdo is now ${version}`, detail: "What's new", whatsNew: true, button: null, close: true }
  return null
}

/** What the dialog asks when tasks run and the user wants to restart, or to move the app. */
export function restartQuestion(
  running: number,
  { move, goOnAfterRestart }: { move: boolean; goOnAfterRestart: boolean },
): { title: string; text: string; later: string; now: string } {
  const one = running === 1
  const stops = `${move ? 'Moving Vecdo' : 'Restarting'} now stops ${one ? 'it' : 'them'}.`
  const goesOn = goOnAfterRestart
    ? `${one ? 'It goes on by itself' : 'They go on by themselves'} where ${one ? 'it' : 'they'} stopped when Vecdo is back.`
    : `${one ? 'It goes on' : 'They go on'} where ${one ? 'it' : 'they'} stopped with Continue.`
  return {
    title: `${tasks(running)} ${one ? 'is' : 'are'} working`,
    text: `${stops} ${goesOn}`,
    later: one ? 'When it is done' : 'When they are done',
    now: move ? 'Move now' : 'Restart now',
  }
}

/**
 * What a restart would cut off besides the tasks, which nobody is asked about else: a sign-in that waits in the browser,
 * or an agent that is being installed. `null` for nothing.
 */
export function cutsOff({ signIns, installs }: { signIns: number; installs: string[] }): string | null {
  const said = [
    signIns > 0 &&
      `${signIns === 1 ? 'A sign-in still waits' : `${signIns} sign-ins still wait`} for your browser. Restarting now ends ${signIns === 1 ? 'it' : 'them'}, and you sign in again when Vecdo is back.`,
    installs.length > 0 &&
      `${installs.join(' and ')} ${installs.length === 1 ? 'is' : 'are'} still being installed. Restarting now stops that, and you install again when Vecdo is back.`,
  ].filter(Boolean)
  return said.length > 0 ? said.join(' ') : null
}

/** How long ago something was, like "12 minutes ago". */
export function agoText(then: number, now: number): string {
  const minutes = Math.floor((now - then) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1 day ago' : `${days} days ago`
}

/** The row of Settings › General › Updates with the version: what it says, and its button, `null` for none. */
export interface UpdateRowText {
  name: string
  detail: string
  whatsNew: boolean
  /** What the link to the page of the release says, when it is not "What's new". */
  link?: string
  button: { label: string; disabled: boolean; does: 'check' | 'restart' | 'move' } | null
  /** The detail is long, like a message of an error, and wraps. */
  wrap: boolean
  /** How much of a download is there, from 0 to 1, for the bar under the detail. */
  done?: number
}

/** A download in words, like "12 MB of 211 MB", and how much of it is there. A delta is small, so it has its own size. */
function downloadText({ version, received, total }: DownloadProgress) {
  const done = total > 0 ? Math.min(received / total, 1) : 0
  const name = version ? `Vecdo ${version}` : 'the new version'
  // All there, it is still checked and unpacked, which takes a moment for the whole app.
  if (done === 1)
    return { done, label: 'Preparing…', detail: `Downloaded ${formatBytes(total)}. Checking and unpacking ${name}…` }
  return {
    done,
    // Never 100% before it is.
    label: `Downloading ${Math.floor(done * 100)}%`,
    detail: `Downloading ${name} · ${formatBytes(received)} of ${formatBytes(total)}`,
  }
}

const stillHere = (version: string) =>
  `You still use ${version}, and nothing is lost. Something on this computer stopped the installation, like a virus scanner, or a program that uses files of Vecdo.`

export function updateRow(status: UpdateStatus, now: number): UpdateRowText {
  const { state, version, checkedAt, waitingFor, notInstalled } = status
  const plain = { name: `Vecdo ${version}`, whatsNew: false, wrap: false }
  const check = () => ({ label: 'Check now', disabled: false, does: 'check' as const })
  /** The button says itself what goes on, where the user just clicked. */
  const busy = (label: string) => ({ label, disabled: true, does: 'check' as const })
  switch (state.kind) {
    case 'unsupported':
      return {
        ...plain,
        detail:
          state.why === 'built-here'
            ? 'This copy was built on this computer, so it does not update itself.'
            : 'Vecdo does not update itself on this system yet.',
        button: null,
      }
    case 'elsewhere':
      return {
        ...plain,
        detail: waitingFor
          ? `It moves to Applications after ${tasks(waitingFor)}.`
          : 'It updates itself only from the Applications folder.',
        button: { label: waitingFor ? 'Move now' : 'Move to Applications', disabled: false, does: 'move' },
      }
    case 'idle':
      if (notInstalled) {
        const detail = `Vecdo ${notInstalled} was not installed. ${stillHere(version)}`
        return { ...plain, detail, whatsNew: true, link: BY_HAND, button: check(), wrap: true }
      }
      return {
        ...plain,
        detail: checkedAt ? `Up to date. Checked ${agoText(checkedAt, now)}.` : 'Not checked yet.',
        button: check(),
      }
    case 'checking':
      return { ...plain, detail: 'Looking for a new version…', button: busy('Checking…') }
    case 'downloading': {
      if (!state.progress) return { ...plain, detail: 'Downloading the new version…', button: busy('Downloading…') }
      const { done, label, detail } = downloadText(state.progress)
      return { ...plain, detail, button: busy(label), done }
    }
    case 'failed':
      return {
        ...plain,
        detail: state.brokeOff
          ? `Could not download the new version: ${state.message}`
          : `Could not look for a new version: ${state.message}`,
        button: check(),
        wrap: true,
      }
    case 'ready':
      if (state.version === notInstalled && !waitingFor) {
        return {
          name: `Vecdo ${state.version} was not installed`,
          detail: stillHere(version),
          ...{ whatsNew: true, link: BY_HAND, wrap: true },
          button: { label: 'Try again', disabled: false, does: 'restart' },
        }
      }
      return {
        name: `Vecdo ${state.version} is ready`,
        detail: waitingFor ? `It restarts after ${tasks(waitingFor)}.` : `You use ${version}.`,
        whatsNew: !waitingFor,
        button: { label: waitingFor ? 'Restart now' : 'Restart', disabled: false, does: 'restart' },
        wrap: false,
      }
  }
}
