import { StillV } from '../parts/PixelV.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { type ColumnIs, MARK_OF } from './plan.ts'

/** The mark in front of the name of a column of the Board. Only the marks of the tasks that work move. */
export const ColumnMark = ({ is }: { is: ColumnIs }) =>
  is === 'works' ? <StillV size={12} /> : <TaskMark is={MARK_OF[is]} colour="var(--status-done)" says="" />
