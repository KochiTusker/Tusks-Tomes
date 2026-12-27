// `fetch` for the app's own /api routes, answered by the app in this process.
//
// A run on the server asks the same routes a page would, through the same
// gates and handlers, but over a pair of streams rather than a socket: no port
// to find, nothing on the network, and no time limit on a local model that
// takes ten minutes to answer.

import http, { type RequestListener } from 'node:http'
import { Duplex } from 'node:stream'

/** One end of a connection inside the process: what is written to it is read
 *  from its other end, and closing either closes both. */
class PipeEnd extends Duplex {
  other!: PipeEnd
  /** Set while the other end is full; its next read lets the writer go on. */
  private letGo: (() => void) | null = null
  // What the loopback gate reads: this caller is this process.
  readonly remoteAddress = '127.0.0.1'

  override _read(): void {
    const { letGo } = this.other
    this.other.letGo = null
    letGo?.()
  }
  override _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void): void {
    if (this.other.destroyed) return done()
    if (this.other.push(chunk)) done()
    else this.letGo = done
  }
  override _final(done: () => void): void {
    if (!this.other.destroyed) this.other.push(null)
    done()
  }
  override _destroy(err: Error | null, done: (err: Error | null) => void): void {
    done(err)
    if (!this.other.destroyed) this.other.destroy()
  }
}

function connection(): [PipeEnd, PipeEnd] {
  const [a, b] = [new PipeEnd(), new PipeEnd()]
  a.other = b
  b.other = a
  return [a, b]
}

/** `port` is the one the app expects to be addressed by (hostAllowlist). */
export function inProcessFetch(app: RequestListener, port: number): typeof fetch {
  // Never listens; it only turns a stream into a request for the app.
  const server = http.createServer(app)

  return async (input, init = {}) => {
    const signal = init.signal ?? undefined
    signal?.throwIfAborted()
    const [ours, theirs] = connection()
    // Its own agent, so this connection can never be handed to an ordinary
    // request to the same address.
    const agent = Object.assign(new http.Agent(), { createConnection: () => ours })
    return new Promise<Response>((resolve, reject) => {
      const req = http.request({
        agent,
        host: 'localhost',
        port,
        path: String(input),
        method: init.method ?? 'GET',
        headers: Object.fromEntries(new Headers(init.headers)),
      })
      const settle = (finish: () => void) => {
        signal?.removeEventListener('abort', onAbort)
        finish()
      }
      // The route sees its caller leave, as it does when a page is closed.
      const onAbort = () => {
        req.destroy()
        settle(() => reject(signal!.reason))
      }
      signal?.addEventListener('abort', onAbort)
      req.on('error', (err) => settle(() => reject(err)))
      req.on('response', (res) => {
        const parts: Buffer[] = []
        res.on('data', (part: Buffer) => parts.push(part))
        res.on('error', (err) => settle(() => reject(err)))
        res.on('end', () =>
          settle(() => {
            const status = res.statusCode ?? 500
            const headers = Object.entries(res.headers).map(([k, v]): [string, string] => [k, String(v)])
            const empty = status === 204 || status === 304
            resolve(new Response(empty ? null : Buffer.concat(parts), { status, headers }))
          }),
        )
      })
      if (init.body !== undefined && init.body !== null) req.write(init.body as string)
      req.end()
      server.emit('connection', theirs)
    })
  }
}
