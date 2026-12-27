// Which plans GET /api/providers says are signed in: they write before a key
// that bills, so a login must neither be made up nor lost.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { AddressInfo } from 'node:net'

type Status = { installed: boolean; authenticated: boolean; probeFailed?: string }
const claude = vi.hoisted(() => ({ now: {} as Status }))
vi.mock('./claudeCode.js', () => ({ claudeCodeStatus: async () => claude.now }))
vi.mock('./codex.js', () => ({ codexStatus: async () => ({ installed: false, authenticated: false }) }))
vi.mock('../../../addons/loader.js', () => ({ isAddonLoaded: () => true }))
vi.mock('../services/crypto/keyStore.js', () => ({
  summarize: async () => ({ configured: ['gemini'], hasFallback: { gemini: false } }),
}))

import { providersRouter } from './providers.js'

const asked = async () => {
  const server = express().use('/api/providers', providersRouter()).listen(0, '127.0.0.1')
  await new Promise((up) => server.once('listening', up))
  try {
    const { configured, signedIn } = await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/providers`)).json()
    return { configured, signedIn }
  } finally {
    server.close()
  }
}

describe('GET /api/providers', () => {
  beforeEach(() => void (claude.now = { installed: true, authenticated: true }))

  it('names a plan that is signed in', async () => {
    expect(await asked()).toEqual({ configured: ['gemini', 'claudeCode'], signedIn: ['claudeCode'] })
  })

  it('lists one that is there without a login as connected only', async () => {
    claude.now = { installed: true, authenticated: false }
    expect(await asked()).toEqual({ configured: ['gemini', 'claudeCode'], signedIn: [] })
  })

  it('keeps a login when the version check could not run', async () => {
    claude.now = { installed: false, authenticated: true, probeFailed: 'timed out' }
    expect(await asked()).toEqual({ configured: ['gemini', 'claudeCode'], signedIn: ['claudeCode'] })
  })

  it('does not count a login left behind by a tool that has gone', async () => {
    claude.now = { installed: false, authenticated: true }
    expect(await asked()).toEqual({ configured: ['gemini'], signedIn: [] })
  })
})
