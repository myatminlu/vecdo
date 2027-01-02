/** The five blocks of the V of Vecdo in a field of 83, in the order of the stages of a task. Each is 23 wide. */
export const BLOCKS = [
  [0, 0],
  [0, 30],
  [30, 60],
  [60, 30],
  [60, 0],
] as const
/** The places between them, which the big V shows very faintly. */
export const GAPS = [
  [30, 0],
  [30, 30],
  [0, 60],
  [60, 60],
] as const
