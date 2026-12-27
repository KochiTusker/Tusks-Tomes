// Diagnose API integration test — mount the router on a random port,
// hit it over real HTTP. The bundle builder is mocked so we test the
// API surface contract (body validation, response shape) without
// touching the filesystem.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express, { type Express } from 'express'
import { promises as fs } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'

const bundleState = vi.hoisted(() => ({
  buildShouldThrow: false,
  buildResponse: {
    markdown: '# Bundle',
    latestPath: '/tmp/diagnose/latest.md',
    bundlePath: '/tmp/diagnose/diagnose-2026-05-24.md',
    signatures: [] as Array<{ id: string; severity: string; hint: string }>,
  },
  recentBundles: [] as Array<{ filename: string; path: string; size: number; modifiedAt: string }>,
  capturedChunks: [] as Array<{ filename: string; path: string; size: number; modifiedAt: string }>,
  captureResponse: {
    filename: 'phase2-2026-05-24.txt',
    path: '/tomes/Tusks-Tomes/.diagnose/blocked-chunks/phase2-2026-05-24.txt',
    bytesWritten: 64,
  },
}))

vi.mock('../services/diagnoseBundle.js', () => ({
  buildBundle: vi.fn(async () => {
    if (bundleState.buildShouldThrow) throw new Error('synthetic failure')
    return bundleState.buildResponse
  }),
  listRecentBundles: vi.fn(async () => bundleState.recentBundles),
}))

vi.mock('../services/blockedChunkCapture.js', () => ({
  captureBlockedChunk: vi.fn(async () => bundleState.captureResponse),
  listCapturedChunks: vi.fn(async () => bundleState.capturedChunks),
}))

import { diagnoseRouter } from './diagnose.js'

async function serve(): Promise<{ port: number; close: () => Promise<void>; app: Express }> {
  const app = express()
  app.use(express.json({ limit: '5mb' }))
  app.use('/api/diagnose', diagnoseRouter())
  const server = http.createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address() as AddressInfo
  return {
    port: addr.port,
    close: () => new Promise((resolve) => server.close(() => resolve())),
    app,
  }
}

