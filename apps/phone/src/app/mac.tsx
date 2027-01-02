import { useRouter } from 'expo-router'
import { setBoard } from '@/data/board'
import { forgetUnsent } from '@/data/drafts'
import { keep } from '@/data/kept'
import { useSource, useWorld } from '@/data/source'
import { NO_FILTER } from '@/data/views'
import { ask } from '@/lock/question'
import { useLook } from '@/look/look'
import { Form, heading, note, row, Section, toggle } from '@/parts/form'
import { useWords } from '@/words'
import { moment } from '@/words/time'

/** The computer that this phone shows, and what a phone may do with one. */
export default function Mac() {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const source = useSource()
  const { computer } = useWorld()
  const here = computer.is === 'here'
  const stands = here ? t.mac.here : [t.mac.gone, t.mac.since(moment(computer.lastAt, Date.now()))].join(' · ')

  const leave = () =>
    ask({
      ...{ title: t.mac.leave, why: t.mac.leaveAsk, cancel: t.cancel, yes: t.mac.leave },
      act() {
        forgetUnsent()
        setBoard({ filter: NO_FILTER, goTo: null })
        keep({ shows: 'nothing' })
      },
    })
  return (
    <Form>
      <Section>
        {row({ key: 'mac', label: t.mac.demo, icon: here ? 'mac' : 'macAway', under: stands }, look)}
        {note(t.mac.demoWhy, look)}
      </Section>
      <Section>
        {toggle(t.mac.sleep, !here, (on) => source.sleep(on), look)}
        {note(t.mac.sleepWhy, look)}
      </Section>
      <Section>
        {heading(t.mac.sees, look)}
        {t.mac.may.map((label) => row({ label, icon: 'done' }, look))}
      </Section>
      <Section>
        {heading(t.mac.onlyThere, look)}
        {t.mac.mayNot.map((label) => row({ label, icon: 'lock' }, look))}
      </Section>
      <Section>
        {row({ label: t.connect.title, icon: 'link', onPress: () => router.navigate('/connect') }, look)}
        {row({ label: t.mac.leave, icon: 'leave', severe: true, onPress: leave }, look)}
      </Section>
    </Form>
  )
}
