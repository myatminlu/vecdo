import add from '@expo/material-symbols/add.xml'
import state from '@expo/material-symbols/adjust.xml'
import day from '@expo/material-symbols/calendar_today.xml'
import bot from '@expo/material-symbols/chat_bubble.xml'
import done from '@expo/material-symbols/check.xml'
import close from '@expo/material-symbols/close.xml'
import mac from '@expo/material-symbols/computer.xml'
import remove from '@expo/material-symbols/delete.xml'
import macAway from '@expo/material-symbols/desktop_access_disabled.xml'
import file from '@expo/material-symbols/draft.xml'
import filter from '@expo/material-symbols/filter_list.xml'
import project from '@expo/material-symbols/folder.xml'
import idea from '@expo/material-symbols/lightbulb.xml'
import link from '@expo/material-symbols/link.xml'
import list from '@expo/material-symbols/list.xml'
import lock from '@expo/material-symbols/lock.xml'
import leave from '@expo/material-symbols/logout.xml'
import photo from '@expo/material-symbols/photo_library.xml'
import goOn from '@expo/material-symbols/play_arrow.xml'
import settings from '@expo/material-symbols/settings.xml'
import stop from '@expo/material-symbols/stop_circle.xml'
import columns from '@expo/material-symbols/view_kanban.xml'
import type { ImageSourcePropType } from 'react-native'
import type { BarIcon } from './bar-icons'

export const BAR: Record<BarIcon, ImageSourcePropType> = {
  ...{ add, bot, close, columns, day, done, file, filter, goOn, idea, leave, link, list, lock },
  ...{ mac, macAway, photo, project, remove, settings, state, stop },
}
