import { useLocalSearchParams } from 'expo-router'
import { BotPage } from '@/parts/bot-page'

/** The chat of the bot over a task or a question, to ask about that. */
export default function AskBot() {
  const { about } = useLocalSearchParams<{ about: string }>()
  return <BotPage about={about} />
}
