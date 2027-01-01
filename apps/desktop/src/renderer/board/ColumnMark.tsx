import { PixelV, StillV } from '../parts/PixelV.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { type BoardColumn, hasWork, MARK_OF } from './plan.ts'

/**
 * The mark in front of the name of a column of the Board. That of "Working" moves like the marks of its tasks as long as an
 * agent works in one of them, as the owner asked on 2027-01-01, because one that stood still looked as if nothing went on.
 * For what only waits, like for its turn or for Vecdo Bot, it stands still.
 */
export const ColumnMark = ({ column }: { column: Pick<BoardColumn, 'is' | 'groups'> }) => {
  if (column.is !== 'works') return <TaskMark is={MARK_OF[column.is]} colour="var(--status-done)" says="" />
  return hasWork(column) ? <PixelV colour="var(--status-running)" size={12} /> : <StillV size={12} />
}
