import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  addressOf,
  type Bounds,
  type BrowserAction,
  type BrowserState,
  COVERS,
  overlaps,
  shownAddress,
} from '../../shared/browser.ts'
import iconBack from '../assets/icon-arrow-left.svg'
import iconForward from '../assets/icon-arrow-right.svg'
import iconBrowser from '../assets/icon-browser-14.svg'
import iconMore from '../assets/icon-more.svg'
import iconPlus from '../assets/icon-plus-14.svg'
import iconReload from '../assets/icon-reload.svg'
import iconStop from '../assets/icon-stop.svg'
import { bridge } from '../engine.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { Menu } from '../parts/Menu.tsx'
import { Button, Icon } from '../parts/parts.tsx'
import { pictureFrom, showPicture } from '../parts/picture.ts'
import { ViewTab } from '../parts/ViewTab.tsx'
import { Under } from '../shell/under.ts'
import styles from './BrowserTool.module.css'
import type { Browsed } from './browsed.ts'
import { answerImportOffer, keepAddress, lastAddress, offersImport } from './browser.ts'
import { ImportDialog, ImportedDialog } from './ImportDialog.tsx'
import { isFree, placePage, putPageAway } from './placing.ts'

const boxOf = (element: Element): Bounds => {
  const { left, top, width, height } = element.getBoundingClientRect()
  return { x: left, y: top, width, height }
}

/** The room inside the line around an element, where the page goes. */
const roomOf = (element: HTMLElement): Bounds => {
  const { x, y } = boxOf(element)
  return {
    x: x + element.clientLeft,
    y: y + element.clientTop,
    width: element.clientWidth,
    height: element.clientHeight,
  }
}

/** The part of `box` that is inside `room`, like a page in a panel that slides in. */
function inside(box: Bounds, room: Bounds): Bounds {
  const x = Math.max(box.x, room.x)
  const y = Math.max(box.y, room.y)
  const width = Math.max(0, Math.min(box.x + box.width, room.x + room.width) - x)
  const height = Math.max(0, Math.min(box.y + box.height, room.y + room.height) - y)
  return { x, y, width, height }
}

/**
 * Tool=Browser of Panel: a page of the web or of the app of the task, with a bar to go back, reload and type an address.
 * Each task has its own page, which goes on while another task or tool is shown; all of them share one store of cookies
 * and sign-ins, kept when Vecdo quits. The page is drawn by the app over the window, so a picture of it stands in while a
 * menu or a dialog of the window covers it.
 */
