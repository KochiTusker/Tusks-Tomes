// @vitest-environment jsdom
//
// A "read the docs" button on another tab calls openHelpDoc(slug). App
// switches to the Help tab, but the Help panel, and so DocsViewer, is only
// mounted once that tab is active: the viewer must still open the page the
// button asked for, not the Help landing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { DocsViewer, openHelpDoc } from './DocsViewer'

const requested: string[] = []

beforeEach(() => {
  requested.length = 0
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      requested.push(url)
      const body =
        url === '/api/docs'
          ? { docs: [{ slug: 'docs-a', title: 'Doc A', path: 'a.md' }] }
          : { slug: 'docs-a', title: 'Doc A', path: 'a.md', content: '# Doc A' }
      return new Response(JSON.stringify(body), { status: 200 })
    }),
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

describe('DocsViewer deep links', () => {
  it('opens the page asked for before the viewer was mounted', async () => {
    openHelpDoc('docs-a')
    render(<DocsViewer />)
    await settle()
    expect(requested).toContain('/api/docs/docs-a')
  })

  it('opens the page asked for while the viewer is already showing', async () => {
    render(<DocsViewer />)
    await settle()
    act(() => openHelpDoc('docs-a'))
    await settle()
    expect(requested).toContain('/api/docs/docs-a')
  })

  it('opens the landing, not an old request, the next time Help is opened normally', async () => {
    openHelpDoc('docs-a')
    const first = render(<DocsViewer />)
    await settle()
    first.unmount()
    requested.length = 0
    render(<DocsViewer />)
    await settle()
    expect(requested).toEqual(['/api/docs'])
  })
})
