// Host-header allowlist (DNS-rebinding defence).
//
// Express's same-origin gate covers state-changing methods, but
// `GET /api/provider-keys` would otherwise be exfiltratable by a
// page that DNS-rebinds the user's browser to 127.0.0.1. The Host
// header on a rebound request is the attacker-controlled hostname
// (e.g. `evil.com:5173`), not the user's local listener. By requiring
// `Host` to match a fixed loopback allowlist, we close that gap.
//
// When TUSKS_HOST opens the app to the home network, other devices reach
// it by this computer's network address, so any literal IP address is
// accepted as well. Rebinding needs a DNS name the attacker controls; a
// page whose address is a plain IP was served by that IP. Names are
// refused, apart from localhost and a name given as TUSKS_HOST itself.
//
// Extracted from server/index.ts so the predicate is unit-testable
// without re-implementing it in the test file.

import { isIP } from 'node:net'
import type { RequestHandler } from 'express'

export type HostAllowlistOptions = {
  /** TUSKS_HOST value the server bound to. The loopback default accepts
   *  only loopback forms; anything else also accepts IP addresses. */
  host: string
  /** Listening port — used to build the canonical allowed `Host` values. */
  port: number
}

/** Pure predicate, exported for unit testing.
 *
 *  Returns true iff the case-folded `host` header value matches one of
 *  the canonical loopback forms for `port`. */
export function isAllowedHost(host: string, port: number): boolean {
  const lc = host.toLowerCase()
  return (
    lc === `127.0.0.1:${port}` ||
    lc === `localhost:${port}` ||
    lc === `[::1]:${port}`
  )
}

/** Pure predicate, exported for unit testing.
 *
 *  Returns true iff the `host` header value is one a device on the home
 *  network would send: a literal IP address, localhost, or the name the
 *  server was told to bind to. Any port, so a forwarded port still works. */
export function isAllowedNetworkHost(host: string, boundHost: string): boolean {
  const match = /^(?:\[([^\]]+)\]|([^:[\]]+))(?::\d{1,5})?$/.exec(host)
  if (!match) return false
  const [, bracketed, plain] = match
  if (bracketed !== undefined) return isIP(bracketed) === 6
  const name = plain.toLowerCase()
  return isIP(name) === 4 || name === 'localhost' || name === boundHost.toLowerCase()
}

/** Express middleware. 421s any request whose `Host` header isn't one the
 *  app is opened by. */
export function hostAllowlist(opts: HostAllowlistOptions): RequestHandler {
  return (req, res, next) => {
    const host = req.headers.host ?? ''
    if (opts.host === '127.0.0.1') {
      if (isAllowedHost(host, opts.port)) return next()
      return res.status(421).json({ error: 'Misdirected request' })
    }
    if (isAllowedNetworkHost(host, opts.host)) return next()
    return res.status(421).json({
      error:
        'Open Tomes by the network address of the computer running it, ' +
        `for example http://192.168.1.10:${opts.port}, not by a name.`,
    })
  }
}
