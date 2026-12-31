// The few icons of the pretended phone, in the line of those of the app.

const PATHS = {
  send: 'M8 13V3M3.5 7.5 8 3l4.5 4.5',
  stop: 'M4.5 4.5h7v7h-7z',
  down: 'M4 6l4 4 4-4',
  next: 'M6 4l4 4-4 4',
  done: 'M3 8.5 6.5 12 13 4.5',
  computer: 'M2.5 3.5h11v7h-11zM6 13.5h4M8 10.5v3',
  lost: 'M2 2l12 12M4 8a6 6 0 0 1 3-1.8M9.5 6.3A6 6 0 0 1 12 8M6.3 10.5a2.5 2.5 0 0 1 3.4 0',
} as const

export const Icon = ({ name, size = 16 }: { name: keyof typeof PATHS; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" className="icon" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
)