beforeEach(() => {
  bundleState.buildShouldThrow = false
  bundleState.buildResponse = {
    markdown: '# Bundle',
    latestPath: '/tmp/diagnose/latest.md',
    bundlePath: '/tmp/diagnose/diagnose-2026-05-24.md',
    signatures: [],
  }
  bundleState.recentBundles = []
  bundleState.capturedChunks = []
  bundleState.captureResponse = {
    filename: 'phase2-2026-05-24.txt',
    path: '/tomes/Tusks-Tomes/.diagnose/blocked-chunks/phase2-2026-05-24.txt',
    bytesWritten: 64,
  }
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('POST /api/diagnose/bundle', () => {
  it('builds a bundle with manual trigger when no body fields are set', async () => {
    const { port, close } = await serve()
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/diagnose/bundle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      expect(res.ok).toBe(true)
      const body = await res.json()
      expect(body.ok).toBe(true)
      expect(body.latestPath).toBe('/tmp/diagnose/latest.md')
      expect(body.signaturesMatched).toBe(0)
    } finally {
      await close()
    }
  })

  it('echoes matched signatures in the response', async () => {
    bundleState.buildResponse.signatures = [
      { id: 'chunk_latency_outlier', severity: 'warning', hint: 'foo' },
      { id: 'auto_fallback_mid_run', severity: 'warning', hint: 'bar' },
    ]
    const { port, close } = await serve()
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/diagnose/bundle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trigger: 'hard_error' }),
      })
      const body = await res.json()
      expect(body.signaturesMatched).toBe(2)
      expect(body.signatures).toEqual([
        { id: 'chunk_latency_outlier', severity: 'warning' },
        { id: 'auto_fallback_mid_run', severity: 'warning' },
      ])
    } finally {
      await close()
    }
  })

  it('passes trigger / symbolHint / errorMessage / errorStack / currentState through to buildBundle', async () => {
    const { buildBundle } = await import('../services/diagnoseBundle.js')
    const { port, close } = await serve()
    try {
      await fetch(`http://127.0.0.1:${port}/api/diagnose/bundle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trigger: 'soft_match',
          symbolHint: 'runPhase3',
          errorMessage: 'boom',
          errorStack: 'Error: boom\n    at runPhase3 (foo.ts:1:1)',
          currentState: { status: 'error' },
        }),
      })
      expect(buildBundle).toHaveBeenCalledWith(
        expect.objectContaining({
          trigger: 'soft_match',
          symbolHint: 'runPhase3',
          errorMessage: 'boom',
          errorStack: expect.stringContaining('runPhase3'),
          currentState: { status: 'error' },
        }),
      )
    } finally {
      await close()
    }
  })

  it('falls back to manual trigger when trigger value is invalid', async () => {
    const { buildBundle } = await import('../services/diagnoseBundle.js')
    const { port, close } = await serve()
    try {
      await fetch(`http://127.0.0.1:${port}/api/diagnose/bundle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trigger: 'bogus' }),
      })
      expect(buildBundle).toHaveBeenCalledWith(
        expect.objectContaining({ trigger: 'manual' }),
      )
    } finally {
      await close()
    }
  })

  it('drops malformed browserRing entries but preserves valid ones', async () => {
    const { buildBundle } = await import('../services/diagnoseBundle.js')
    const { port, close } = await serve()
    try {
      await fetch(`http://127.0.0.1:${port}/api/diagnose/bundle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          browserRing: [
            { ts: 1000, cat: 'pipeline', payload: { ok: true } },
            { cat: '', payload: {} }, // invalid — empty cat
            'not an object', // invalid
            { ts: 2000, cat: 'gemini', payload: { ok: true } },
          ],
        }),
      })
      const call = (buildBundle as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
        browserRing: unknown[]
      }
      expect(call.browserRing).toHaveLength(2)
    } finally {
      await close()
    }
  })

  it('returns 500 when buildBundle throws', async () => {
    bundleState.buildShouldThrow = true
    const { port, close } = await serve()
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/diagnose/bundle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      expect(res.status).toBe(500)
      const body = await res.json()
      expect(body.ok).toBe(false)
      expect(body.error).toContain('synthetic')
    } finally {
      await close()
    }
  })
})

describe('GET /api/diagnose/bundle/:filename', () => {
  it('downloads a listed bundle, and nothing else', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tomes-bundle-'))
    const file = path.join(dir, 'latest.md')
    await fs.writeFile(file, '# Bundle')
    await fs.writeFile(path.join(dir, 'other.md'), 'not listed')
    bundleState.recentBundles = [{ filename: 'latest.md', path: file, size: 8, modifiedAt: '2026-01-01T00:00:00.000Z' }]
    const s = await serve()
    try {
      const get = (name: string) => fetch(`http://127.0.0.1:${s.port}/api/diagnose/bundle/${name}`)
      const saved = await get('latest.md')
      expect(await saved.text()).toBe('# Bundle')
      expect(saved.headers.get('content-disposition')).toBe('attachment; filename="latest.md"')
      for (const name of ['other.md', '..%2Fother.md', encodeURIComponent(path.join(dir, 'other.md'))]) expect((await get(name)).status).toBe(404)
    } finally {
      await s.close()
      await fs.rm(dir, { recursive: true })
    }
  })
})

