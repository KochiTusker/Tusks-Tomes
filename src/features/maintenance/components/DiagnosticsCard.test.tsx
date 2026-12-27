/** @vitest-environment jsdom */
// What the Diagnostics card shows on a normal install vs when host-folder
// labels are passed (Docker): on a normal install it shows the local
// diagnostics.log path with Copy path and tail/jq hints; with a host diagnose
// label it hides the unmounted container log path and commands, points to the
// Logs-Tomes and Support-Tomes launchers, and displays/copies host paths for
// bundles and captured blocked chunks.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const state = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastMessage: vi.fn(),
  clipboardWrite: vi.fn(async (_text: string) => undefined),
  config: {
    terminal: false,
    file: false,
    logFilePath: '/var/lib/tusks-tomes/diagnostics.log',
  } as Record<string, unknown>,
  bundles: [
    {
      filename: 'latest.md',
      path: '/repo/.diagnose/latest.md',
      size: 2048,
      modifiedAt: '2026-12-18T12:00:00.000Z',
    },
  ],
  chunks: [
    {
      filename: 'phase2-2026-12-18T12-00-00Z.txt',
      path: '/repo/.diagnose/blocked-chunks/phase2-2026-12-18T12-00-00Z.txt',
      size: 1024,
      modifiedAt: '2026-12-18T12:00:00.000Z',
    },
  ],
  bundleResponse: {
    ok: true,
    latestPath: '/repo/.diagnose/latest.md',
    bundlePath: '/repo/.diagnose/diagnose-2026-12-18.md',
    signaturesMatched: 0,
  } as Record<string, unknown>,
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => state.toastSuccess(...args),
    error: (...args: unknown[]) => state.toastError(...args),
    message: (...args: unknown[]) => state.toastMessage(...args),
  },
}))

const { DiagnosticsCard } = await import('./DiagnosticsCard')

function installFetchMock() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/diagnostics/config' && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(state.config), { status: 200 })
      }
      if (url === '/api/diagnose/recent') {
        return new Response(JSON.stringify({ bundles: state.bundles }), { status: 200 })
      }
      if (url === '/api/diagnose/captured-chunks') {
        return new Response(JSON.stringify({ chunks: state.chunks }), { status: 200 })
      }
      if (url === '/api/diagnose/bundle' && init?.method === 'POST') {
        return new Response(JSON.stringify(state.bundleResponse), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    }),
  )
}

