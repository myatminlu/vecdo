import { Host as Drawn } from '@expo/ui/jetpack-compose'
import { useLook } from '@/look/look'
import { material } from '@/look/material'
import type { HostProps } from './host'

/** Where Material 3 draws parts of its own, in the colours of Vecdo. */
export function Host(props: HostProps) {
  const look = useLook()
  return (
    <Drawn
      {...props}
      colorScheme={look.dark ? 'dark' : 'light'}
      seedColor={look.soft}
      colorOverrides={material(look)}
    />
  )
}
