import { Fragment, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { besidePanel, usePlacement } from '../parts/placement.ts'
import type { HoverCard } from '../parts/useHoverCard.ts'
import styles from './Meaning.module.css'
import type { Meaning } from './meanings.ts'

/**
 * What a part beside the chat of Vecdo Bot means, while the pointer or the keys rest on its name: a sentence, and how many
 * of it are alike, each with its mark. It stands left of the list, over the chat, so that the names below it stay free.
 */
export function MeaningCard({
  name,
  meaning: { says, alike },
  hover,
}: {
  name: string
  meaning: Meaning<ReactNode>
  hover: HoverCard<HTMLButtonElement>
}) {
  const content = [says, ...alike.map(({ of, words }) => `${of} ${words}`)].join('\n')
  const placement = usePlacement(hover.line.ref, hover.card.ref, { beside: besidePanel, content })
  return createPortal(
    <div className={styles.card} {...hover.card} {...placement}>
      <p className={styles.name}>{name}</p>
      <p className={styles.says}>{says}</p>
      {alike.length > 0 && (
        <ul className={styles.alike}>
          {alike.map(({ is, mark, of, words }) => (
            <li key={is} className={styles.row}>
              <span className={styles.mark}>{mark}</span>
              {/* Between the two for who hears them: on the screen they are in columns. */}
              <span className={styles.of}>{of}</span> <span>{words}</span>
            </li>
          ))}
        </ul>
      )}
    </div>,
    document.body,
  )
}

/**
 * The same in one line above what an open part has, for who has no pointer too. `marked`: with the marks, where those at the
 * name have none of their own words.
 */
export function MeaningLine({
  meaning: { says, alike, all },
  marked = false,
}: {
  meaning: Meaning<ReactNode>
  marked?: boolean
}) {
  const shown = alike.filter(({ short }) => short !== null)
  return (
    <p className={marked ? styles.markedLine : styles.line}>
      {shown.length === 0 && says}
      {shown.map(({ is, mark, of, short }, at) => (
        <Fragment key={is}>
          {at > 0 && (marked ? ' ' : ' · ')}
          <span className={styles.short}>
            {marked && mark}
            <span className={styles.of}>{of}</span> {short}
          </span>
        </Fragment>
      ))}
      {shown.length > 0 && all && ` · ${all}`}
    </p>
  )
}
