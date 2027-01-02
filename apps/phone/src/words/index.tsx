import { createContext, type PropsWithChildren, use } from 'react'
import { keep, useKept } from '@/data/kept'
import { WORDS } from './all'
import type { Words } from './en'
import { DEFAULT_LANGUAGE, type Language } from './languages'

const Spoken = createContext<Language>(DEFAULT_LANGUAGE)

export function Speaks({ children }: PropsWithChildren) {
  return <Spoken value={useKept().language}>{children}</Spoken>
}

export const useWords = (): Words => WORDS[use(Spoken)]
export const useLanguage = (): [Language, (language: Language) => void] => [
  use(Spoken),
  (language) => keep({ language }),
]
