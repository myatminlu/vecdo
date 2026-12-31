import { View } from 'react-native'
import { useWorld } from '@/data/source'
import { projectColour } from '@/look/look'
import { useWords } from '@/words'
import { Choice } from './choice'
import { AddFiles, Files, type FilesProps } from './composer'
import { Field, type FieldProps } from './field'
import { Square } from './wordmark'

// What something new is made of, in a sheet that is about it alone: words, files and a project.

/** The words of the user, large, with the whole sheet for them. `line`: only a name or an address. */
export function Writing({ line = false, ...rest }: FieldProps & { line?: boolean }) {
  return (
    <Field
      {...rest}
      multiline={!line}
      // As high as its words. Without this an iPhone moves them in the field, and not the page to where the user writes.
      scrollEnabled={false}
      {...(line && { autoCapitalize: 'none', autoCorrect: false })}
      size="sentence"
      from="top"
      room={{ minHeight: line ? 52 : 118, paddingHorizontal: 4, paddingVertical: 6 }}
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
