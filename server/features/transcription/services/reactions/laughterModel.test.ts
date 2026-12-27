import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'

let work: string
let ensureLaughterModel: typeof import('./laughterModel.js').ensureLaughterModel

beforeEach(async () => {
  work = await fs.mkdtemp(path.join(tmpdir(), 'laughter-model-test-'))
  vi.resetModules()
  vi.doMock('../../../../platform/appData.js', async () => ({
    ...(await vi.importActual<object>('../../../../platform/appData.js')),
    cacheDir: () => work,
  }))
  ;({ ensureLaughterModel } = await import('./laughterModel.js'))
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.doUnmock('../../../../platform/appData.js')
  await fs.rm(work, { recursive: true, force: true })
})

describe('ensureLaughterModel', () => {
  it('refuses, and does not keep, a file that is not the published model', async () => {
    const get = vi.fn(async (_url: string) => new Response('a sign-in page'))
    vi.stubGlobal('fetch', get)
    await expect(ensureLaughterModel()).rejects.toThrow(/did not arrive intact/)
    expect(await fs.readdir(work)).toEqual([])
    // One pinned revision, and nothing about the user or the session.
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      'https://huggingface.co/mispeech/ced-tiny/resolve/ace276d29dd0bb3f3517b0fa8cf300738c409019/model.onnx',
    ])
  })

  it('says what went wrong in plain words, tries twice, and shares that between asks', async () => {
    const get = vi.fn(async () => { throw new Error('fetch failed') })
    vi.stubGlobal('fetch', get)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const asks = [ensureLaughterModel(), ensureLaughterModel()]
    await Promise.allSettled(asks)
    for (const ask of asks) await expect(ask).rejects.toThrow(/could not be downloaded \(fetch failed\)\. Check the internet/)
    expect(get).toHaveBeenCalledTimes(2)
  })
})
