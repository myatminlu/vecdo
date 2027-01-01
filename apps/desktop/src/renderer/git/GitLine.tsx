import { Since } from '../accounts/SigningIn.tsx'
import { bridge } from '../engine.ts'
import { Line, Press } from '../parts/Line.tsx'
import { thisComputer } from '../where.ts'
import type { GitHere } from './useGit.ts'

/**
 * Git, while it comes or did not come, in one line. `asks`: here it is said too that there is none, with the button that
 * gets it. On Windows it comes by itself, so nobody is asked there.
 */
export function GitLine({ git, asks }: { git: GitHere; asks: boolean }) {
  const { there, comes, offer, problem, get } = git
  if (there) return null
  if (comes)
    return (
      <Line mark="works">
        Installing git, which every project needs,{' '}
        {comes.part === null ? <Since at={comes.since} /> : `${Math.floor(comes.part * 100)}%`}. You need not wait for
        it.
      </Line>
    )
  if (problem)
    return (
      <Line mark="failed" buttons={<Press onPress={get}>Try again</Press>}>
        Git could not be installed. {problem}
      </Line>
    )
  if (there !== false || !asks || bridge?.platform === 'win32') return null
  return (
    <Line
      mark="asks"
      buttons={
        offer && (
          <Press main onPress={get}>
            Install git
          </Press>
        )
      }
    >
      Every project needs git, and it is not on {thisComputer()} yet.
      {!offer && ' Install it as your system installs its programs.'}
    </Line>
  )
}