export function BrowserTool({
  task,
  pages,
  unread,
  focus,
}: {
  task: string
  pages: Browsed
  unread: boolean
  /** Its empty address takes the keys: when the user opens it, not when it comes with another task. */
  focus: boolean
}) {
  const { extra, selected } = useSyncExternalStore(pages.subscribe, () => pages.pages(task))
  const active = selected ?? task
  /** The page that shows, and whether the user picked it: each other one after the first. */
  const shown = useRef({ tab: active, picked: focus })
  if (shown.current.tab !== active) shown.current = { tab: active, picked: true }
  const [labels, setLabels] = useState<Record<string, string>>({})
  const strip = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const browser = bridge?.browser
    if (!browser) return
    let gone = false
    const ids = [task, ...extra]
    const update = (id: string, state: BrowserState) => {
      if (gone || !ids.includes(id)) return
      const label = state.title || shownAddress(state.url)
      setLabels((now) => (now[id] === label ? now : { ...now, [id]: label }))
    }
    const stop = browser.onState(update)
    for (const id of ids)
      void browser.state(id).then((state) => {
        if (state) update(id, state)
      })
    return () => {
      gone = true
      stop()
    }
  }, [task, extra])
  // biome-ignore lint/correctness/useExhaustiveDependencies: bring the newly selected page into view
  useEffect(() => {
    strip.current
      ?.querySelector('[aria-selected="true"]')
      ?.closest('[data-tab]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  return (
    <>
      <div className={styles.tabs}>
        <div className={styles.strip} ref={strip} role="tablist" aria-label="Browser tabs">
          {[task, ...extra].map((id) => (
            <ViewTab
              key={id}
              icon={iconBrowser}
              scrolls
              selected={active === id}
              name={labels[id] || (id === task ? 'Task browser' : 'New tab')}
              title={id === task ? 'The page shared with the agent' : labels[id] || 'New tab'}
              {...(id === task && unread ? { dot: 'The agent used this page' } : {})}
              onSelect={() => pages.select(task, id)}
              {...(id === task
                ? {}
                : {
                    onClose: () => {
                      pages.close(task, id)
                      bridge?.browser.close(id)
                      setLabels(({ [id]: _closed, ...rest }) => rest)
                    },
                  })}
            />
          ))}
        </div>
        <button
          type="button"
          className={styles.button}
          aria-label="New browser tab"
          title="New browser tab"
          onClick={() => pages.add(task)}
        >
          <Icon src={iconPlus} size={14} />
        </button>
      </div>
      <BrowserPage key={active} tab={active} primary={active === task} focus={shown.current.picked} />
    </>
  )
}

function BrowserPage({ tab, primary, focus }: { tab: string; primary: boolean; focus: boolean }) {
  const browser = bridge?.browser ?? null
  const [state, setState] = useState<BrowserState | null>(null)
  /** What the user types into the address field, `null` while they do not. */
  const [typed, setTyped] = useState<string | null>(null)
  /** Whether a menu or dialog of the window is over the page. */
  const [covered, setCovered] = useState(false)
  /** The picture of the page while it is covered, once it is taken. */
  const [frozen, setFrozen] = useState<{ picture: string | null } | null>(null)
  const [menu, setMenu] = useState(false)
  const [clearing, setClearing] = useState(false)
  /** Bringing in the sign-ins of the user's own browser, and the list of those that came. */
  const [importing, setImporting] = useState<'import' | 'imported' | null>(null)
  /** "Stay signed in to your sites", until the user says Not now or brings sign-ins in. */
  const [offer, setOffer] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  const address = useRef<HTMLInputElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const focusOnStart = useRef(focus)
  /** The user opened something in the page, which gets the keys once it shows. */
  const opened = useRef(false)

  // What the page shows, and the page of the task as it was when the app was quit.
  useEffect(() => {
    if (!browser) return
    let gone = false
    setState(null)
    setTyped(null)
    browser.state(tab).then((known) => {
      if (gone) return
      if (known) return setState(known)
      const last = primary ? lastAddress(tab) : null
      if (last) browser.go(tab, last)
      else if (focusOnStart.current) address.current?.focus()
    })
    const stop = browser.onState((which, next) => {
      if (which !== tab) return
      setState(next)
      if (primary) keepAddress(tab, next.url)
    })
    return () => {
      gone = true
      stop()
    }
  }, [browser, tab, primary])

  // The offer to bring in sign-ins, while none came in yet and the user has not said Not now.
  useEffect(() => {
    if (!browser?.imports.available || !offersImport()) return
    let gone = false
    browser.imports.imported().then(
      (sites) => !gone && setOffer(sites.length === 0),
      () => {},
    )
    return () => {
      gone = true
    }
  }, [browser])

  // Menus, lists and dialogs of the window over the page, which the page would hide.
  useEffect(() => {
    let frame = 0
    const look = () => {
      const page = area.current
      if (!page) return
      const box = boxOf(page)
      const over = [...document.querySelectorAll(COVERS)].some((cover) => {
        if (page.contains(cover)) return false
        const { width, height } = cover.getBoundingClientRect()
        return width > 0 && height > 0 && overlaps(box, boxOf(cover))
      })
      setCovered(over)
    }
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(look)
    })
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] })
    look()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [])

  // A picture of the page first, then the page hides, so that the menu over it is seen at once.
  useEffect(() => {
    if (!browser || !covered) return setFrozen(null)
    const still = browser.still(tab).then((bytes) => bytes && pictureFrom(bytes, 'image/jpeg'))
    return showPicture(still, (picture) => setFrozen({ picture }))
  }, [browser, tab, covered])

  const blank = state === null || state.url === '' || state.url === 'about:blank'
  /** The chat of this browser lies under another one. */
  const under = useContext(Under)
  const shows = !under && !blank && state?.problem === null
  const showPage = shows && frozen === null
  /** Under a menu or a dialog, with its picture in its place: the user still looks at it, so it keeps its size. */
  const coveredPage = shows && frozen !== null
  /** This tool, for whose page is over the window. */
  const [me] = useState(() => ({}))

  // The page follows its place in the window, also while the panel slides or the window changes its size.
  useEffect(() => {
    if (!browser) return
    if (coveredPage) {
      placePage(me, tab, null)
      return () => putPageAway(me)
    }
    if (!showPage) return putPageAway(me)
    let last = ''
    let frame = 0
    const follow = () => {
      const page = area.current
      const slide = page?.closest('[data-side]')
      if (page && slide?.getAttribute('aria-hidden') !== 'true') {
        // Over the whole window the slide keeps only its room in the row, and the page fills the panel instead.
        const room = slide && !slide.hasAttribute('data-whole') ? boxOf(slide) : boxOf(page)
        const bounds = inside(roomOf(page), room)
        const key = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`
        if (key !== last || isFree()) {
          last = key
          placePage(me, tab, bounds)
        }
        // Not when they went on elsewhere meanwhile, like to a message, whose next letters would go into the page.
        if (opened.current && document.activeElement === document.body) browser.focus(tab)
        opened.current = false
      } else if (last !== 'hidden') {
        last = 'hidden'
        putPageAway(me)
      }
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => {
      cancelAnimationFrame(frame)
      putPageAway(me)
    }
  }, [browser, tab, showPage, coveredPage, me])

  /** The keys go on to the page, from the field or the button with which the user opened something in it. */
  const goesOn = () => {
    opened.current = true
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }
  const go = (text: string) => {
    const url = addressOf(text)
    if (!browser || url === null) return
    browser.go(tab, url)
    setTyped(null)
    goesOn()
  }
  const turn = (action: BrowserAction) => {
    browser?.act(tab, action)
    if (action !== 'stop') goesOn()
  }

  if (!browser) {
    return (
      <div className={styles.tool}>
        <p className={styles.note}>The browser works in the app of Vecdo.</p>
      </div>
    )
  }

  const loading = state?.loading ?? false
  const field = typed ?? shownAddress(state?.url ?? '')
  return (
    <div className={styles.tool}>
      <div className={styles.bar}>
        <button
          type="button"
          className={styles.button}
          aria-label="Back"
          disabled={!state?.canGoBack}
          onClick={() => turn('back')}
        >
          <Icon src={iconBack} />
        </button>
        <button
          type="button"
          className={styles.button}
          aria-label="Forward"
          disabled={!state?.canGoForward}
          onClick={() => turn('forward')}
        >
          <Icon src={iconForward} />
        </button>
        <button
          type="button"
          className={styles.button}
          aria-label={loading ? 'Stop loading' : 'Reload'}
          disabled={blank && !loading}
          onClick={() => turn(loading ? 'stop' : 'reload')}
        >
          <Icon src={loading ? iconStop : iconReload} />
        </button>
        <input
          ref={address}
          className={styles.address}
          value={field}
          placeholder="Address, like localhost:3000"
          aria-label="Address"
          spellCheck={false}
          onFocus={(event) => {
            setTyped(state?.url && !blank ? state.url : '')
            const input = event.currentTarget
            requestAnimationFrame(() => input.select())
          }}
          onBlur={() => setTyped(null)}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) go(event.currentTarget.value)
            if (event.key === 'Escape') event.currentTarget.blur()
          }}
        />
        <button
          ref={more}
          type="button"
          className={styles.button}
          aria-label="More"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <Icon src={iconMore} />
        </button>
      </div>
      <div className={styles.progress} data-loading={loading || undefined} />
      {offer && (
        <div className={styles.offer}>
          <p className={styles.offerTitle}>Stay signed in to your sites</p>
          <p className={styles.offerText}>
            Bring in your sign-ins from Chrome or another browser, so that the sites you choose open signed in here, for
            you and the agents.
          </p>
          <div className={styles.offerButtons}>
            <Button
              look="ghost"
              onClick={() => {
                answerImportOffer('not now')
                setOffer(false)
              }}
            >
              Not now
            </Button>
            <Button look="secondary" onClick={() => setImporting('import')}>
              Bring in sign-ins…
            </Button>
          </div>
        </div>
      )}
      <div ref={area} className={styles.page}>
        {frozen?.picture && !blank && <img className={styles.still} src={frozen.picture} alt="" />}
        {!blank && state?.problem && (
          <div className={styles.empty}>
            <p className={styles.title}>{state.problem}</p>
            <button type="button" className={styles.again} onClick={() => turn('reload')}>
              Try again
            </button>
          </div>
        )}
        {blank && (
          <div className={styles.empty}>
            <p className={styles.title}>Open your app or a page of the web</p>
            <p className={styles.text}>
              Type an address above, like localhost:3000. Sites you sign in to here stay signed in for every task, apart
              from your own browsers.
            </p>
          </div>
        )}
      </div>
      {menu && (
        <Menu
          anchor={more}
          align="right"
          width={240}
          onClose={() => setMenu(false)}
          sections={[
            {
              key: 'page',
              searched: false,
              rows: [
                {
                  key: 'outside',
                  name: 'Open in your browser',
                  disabled: blank,
                  onPick: () => browser.openOutside(tab),
                },
                {
                  key: 'copy',
                  name: 'Copy address',
                  disabled: blank,
                  onPick: () => void navigator.clipboard.writeText(state?.url ?? ''),
                },
              ],
            },
            ...(browser.imports.available
              ? [
                  {
                    key: 'imports',
                    searched: false,
                    rows: [
                      {
                        key: 'import',
                        name: 'Bring in sign-ins from your browser…',
                        onPick: () => setImporting('import'),
                      },
                      { key: 'imported', name: 'Sign-ins brought in…', onPick: () => setImporting('imported') },
                    ],
                  },
                ]
              : []),
            {
              key: 'data',
              searched: false,
              rows: [{ key: 'clear', name: 'Clear browsing data…', danger: true, onPick: () => setClearing(true) }],
            },
          ]}
        />
      )}
      {importing === 'import' && (
        <ImportDialog
          onDone={() => {
            answerImportOffer('brought in')
            setOffer(false)
            if (!blank) browser.act(tab, 'reload')
          }}
          onClose={() => setImporting(null)}
        />
      )}
      {importing === 'imported' && <ImportedDialog onClose={() => setImporting(null)} />}
      {clearing && (
        <Confirm
          title="Clear browsing data?"
          action="Clear"
          onConfirm={async () => {
            await browser.clear()
            browser.act(tab, 'reload')
          }}
          onClose={() => setClearing(false)}
        >
          Every site in Vecdo's browser forgets you, for every task: cookies, sign-ins and what the sites stored. Your
          own browsers keep theirs.
        </Confirm>
      )}
    </div>
  )
}
