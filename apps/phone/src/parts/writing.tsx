import { View } from 'react-native'
import { useWorld } from '@/data/source'
import { projectColour } from '@/look/look'
import { useWords } from '@/words'
import { Choice } from './choice'
import { AddFiles, Files, type FilesProps } from './composer'
import { Field, type FieldProps } from './field'
import { useSeen } from './floor'
import { Square } from './wordmark'

// What something new is made of, in a sheet that is about it alone: words, files and a project.

/** So much is free above and below a text that is as high as what is seen of its page (`showCursor` of the iPhone). */
const AROUND = 12

/**
 * The words of the user, large, with the whole sheet for them. What is longer than that moves in its field: an iPhone
 * follows the cursor there for each letter, and a page only some of the time. `line`: only a name or an address.
 */
export function Writing({ line = false, onText, ...rest }: FieldProps & { line?: boolean }) {
  const seen = useSeen()
  const minHeight = line ? 52 : 118
  return (
    <Field
      {...rest}
      onText={line ? (words) => onText(words.replace(/\s*\n\s*/g, ' ')) : onText}
      {...(line && { autoCapitalize: 'none', autoCorrect: false, submitBehavior: 'blurAndSubmit' })}
      {...(line && { returnKeyType: 'done' })}
      size="sentence"
      from="top"
      room={{
        ...{ minHeight, maxHeight: seen === undefined ? undefined : Math.max(minHeight, seen - 2 * AROUND) },
        ...{ paddingHorizontal: 4, paddingVertical: 6 },
      }}
    />
  )
}

/** The photos and files that go along with them. */
export function Along(props: FilesProps) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <AddFiles {...props} />
      <View style={{ flex: 1 }}>
        <Files {...props} />
      </View>
    </View>
  )
}

interface InProjectProps {
  /** `null`: none, or one that is not there any more. */
  project: string | null
  /** It may also be for no project. */
  none?: boolean
  onPick: (project: string | null) => void
}

/** Which project it is for. */
export function InProject({ project, none = false, onPick }: InProjectProps) {
  const t = useWords()
  const { projects } = useWorld()
  const names = projects.map(({ name }) => name)
  const place = names.indexOf(project ?? '')
  const from = none ? 1 : 0
  return (
    <Choice
      name={t.project}
      options={none ? [t.ideas.noProject, ...names] : names}
      at={place + from}
      onPick={(at) => onPick(names[at - from] ?? null)}
      before={place >= 0 && <Square colour={projectColour(place)} size={11} />}
    />
  )
}
