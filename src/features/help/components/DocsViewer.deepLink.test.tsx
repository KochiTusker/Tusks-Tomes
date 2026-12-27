// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useState } from 'react'
import { DocsViewer, type OpenGuide } from './DocsViewer'

const guide = (slug: string, path: string, title: string, body: string) => ({ slug, path, title, about: '', content: `# ${title}\n\n${body}` })
const A = guide('docs-a', 'docs/x/a.md', 'Doc A', '[See B](../y/b.md#the-part) and [the source](../../x.ts) and [how it is built](dev.md)')
const B = guide('docs-b', 'docs/y/b.md', 'Doc B', 'Start.\n\n## The part\n\nHere.')
const DEV = guide('docs-dev', 'docs/x/dev.md', 'Doc Dev', 'Inside.')

beforeEach(() => {
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ groups: [{ title: 'Group', about: '', guides: [A, B] }], developers: [DEV] }), { status: 200 })),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  })
}

/** App keeps which guide is open; "Read docs" buttons elsewhere are in
 *  App.snapshot.handoffs.test.tsx. */
function Help({ at = null }: { at?: string | null }) {
  const [open, setOpen] = useState<OpenGuide | null>(at ? { slug: at, section: null } : null)
  return <DocsViewer open={open} onOpen={setOpen} />
}

const reading = () => document.querySelector('.desk-paper h1')?.textContent ?? null

describe('DocsViewer deep links', () => {
  it('opens the guide asked for, or the list', async () => {
    render(<Help at="docs-a" />)
    await settle()
    expect(reading()).toBe('Doc A')
    cleanup()
    render(<Help />)
    await settle()
    expect(reading()).toBeNull()
  })

  it('opens a guide another guide links to, at the part it names, and sends other files to GitHub', async () => {
    const { getByText } = render(<Help at="docs-a" />)
    await settle()
    const source = getByText('the source') as HTMLAnchorElement
    expect([source.href, source.target]).toEqual(['https://github.com/KochiTusker/Tusks-Tomes/blob/main/x.ts', '_blank'])
    fireEvent.click(getByText('See B'))
    await settle()
    expect(reading()).toBe('Doc B')
    expect(document.activeElement?.textContent).toBe('The part')
  })

  it('opens a developer page from a link, though Help does not list it', async () => {
    const { getByText, queryByText } = render(<Help at="docs-a" />)
    await settle()
    expect(queryByText('Doc Dev')).toBeNull()
    fireEvent.click(getByText('how it is built'))
    await settle()
    expect(reading()).toBe('Doc Dev')
  })
})
