import iconNotes from '../../assets/icon-notes-12.svg'
import head from '../../board/SideHead.module.css'
import { Arrow } from '../../board/SideHead.tsx'
import { Icon } from '../../parts/parts.tsx'

/**
 * The line beside the chat of Vecdo Bot that opens what it remembers, with how much that is. It looks like the names of the
 * parts there, but what it has is too much for that list, so it opens as a tab of its own.
 */
export const MemoryRow = ({ count, onOpen }: { count: number; onOpen: () => void }) => (
  <section data-part="memory" aria-label="Memory">
    <h3 className={head.heading}>
      <button type="button" className={head.fold} title="What it remembers. Opens beside the chat" onClick={onOpen}>
        <span className={head.mark}>
          <Icon src={iconNotes} size={12} colour="var(--text-quiet)" />
        </span>
        <span className={head.name}>Memory</span>
        <span className={head.count}>{count}</span>
        <Arrow />
      </button>
    </h3>
  </section>
)
