import Constants from 'expo-constants'
import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { keep, type LookChoice, useKept } from '@/data/kept'
import { type How, howItAsks, isTheUser } from '@/lock/ask'
import { useLook } from '@/look/look'
import { Form, heading, note, row, Section, toggle } from '@/parts/form'
import { useLanguage, useWords } from '@/words'
import { LANGUAGES, type Language } from '@/words/languages'

const LOOKS: readonly LookChoice[] = ['system', 'light', 'dark']

export default function Settings() {
  const look = useLook()
  const t = useWords()
  const [language, speak] = useLanguage()
  const { look: chosen, lock } = useKept()
  const [how, setHow] = useState<How | null>()
  useEffect(() => {
    const find = () => howItAsks().then(setHow, () => {})
    find()
    // Whoever has no passcode yet sets one in the settings of the phone, and comes back.
    const heard = AppState.addEventListener('change', (state) => state === 'active' && find())
    return () => heard.remove()
  }, [])
  // Who finds an open phone could else turn the lock off, or on with a face of their own.
  const turnLock = async (on: boolean) => {
    if (await isTheUser(t, on ? t.lock.turnOn : t.lock.turnOff).catch(() => false)) keep({ lock: on })
  }
  return (
    <Form>
      <Section>
        {heading(t.settings.language, look)}
        {(Object.keys(LANGUAGES) as Language[]).map((one) =>
          row({ key: one, label: LANGUAGES[one], chosen: one === language, onPress: () => speak(one) }, look),
        )}
      </Section>
      <Section>
        {heading(t.settings.look, look)}
        {LOOKS.map((one) =>
          row(
            { key: one, label: t.settings.looks[one], chosen: one === chosen, onPress: () => keep({ look: one }) },
            look,
          ),
        )}
      </Section>
      <Section>
        {heading(t.settings.lock, look)}
        {toggle(t.settings.lockWith(how ? t.lock[how] : t.lock.code), lock, turnLock, look, !how)}
        {note(how === null ? t.settings.noLock : t.settings.lockWhy, look)}
      </Section>
      <Section>
        {heading(t.settings.about, look)}
        {row({ label: t.settings.version, side: Constants.expoConfig?.version ?? '' }, look)}
        {note(`${t.settings.private}\n${t.settings.source}`, look)}
      </Section>
    </Form>
  )
}
