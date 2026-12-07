import type { Chat, Family } from '@vecdo/protocol'
import dotRunning from '../assets/dot-tab-running.svg'
import dotWaiting from '../assets/dot-tab-waiting.svg'
import iconPlus from '../assets/icon-plus.svg'
import { Icon, Tile } from '../parts/parts.tsx'
import styles from './TabBar.module.css'

/** A tab above the chat: an open task, or a new conversation that is not sent yet. */
export interface TabItem {
  id: string
  title: string
  /** The account of the last turn, as a letter tile. */
  account: { label: string; family: Family } | null
  status: Chat['status'] | null
}

/** The open tasks of the project shown, as tabs, and the "+" that opens a new conversation beside the tab shown. */
export function TabBar({
  tabs,
  selected,
  onOpen,
  onClose,
  onNew,
}: {
  tabs: TabItem[]
  selected: string
  onOpen: (id: string) => void
  onClose: (id: string) => void
  onNew: () => void
}) {
  return (
    <div className={styles.tabs} role="tablist">
      {tabs.map(({ id, title, account, status }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={id === selected}
          className={`${styles.tab} ${id === selected ? styles.selectedTab : ''}`}
          title="A middle click closes it"
          onClick={() => onOpen(id)}
          onAuxClick={(event) => event.button === 1 && onClose(id)}
        >
          {account && <Tile name={account.label} family={account.family} />}
          <span className={styles.tabTitle}>{title}</span>
          {status === 'waiting' && <img src={dotWaiting} width={6} height={6} alt="" />}
          {status === 'running' && <img src={dotRunning} width={6} height={6} alt="" />}
        </button>
      ))}
      <button
        type="button"
        className={styles.newTab}
        aria-label="New conversation"
        title="New conversation, beside this one (⌘N)"
        onClick={onNew}
      >
        <Icon src={iconPlus} />
      </button>
    </div>
  )
}