beforeEach(() => {
  localStorage.clear()
  state.toastSuccess.mockClear()
  state.toastError.mockClear()
  state.toastMessage.mockClear()
  state.clipboardWrite.mockClear()
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: state.clipboardWrite },
  })
  state.config = {
    terminal: false,
    file: false,
    logFilePath: '/var/lib/tusks-tomes/diagnostics.log',
  }
  state.bundles = [
    {
      filename: 'latest.md',
      path: '/repo/.diagnose/latest.md',
      size: 2048,
      modifiedAt: '2026-12-18T12:00:00.000Z',
    },
  ]
  state.chunks = [
    {
      filename: 'phase2-2026-12-18T12-00-00Z.txt',
      path: '/repo/.diagnose/blocked-chunks/phase2-2026-12-18T12-00-00Z.txt',
      size: 1024,
      modifiedAt: '2026-12-18T12:00:00.000Z',
    },
  ]
  state.bundleResponse = {
    ok: true,
    latestPath: '/repo/.diagnose/latest.md',
    bundlePath: '/repo/.diagnose/diagnose-2026-12-18.md',
    signaturesMatched: 0,
  }
  installFetchMock()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('DiagnosticsCard', () => {
  it('shows the log file path, Copy path button, and tail/jq hints on a normal install', async () => {
    const { container } = render(<DiagnosticsCard />)
    await screen.findByText('/var/lib/tusks-tomes/diagnostics.log')
    expect(container.textContent).toContain('tail -f /var/lib/tusks-tomes/diagnostics.log')
    expect(container.textContent).toContain("jq 'select(.cat==\"gemini\")'")
    expect(screen.getByRole('button', { name: 'Copy path' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Clear log file' })).toBeTruthy()
    expect(container.textContent).toContain('.diagnose/latest.md')

    fireEvent.click(screen.getByRole('button', { name: 'Copy path' }))
    await waitFor(() =>
      expect(state.clipboardWrite).toHaveBeenCalledWith('/var/lib/tusks-tomes/diagnostics.log'),
    )
  })

  it('hides unmounted log path and tail/jq commands when host labels are present, and points to Logs-Tomes and Support-Tomes', async () => {
    state.config = {
      terminal: false,
      file: false,
      logFilePath: '/tomes/config/tusks-tomes/diagnostics.log',
      diagnoseHostLabel: 'D:\\Tomes\\data\\diagnose',
    }
    state.bundles = [
      {
        filename: 'latest.md',
        path: 'D:\\Tomes\\data\\diagnose\\latest.md',
        size: 2048,
        modifiedAt: '2026-12-18T12:00:00.000Z',
      },
    ]
    state.chunks = [
      {
        filename: 'phase2-2026-12-18T12-00-00Z.txt',
        path: 'D:\\Tomes\\data\\diagnose\\blocked-chunks\\phase2-2026-12-18T12-00-00Z.txt',
        size: 1024,
        modifiedAt: '2026-12-18T12:00:00.000Z',
      },
    ]
    state.bundleResponse = {
      ok: true,
      latestPath: 'D:\\Tomes\\data\\diagnose\\latest.md',
      bundlePath: 'D:\\Tomes\\data\\diagnose\\diagnose-2026-12-18.md',
      signaturesMatched: 0,
    }

    const { container } = render(<DiagnosticsCard />)
    await screen.findByText('Support-Tomes.bat')

    // No container paths, no tail/jq commands, no Copy path for the unmounted log file.
    expect(container.textContent).not.toContain('/tomes/')
    expect(container.textContent).not.toContain('tail -f')
    expect(container.textContent).not.toContain('jq ')
    expect(screen.queryByRole('button', { name: 'Copy path' })).toBeNull()

    // Clear log file still works; launchers are named for all three platforms.
    expect(screen.getByRole('button', { name: 'Clear log file' })).toBeTruthy()
    expect(container.textContent).toContain('Logs-Tomes.bat')
    expect(container.textContent).toContain('Logs Tomes.command')
    expect(container.textContent).toContain('./tomes.sh logs')
    expect(container.textContent).toContain('Support-Tomes.bat')
    expect(container.textContent).toContain('Support Tomes.command')
    expect(container.textContent).toContain('./tomes.sh support')

    // Mounted diagnose folder shows host paths for bundles and blocked chunks.
    expect(container.textContent).toContain('D:\\Tomes\\data\\diagnose\\latest.md')
    expect(container.textContent).toContain('D:\\Tomes\\data\\diagnose\\blocked-chunks')

    // Copy button on a recent bundle copies the host path.
    fireEvent.click(screen.getByRole('button', { name: 'Copy path to latest.md' }))
    await waitFor(() =>
      expect(state.clipboardWrite).toHaveBeenCalledWith('D:\\Tomes\\data\\diagnose\\latest.md'),
    )

    // Build bundle now toast names the host path.
    fireEvent.click(screen.getByRole('button', { name: /Build bundle now/i }))
    await waitFor(() =>
      expect(state.toastSuccess).toHaveBeenCalledWith(
        expect.stringContaining('D:\\Tomes\\data\\diagnose\\latest.md'),
        expect.anything(),
      ),
    )
  })

  it('copies the host path for captured blocked chunks when host labels are present', async () => {
    localStorage.setItem('sbts:persist-blocked-chunks', '1')
    state.config = {
      terminal: false,
      file: false,
      logFilePath: '/tomes/config/tusks-tomes/diagnostics.log',
      diagnoseHostLabel: '/srv/campaign/data/diagnose',
    }
    state.chunks = [
      {
        filename: 'phase2-2026-12-18T12-00-00Z.txt',
        path: '/srv/campaign/data/diagnose/blocked-chunks/phase2-2026-12-18T12-00-00Z.txt',
        size: 1024,
        modifiedAt: '2026-12-18T12:00:00.000Z',
      },
    ]

    const { container } = render(<DiagnosticsCard />)
    await screen.findByText('phase2-2026-12-18T12-00-00Z.txt')
    expect(container.textContent).not.toContain('/tomes/')
    expect(container.textContent).toContain('/srv/campaign/data/diagnose/blocked-chunks')

    // Only the captured-chunk Copy path button exists (not one for diagnostics.log).
    const copyButtons = screen.getAllByRole('button', { name: 'Copy path' })
    expect(copyButtons).toHaveLength(1)
    fireEvent.click(copyButtons[0])
    await waitFor(() =>
      expect(state.clipboardWrite).toHaveBeenCalledWith(
        '/srv/campaign/data/diagnose/blocked-chunks/phase2-2026-12-18T12-00-00Z.txt',
      ),
    )
  })
})

describe('DiagnosticsCard with everything in Docker\u2019s own storage', () => {
  it('names no launcher and no address, and saves a bundle out', async () => {
    state.config = { ...state.config, inStorage: true }
    const { container } = render(<DiagnosticsCard />)
    const save = await screen.findByRole('link', { name: 'Save latest.md' })
    expect(save.getAttribute('href')).toBe('/api/diagnose/bundle/latest.md')
    expect(save.hasAttribute('download')).toBe(true)
    expect(container.textContent).not.toMatch(/launcher|\.bat/)
    fireEvent.click(screen.getByRole('button', { name: /Build bundle now/ }))
    await waitFor(() => expect(state.toastSuccess.mock.calls[0]?.[0]).toMatch(/Press Save/))
  })
})
