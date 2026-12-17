import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { judgeKey, sanitizeEngineConfig } from './transcriptionEngine.js'
import { priceSession } from '../../../../shared/contracts/transcriptionEngine.js'

describe('sanitizeEngineConfig', () => {
  it('defaults to local, no cutting, eight at a time', () => {
    expect(sanitizeEngineConfig(undefined)).toEqual({ version: 1, engine: 'local', cutSilence: false, cloudConcurrency: 8, cloudModel: 'openai/whisper-large-v3' })
  })

  it('keeps a valid choice and clamps concurrency', () => {
    expect(sanitizeEngineConfig({ engine: 'openrouter', cutSilence: true, cloudConcurrency: 500 })).toEqual({
      version: 1,
      engine: 'openrouter',
      cutSilence: true,
      cloudConcurrency: 32,
      cloudModel: 'openai/whisper-large-v3',
    })
    expect(sanitizeEngineConfig({ cloudModel: 'openai/whisper-large-v3-turbo' }).cloudModel).toBe('openai/whisper-large-v3-turbo')
    expect(sanitizeEngineConfig({ cloudModel: '../../key' }).cloudModel).toBe('openai/whisper-large-v3')
    expect(sanitizeEngineConfig({ engine: 'something', cutSilence: 'yes', cloudConcurrency: 0 })).toMatchObject({
      engine: 'local',
      cutSilence: false,
      cloudConcurrency: 1,
    })
  })
})

describe('judgeKey', () => {
  it('accepts a paid key with headroom', () => {
    expect(judgeKey(200, { data: { is_free_tier: false, limit_remaining: null, budgets: [] } }).state).toBe('ok')
  })
  it('refuses a free-tier key: Whisper is paid', () => {
    expect(judgeKey(200, { data: { is_free_tier: true } }).state).toBe('no-credit')
  })
  it('notices a spent key limit or budget', () => {
    expect(judgeKey(200, { data: { is_free_tier: false, limit_remaining: 0 } }).state).toBe('limit-reached')
    expect(judgeKey(200, { data: { is_free_tier: false, budgets: [{ remaining_usd: -0.2 }] } }).state).toBe('limit-reached')
  })
  it('calls a 401 invalid and a 500 unknown', () => {
    expect(judgeKey(401, null).state).toBe('invalid')
    expect(judgeKey(500, null).state).toBe('unknown')
  })
})

describe('priceSession', () => {
  const m = {
    tracks: 7,
    trackMs: 19 * 3_600_000,
    sentMs: 4 * 3_600_000,
    pieces: 3000,
    billedMsAtMinimum: { '10': 8 * 3_600_000 },
  }
  it('prices whole tracks against speech pieces', () => {
    const p = priceSession(m, { provider: 'DeepInfra', usdPerHour: 0.027, minBilledSeconds: 0 })!
    expect(p.wholeUsd).toBeCloseTo(0.513)
    expect(p.piecesUsd).toBeCloseTo(0.108)
  })
  it('bills short pieces at the provider minimum', () => {
    const p = priceSession(m, { provider: 'Groq', usdPerHour: 0.111, minBilledSeconds: 10 })!
    expect(p.piecesUsd).toBeCloseTo(0.888)
  })
  it('gives no price for a rate whose unit is unclear', () => {
    expect(priceSession(m, { provider: 'X', usdPerHour: null, minBilledSeconds: 0 })).toBeNull()
  })
})

// ----- the routes, against a real config dir in tmp -----

describe('transcription engine routes', () => {
  let WORK: string
  beforeEach(async () => {
    WORK = await fs.mkdtemp(path.join(tmpdir(), 'engine-route-test-'))
    vi.resetModules()
    vi.doMock('../../../platform/appData.js', async () => ({
      ...(await vi.importActual<object>('../../../platform/appData.js')),
      configDir: () => WORK,
    }))
  })
  afterEach(async () => {
    vi.doUnmock('../../../platform/appData.js')
    vi.restoreAllMocks()
    vi.resetModules()
    await fs.rm(WORK, { recursive: true, force: true })
  })

  async function withServer<T>(fn: (base: string) => Promise<T>): Promise<T> {
    const mod = await import('./transcriptionEngine.js')
    const app = express()
    app.use(express.json())
    app.use('/api/transcription-engine', mod.transcriptionEngineRouter())
    const server = createServer(app)
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    try {
      return await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/transcription-engine`)
    } finally {
      await new Promise<void>((r) => server.close(() => r()))
    }
  }

  it('with the local engine, sends nothing to OpenRouter when Settings or an upload asks', async () => {
    const realFetch = globalThis.fetch
    const outbound: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input)
      if (!url.startsWith('http://127.0.0.1')) outbound.push(url)
      return realFetch(input, init)
    })
    const body = await withServer(async (base) => {
      const put = await realFetch(base, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cutSilence: true }),
      })
      expect((await put.json()).key.state).toBe('unchecked')
      return (await realFetch(base)).json()
    })
    expect(body.config.engine).toBe('local')
    expect(body.key.state).toBe('unchecked')
    expect(body.models).toEqual([])
    expect(outbound).toEqual([])
  })

  it('reads a damaged setting as the defaults, and a save repairs it', async () => {
    await fs.writeFile(path.join(WORK, 'transcription-engine.json'), '{ not json')
    await withServer(async (base) => {
      const got = await fetch(base)
      expect(got.status).toBe(200)
      expect((await got.json()).config.engine).toBe('local')
      const put = await fetch(base, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cutSilence: true }),
      })
      expect(put.status).toBe(200)
    })
    const saved = JSON.parse(await fs.readFile(path.join(WORK, 'transcription-engine.json'), 'utf8'))
    expect(saved).toMatchObject({ engine: 'local', cutSilence: true })
  })

  it('lets only this computer start a run once the cloud engine is chosen', async () => {
    const mod = await import('./transcriptionEngine.js')
    const gate = mod.cloudRunsFromThisComputerOnly()
    const run = (remoteAddress: string) =>
      new Promise<number | 'next'>((resolve) => {
        const res = { status: (code: number) => ({ json: () => resolve(code) }) }
        gate({ socket: { remoteAddress } } as never, res as never, () => resolve('next'))
      })

    expect(await run('192.168.1.20')).toBe('next') // local engine: free, LAN may start it
    await fs.writeFile(path.join(WORK, 'transcription-engine.json'), JSON.stringify({ version: 1, engine: 'openrouter' }))
    expect(await run('192.168.1.20')).toBe(403)
    expect(await run('127.0.0.1')).toBe('next')
  })
})
