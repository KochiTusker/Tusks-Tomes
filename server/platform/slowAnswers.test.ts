// The server's own fetch waits for as long as it is told to, not for Node's
// five minutes. Seconds stand in for minutes: the default limit is measured
// from the outside by setting one far shorter than the answer.

import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { LONGEST_ANSWER_MS } from '../../shared/engine/providers/constants.js'
import { waitForSlowAnswers } from './slowAnswers.js'

let server: Server
let url: string
const before = getGlobalDispatcher()

beforeAll(async () => {
  server = createServer((_req, res) => void setTimeout(() => res.end('the answer'), 2500))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})
afterEach(() => setGlobalDispatcher(before))
afterAll(() => void server.close())

describe('a slow answer', () => {
  it('is waited for', async () => {
    // What Node does on its own, sooner: gives up on an answer that is coming.
    setGlobalDispatcher(new Agent({ headersTimeout: 500 }))
    await expect(fetch(url)).rejects.toMatchObject({ cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } })
    waitForSlowAnswers()
    expect(await (await fetch(url)).text()).toBe('the answer')
  }, 15_000)

  it('is waited for no longer than the limit', async () => {
    waitForSlowAnswers(500)
    await expect(fetch(url)).rejects.toMatchObject({ cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } })
  }, 15_000)

  it('has the same limit as a call to a plan’s own program', () => {
    expect(LONGEST_ANSWER_MS).toBe(30 * 60_000)
  })
})
