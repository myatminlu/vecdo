import {
  Box,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuPopup,
  Icon,
  RNHostView,
  SelectableDropdownMenuItem,
  Text,
} from '@expo/ui/jetpack-compose'
import { verticalScroll } from '@expo/ui/jetpack-compose/modifiers'
import { useEffect, useState } from 'react'
import { AppState, type ImageSourcePropType, Pressable } from 'react-native'
import { isClosed } from '@/lock/question'
import { BAR } from '@/look/bar-icons'
import { fontOf } from '@/look/letters'
import { useLook } from '@/look/look'
import { Host } from './host'
import type { MenuEntry, MenuProps } from './menu'

export type { MenuEntry, MenuProps } from './menu'

const Drawn = ({ icon, colour }: { icon: MenuEntry['icon']; colour?: string }) => (
  <Icon source={icon as ImageSourcePropType} size={20} tint={colour} />
)

/**
 * The menu of Material 3. That of Expo is the same, but takes no colours, and what is chosen has those of the wallpaper
 * there, brighter than all else on the screen.
 */
export function Menu({ entries, children }: MenuProps) {
  const look = useLook()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    // It has a window of its own, over whatever the app shows when it comes back.
    const heard = AppState.addEventListener('change', (state) => state !== 'active' && setOpen(false))
    return () => heard.remove()
  }, [])
  const colours = { textColor: look.text, leadingIconColor: look.text }
  return (
    <Host matchContents>
      <Box>
        <RNHostView matchContents>
          {/* What is in it says itself what it is and does. */}
          <Pressable onPress={() => setOpen(true)} accessible={false} focusable={false} android_disableSound>
            {children}
          </Pressable>
        </RNHostView>
        <DropdownMenuPopup
          expanded={open}
          onDismissRequest={() => setOpen(false)}
          properties={{ clippingEnabled: false }}
          modifiers={[verticalScroll()]}
        >
          <DropdownMenuGroup shapes={{ index: 0, count: 1 }} containerColor={look.control}>
            {entries.map(({ title, icon, chosen, off = false, act }, n) => {
              const same = {
                enabled: !off,
                onClick() {
                  setOpen(false)
                  if (!isClosed()) act()
                },
              }
              const shape = { index: n, count: entries.length }
              if (chosen === undefined) {
                return (
                  <DropdownMenuItem key={title} {...same} shape={shape} elementColors={colours}>
                    <DropdownMenuItem.Text>
                      <Text style={fontOf(title)}>{title}</Text>
                    </DropdownMenuItem.Text>
                    {icon && (
                      <DropdownMenuItem.LeadingIcon>
                        <Drawn icon={icon} />
                      </DropdownMenuItem.LeadingIcon>
                    )}
                  </DropdownMenuItem>
                )
              }
              return (
                <SelectableDropdownMenuItem
                  key={title}
                  {...same}
                  selected={chosen}
                  shapes={shape}
                  colors={{
                    ...colours,
                    containerColor: look.control,
                    selectedContainerColor: look.chosen,
                    selectedTextColor: look.text,
                    selectedLeadingIconColor: look.text,
                  }}
                >
                  <SelectableDropdownMenuItem.Text>
                    <Text style={fontOf(title)}>{title}</Text>
                  </SelectableDropdownMenuItem.Text>
                  {/* The same mark that nobody sees, so that all words begin below each other. */}
                  <SelectableDropdownMenuItem.LeadingIcon>
                    <Drawn icon={BAR.done} colour="transparent" />
                  </SelectableDropdownMenuItem.LeadingIcon>
                  <SelectableDropdownMenuItem.SelectedLeadingIcon>
                    <Drawn icon={BAR.done} />
                  </SelectableDropdownMenuItem.SelectedLeadingIcon>
                </SelectableDropdownMenuItem>
              )
            })}
          </DropdownMenuGroup>
        </DropdownMenuPopup>
      </Box>
    </Host>
  )
}