describe('GET /api/diagnose/recent', () => {
  it('returns the listRecentBundles output verbatim', async () => {
    bundleState.recentBundles = [
      { filename: 'latest.md', path: '/tmp/.diagnose/latest.md', size: 1234, modifiedAt: '2026-05-24T13:00:00Z' },
      { filename: 'diagnose-2026-05-24T12-00-00Z.md', path: '/tmp/.diagnose/diagnose-2026-05-24T12-00-00Z.md', size: 1100, modifiedAt: '2026-05-24T12:00:00Z' },
    ]
    const { port, close } = await serve()
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/diagnose/recent`)
      expect(res.ok).toBe(true)
      const body = await res.json()
      expect(body.bundles).toHaveLength(2)
      expect(body.bundles[0].filename).toBe('latest.md')
    } finally {
      await close()
    }
  })

  it('returns empty list when listRecentBundles returns []', async () => {
    bundleState.recentBundles = []
    const { port, close } = await serve()
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/diagnose/recent`)
      const body = await res.json()
      expect(body.bundles).toEqual([])
    } finally {
      await close()
    }
  })

  it('maps bundle and blocked-chunk paths to TUSKS_DIAGNOSE_DIR_LABEL (or data/diagnose via TUSKS_LORE_DIR_LABEL)', async () => {
    const saved = {
      diag: process.env.TUSKS_DIAGNOSE_DIR_LABEL,
      lore: process.env.TUSKS_LORE_DIR_LABEL,
    }
    delete process.env.TUSKS_DIAGNOSE_DIR_LABEL
    delete process.env.TUSKS_LORE_DIR_LABEL
    bundleState.recentBundles = [
      { filename: 'latest.md', path: '/tomes/Tusks-Tomes/.diagnose/latest.md', size: 1234, modifiedAt: '2026-05-24T13:00:00Z' },
    ]
    bundleState.capturedChunks = [
      {
        filename: 'phase2-2026-05-24.txt',
        path: '/tomes/Tusks-Tomes/.diagnose/blocked-chunks/phase2-2026-05-24.txt',
        size: 64,
        modifiedAt: '2026-05-24T13:00:00Z',
      },
    ]
    bundleState.buildResponse = {
      markdown: '# Bundle',
      latestPath: '/tomes/Tusks-Tomes/.diagnose/latest.md',
      bundlePath: '/tomes/Tusks-Tomes/.diagnose/diagnose-2026-05-24.md',
      signatures: [],
    }
    const { port, close } = await serve()
    try {
      process.env.TUSKS_DIAGNOSE_DIR_LABEL = 'D:\\Tomes\\data\\diagnose'
      const recent = await (await fetch(`http://127.0.0.1:${port}/api/diagnose/recent`)).json()
      expect(recent.bundles[0].path).toBe('D:\\Tomes\\data\\diagnose\\latest.md')

      const built = await (
        await fetch(`http://127.0.0.1:${port}/api/diagnose/bundle`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trigger: 'manual' }),
        })
      ).json()
      expect(built.latestPath).toBe('D:\\Tomes\\data\\diagnose\\latest.md')
      expect(built.bundlePath).toBe('D:\\Tomes\\data\\diagnose\\diagnose-2026-05-24.md')

      const chunks = await (await fetch(`http://127.0.0.1:${port}/api/diagnose/captured-chunks`)).json()
      expect(chunks.chunks[0].path).toBe('D:\\Tomes\\data\\diagnose\\blocked-chunks\\phase2-2026-05-24.txt')

      const captured = await (
        await fetch(`http://127.0.0.1:${port}/api/diagnose/capture-blocked-chunk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: 'PC-Alpha tests blocked chunk capture.' }),
        })
      ).json()
      expect(captured.path).toBe('D:\\Tomes\\data\\diagnose\\blocked-chunks\\phase2-2026-05-24.txt')

      delete process.env.TUSKS_DIAGNOSE_DIR_LABEL
      process.env.TUSKS_LORE_DIR_LABEL = '/srv/campaign/Tusks-Lore'
      const fallback = await (await fetch(`http://127.0.0.1:${port}/api/diagnose/recent`)).json()
      expect(fallback.bundles[0].path).toBe('data/diagnose/latest.md')
      const fallbackChunks = await (await fetch(`http://127.0.0.1:${port}/api/diagnose/captured-chunks`)).json()
      expect(fallbackChunks.chunks[0].path).toBe('data/diagnose/blocked-chunks/phase2-2026-05-24.txt')
    } finally {
      await close()
      if (saved.diag === undefined) delete process.env.TUSKS_DIAGNOSE_DIR_LABEL
      else process.env.TUSKS_DIAGNOSE_DIR_LABEL = saved.diag
      if (saved.lore === undefined) delete process.env.TUSKS_LORE_DIR_LABEL
      else process.env.TUSKS_LORE_DIR_LABEL = saved.lore
    }
  })
})
