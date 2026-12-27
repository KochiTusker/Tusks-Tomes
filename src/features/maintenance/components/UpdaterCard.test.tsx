// @vitest-environment jsdom

// Component test for UpdaterCard. Pins the Phase 1.5 invariant from the
// UI side: clicking "Apply" must POST the FULL 40-char remoteHead.sha,
// not the 7-char shortSha. The contract test on `applyUpdate` proves
// the function-level shape; this test proves the card passes the right
// value into the function.
//
// Loaded under jsdom via the per-file pragma above. Sonner is mocked at
// module level so we don't render a real toast root.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    message: vi.fn(),
  },
}))

const FULL_SHA = 'a1b2c3d4e5f6789012345678901234567890abcd'
const SHORT_SHA = 'a1b2c3d'

const baseStatus = {
  installedViaGit: true,
  branch: 'main',
  clean: true,
  head: {
    sha: '0000000000000000000000000000000000000000',
    shortSha: '0000000',
    subject: 'previous',
    author: 'me',
    date: '2026-05-22T10:00:00Z',
  },
  remoteHead: {
    sha: FULL_SHA,
    shortSha: SHORT_SHA,
    subject: 'pending',
    author: 'them',
    date: '2026-05-22T11:00:00Z',
  },
  pendingCommits: [
    {
      sha: FULL_SHA,
      shortSha: SHORT_SHA,
      subject: 'pending',
      author: 'them',
      date: '2026-05-22T11:00:00Z',
    },
  ],
  aheadCommits: [],
  remoteName: 'origin' as const,
}

describe('UpdaterCard — Apply uses full 40-char sha', () => {
  let fetchSpy: ReturnType<typeof vi.fn>
  let originalFetch: typeof fetch
  let originalConfirm: typeof window.confirm

  beforeEach(() => {
    originalFetch = globalThis.fetch
    originalConfirm = window.confirm
    window.confirm = vi.fn().mockReturnValue(true)
    fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      if (url === '/api/updater/status' || url.endsWith('/api/updater/status')) {
        return new Response(JSON.stringify(baseStatus), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/updater/apply')) {
        return new Response(JSON.stringify({ ok: true, applied: true, status: baseStatus }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      // Unknown URL — let the test catch it loudly.
      return new Response('not mocked: ' + url, { status: 599 })
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = originalFetch
    window.confirm = originalConfirm
    vi.restoreAllMocks()
  })

  it('renders with a pending commit and Apply enabled', async () => {
    const { UpdaterCard } = await import('./UpdaterCard')
    render(<UpdaterCard />)
    // Wait for the status fetch + rerender.
    // Wait for the Apply button to appear (which only happens after the
    // status fetch resolves and there's a pending commit).
    const applyBtn = await screen.findByRole('button', { name: /apply/i }, { timeout: 3000 })
    expect(applyBtn).toBeInTheDocument()
  })

  it('clicking Apply POSTs confirmRemoteHead = FULL 40-char sha (Phase 1.5 regression)', async () => {
    const { UpdaterCard } = await import('./UpdaterCard')
    render(<UpdaterCard />)
    const applyBtn = await screen.findByRole('button', { name: /apply/i }, { timeout: 3000 })
    await userEvent.click(applyBtn)

    await waitFor(() => {
      const applyCall = fetchSpy.mock.calls.find(
        (call) => typeof call[0] === 'string' && (call[0] as string).endsWith('/apply'),
      )
      expect(applyCall).toBeDefined()
    })

    const applyCall = fetchSpy.mock.calls.find(
      (call) => typeof call[0] === 'string' && (call[0] as string).endsWith('/apply'),
    ) as [string, RequestInit]
    const body = JSON.parse(applyCall[1].body as string)

    // THE REGRESSION TEST. If a future change passes status.remoteHead?.shortSha
    // here (perhaps as a "convenient default"), this assertion catches it
    // BEFORE the server's 412 reaches a user.
    expect(body.confirmRemoteHead).toBe(FULL_SHA)
    expect(body.confirmRemoteHead).not.toBe(SHORT_SHA)
    expect(body.confirmRemoteHead.length).toBe(40)
  })
})

describe('UpdaterCard — the Docker version updates outside the app', () => {
  const guideUrl = 'https://kochitusker.github.io/Tusks-Tomes/docs/getting-started/docker/#updating'
  const dockerStatus = {
    ...baseStatus,
    branch: 'Docker version',
    head: { ...baseStatus.head, shortSha: 'v2.9.2' },
    remoteHead: undefined,
    pendingCommits: [],
    blockedReason: 'This is the Docker version of Tusk\'s Tomes, so it updates outside the app.',
    remoteName: undefined,
    updateGuide: { url: guideUrl },
  }
  let originalFetch: typeof fetch
  beforeEach(() => {
    originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      const body = url.endsWith('/api/updater/check')
        ? { ...dockerStatus, fetchOk: true, updateGuide: { url: guideUrl, latestVersion: '2.10.0', available: true } }
        : dockerStatus
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }) as unknown as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('links the update page, offers no Apply, and says when a newer version is out', async () => {
    const { UpdaterCard } = await import('./UpdaterCard')
    render(<UpdaterCard />)
    const link = await screen.findByRole('link', { name: /how to update the docker version/i }, { timeout: 3000 })
    expect(link).toHaveAttribute('href', guideUrl)
    // Nothing here pulls from git: no git wording, and no "Last fetch" that a check never moves.
    expect(screen.queryByText(/git pull/i)).toBeNull()
    expect(screen.getByText(/pulling the new image/i)).toBeInTheDocument()
    expect(screen.queryByText('Last fetch')).toBeNull()
    expect(screen.queryByText(/update blocked/i)).toBeNull()
    expect(screen.queryByRole('button', { name: /apply/i })).toBeNull()
    expect(screen.getByText('Press Check for updates to see whether a newer version is out.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /check/i }))
    expect(await screen.findByText(/update available: 2\.10\.0 \(you have v2\.9\.2\)/i)).toBeInTheDocument()
  })

  it('writes the line that updates it, with the folders this install uses', async () => {
    const start = { startLine: 'docker compose up; docker logs', byLine: false, copyFolder: '', notesFolder: "/data/Zuri's notes", outputFolder: '/data/Tusks-Lore', savedFolder: '/data/Sessions' }
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ ...dockerStatus, updateGuide: { url: guideUrl, start } }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch
    const { UpdaterCard } = await import('./UpdaterCard')
    render(<UpdaterCard />)
    const line = await screen.findByText(/docker compose up/)
    expect(line).toHaveTextContent("TOMES_OBSIDIAN_VAULT='/data/Zuri'\\''s notes' TOMES_LORE_DIR='/data/Tusks-Lore' TOMES_SAVED_DIR='/data/Sessions'")
    expect(screen.getByText(/without any script/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy the line' })).toBeInTheDocument()
  })
})

describe('UpdaterCard — a git install says how it updates', () => {
  let originalFetch: typeof fetch
  beforeEach(() => {
    originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify(baseStatus), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    ) as unknown as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('describes the git pull and shows when it last fetched', async () => {
    const { UpdaterCard } = await import('./UpdaterCard')
    render(<UpdaterCard />)
    expect(await screen.findByText('Last fetch')).toBeInTheDocument()
    expect(screen.getByText(/refuses to clobber uncommitted local edits/i)).toBeInTheDocument()
  })
})
