import { TabStack } from '@/parts/tab-stack'

/** A link that opens the chat of the bot has the first page below it. */
export const unstable_settings = { anchor: 'index' }

export default function HomeStack() {
  return <TabStack large={false} />
}
