import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, Menu, type NativeImage, nativeImage, Tray } from 'electron'

// Windows has no Dock: closing the window leaves Vecdo in the notification area, where notifications still come from
// and from where it opens again, as the owner chose on 2026-12-10. It ends with Quit there or with Ctrl+Q.

let tray: Tray | null = null

/** The square icon of Vecdo: next to the app when it is packaged, in the brand kit of the repository while developed. */
function iconFile(): string | null {
  const places = [
    join(process.resourcesPath, 'icon.png'),
    join(app.getAppPath(), '..', '..', 'docs', 'brand', 'app-icon', 'square', 'vecdo-app-square-1024.png'),
  ]
  return places.find((place) => existsSync(place)) ?? null
}

/** Puts Vecdo in the notification area of Windows. `show` brings its window to the front. */
export function startTray(show: () => void): void {
  if (process.platform !== 'win32' || tray) return
  const file = iconFile()
  const icon = file ? nativeImage.createFromPath(file).resize({ width: 32, height: 32 }) : nativeImage.createEmpty()
  tray = new Tray(icon)
  tray.setToolTip(app.getName())
  tray.on('click', show)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Open ${app.getName()}`, click: show },
      { type: 'separator' },
      { label: `Quit ${app.getName()}`, accelerator: 'Ctrl+Q', click: () => app.quit() },
    ]),
  )
}

/** How many tasks need the user, as the number of the Decision Box says it. */
export const needYou = (count: number): string => (count === 1 ? '1 task needs you' : `${count} tasks need you`)

/** The same in the tip of the icon. */
export function setTrayWaiting(count: number): void {
  tray?.setToolTip(count > 0 ? `${app.getName()} · ${needYou(count)}` : app.getName())
}

/** A dot in the colour of waiting (--status-waiting), for the icon of Vecdo on the taskbar of Windows. */
export function waitingDot(): NativeImage {
  const size = 16
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Soft at its edge: how much of the pixel lies in the circle.
      const alpha = Math.max(0, Math.min(1, size / 2 - 1 - Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2)))
      const at = (y * size + x) * 4
      // Blue, green, red and alpha, the colour multiplied by its alpha already, as Chromium keeps pictures.
      pixels[at] = Math.round(0x3a * alpha)
      pixels[at + 1] = Math.round(0xa3 * alpha)
      pixels[at + 2] = Math.round(0xf2 * alpha)
      pixels[at + 3] = Math.round(255 * alpha)
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size })
}
