import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Chat, Workspace } from '@vecdo/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import type { Task } from '../src/renderer/shell/plan.ts'
import { Sidebar } from '../src/renderer/shell/Sidebar.tsx'
import { NO_DATA } from '../src/renderer/state/engine-state.ts'

// The Decision Box shows three questions and the half of a fourth, and the rest scrolls inside it, as the owner asked on
// 2026-12-23. Nothing is laid out here, so these tests check what its height is made of, and that all questions are in
// the part that scrolls and its heading is not. How it looks in low and high windows was tried in the window itself.

const css = (file: string) => readFileSync(join(import.meta.dirname, '../src/renderer', file), 'utf8')
const sidebar = css('shell/Sidebar.module.css')

/** What a class says in a CSS file, like the padding of `.boxItem`. */
function saysOf(file: string, selector: string): string {
  const start = file.indexOf(`\n${selector} {`)
  expect(start, selector).toBeGreaterThan(-1)
  return file.slice(start, file.indexOf('\n}', start))
}

/** The height of a line of a text style of the design, in pixels. */
const lineOf = (style: string) =>
  Number(/font: \d+ \d+px \/ (\d+)px/.exec(saysOf(css('type.module.css'), `:where(.${style})`))?.[1])

test('the Decision Box is as high as three questions and a half, whatever a question is made of', () => {
  // A question is a line of its title and a line of what it needs, each cut to one line, and the space around them.
  expect(saysOf(sidebar, '.boxTask')).toContain('composes: uiStrong main cut')
  expect(saysOf(sidebar, '.need')).toContain('composes: meta cut')
  const space = /padding: (\d+)px /.exec(saysOf(sidebar, '.boxItem'))?.[1]
  expect(saysOf(sidebar, '.decisionBox')).toContain(
    `--question: calc(${lineOf('uiStrong')}px + ${lineOf('meta')}px + 2 * ${space}px);`,
  )
  const list = saysOf(sidebar, '.boxList')
  const gap = /gap: (\d+)px;/.exec(list)?.[1]
  expect(list).toContain(`max-height: calc(3.5 * var(--question) + 3 * ${gap}px);`)
  // What the keyboard goes to is not left under the fade.
  expect(list).toContain('scroll-padding-block: var(--fade-size);')
})

test('all questions are in the part that scrolls, the newest first, and the heading that counts them stays above it', () => {
  const tasks = Array.from({ length: 10 }, (_, at): Task => {
    const workspace: Workspace = {
      ...{ id: `w-${at}`, projectId: 'shop', name: `Task ${at}`, branch: 'b', path: '/t', base: null, copy: false },
      ...{ repositories: [], leadChatId: null, automationId: null, createdAt: at, archivedAt: null },
    }
    const chat: Chat = {
      ...{ id: `c-${at}`, workspaceId: workspace.id, title: `Task ${at}`, createdAt: at, lastTurn: null, lastSeq: 1 },
      ...{ status: 'waiting', waitingFor: { decisionId: `d-${at}`, title: 'Delete files?', category: 'data' } },
      ...{ updatedAt: at, context: null, continues: null },
    }
    return { workspace, chat }
  })
  const nothing = () => {}
  const html = renderToStaticMarkup(
    createElement(Sidebar, {
      data: { ...NO_DATA, chats: tasks.map(({ chat }) => chat), bot: null },
      ...{ tasks, route: { kind: 'new', projectId: null }, macOS: true },
      ...{ onRoute: nothing, onAddProject: nothing, onSearch: nothing, onKeepIdea: nothing, onHide: nothing },
      ...{ taskActions: () => [], projectActions: () => [], onShowProject: nothing },
    }),
  )
  const box = html.slice(html.indexOf('aria-label="Decision Box"')).split('</section>')[0] ?? ''
  const [heading = '', list = '', ...more] = box.split(/<div class="[^"]*boxList[^"]*">/)
  expect(more).toEqual([])
  expect(heading.replace(/<[^>]*>/g, ' ')).toMatch(/Decision Box\s+10\s+Open/)
  expect([...list.matchAll(/Task (\d)/g)].map(([, at]) => Number(at))).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1, 0])
})
