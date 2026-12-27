// The add-on list says whether each add-on can be uninstalled here, so a
// screen offers Uninstall only where it can work.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'

const removable = vi.hoisted(() => ({ answer: async (): Promise<boolean> => true }))

vi.mock('../../addons/registry.js', () => ({
  ADDON_REGISTRY: [
    {
      kind: 'install',
      name: 'audio-addon',
      displayName: 'Audio Transcription',
      description: '',
      wip: false,
      isReady: async () => true,
      install: async () => 0,
      uninstall: async () => {},
      removable: () => removable.answer(),
      registerRoutes: () => {},
    },
  ],
}))
vi.mock('../../addons/featureRoutes.js', () => ({ FEATURE_ROUTES: [] }))
vi.mock('../../addons/loader.js', () => ({
  readAddonsConfig: async () => ({}),
  writeAddonsConfig: async () => {},
  isAddonConfigEnabled: () => true,
  isAddonLoaded: () => true,
}))

let server: Server
let base = ''

beforeAll(async () => {
  const { addonsRouter } = await import('./addons.js')
  const app = express()
  app.use(express.json())
  app.use('/api/addons', addonsRouter())
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

async function listed(): Promise<{ removable: boolean }> {
  const body = (await (await fetch(`${base}/api/addons`)).json()) as { addons: Array<{ removable: boolean }> }
  return body.addons[0]
}

describe('GET /api/addons removable', () => {
  it('is true where the payload can be removed', async () => {
    removable.answer = async () => true
    expect((await listed()).removable).toBe(true)
  })

  it('is false on a read-only install', async () => {
    removable.answer = async () => false
    expect((await listed()).removable).toBe(false)
  })

  it('stays true when the check itself fails, so Uninstall is still offered', async () => {
    removable.answer = async () => {
      throw new Error('boom')
    }
    expect((await listed()).removable).toBe(true)
  })
})
