// Which Foundry may add dice files to Tomes, and how one earns that.
//
// Linking starts here and nowhere else: the user asks Tomes for a code and
// types it in Foundry. Until they ask, there is nothing a website could talk
// to, and it can never raise a question here for somebody to agree to by
// mistake. The code works once, for a few minutes, and a handful of wrong
// guesses ends it.
//
// The key Foundry gets for it is stored as a hash, works only from the address
// that typed the code, and can do one thing: add a dice file.

import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import path from 'node:path'
import { configDir, writeJson } from '../../../platform/appData.js'
import { parseJsonObject, readSavedFile } from '../../../platform/savedFile.js'
import type { FoundryLink, LinkCode } from '../../../../shared/contracts/foundryLink.js'

export const CODE_MINUTES = 10
const MAX_GUESSES = 5
const MAX_LINKS = 20
/** No letters or digits that look alike. */
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 8

type StoredLink = FoundryLink & { keyHash: string }

const file = () => path.join(configDir(), 'foundry-links.json')
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const sameText = (a: string, b: string) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)))

// In memory only: a code means nothing after a restart.
let open: (LinkCode & { guesses: number }) | null = null

function currentCode() {
  if (open && Date.now() > open.until) open = null
  return open
}

export function linkCode(): LinkCode | null {
  const now = currentCode()
  return now && { code: now.code, until: now.until }
}

export function startLinking(): LinkCode {
  const code = Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('')
  open = { code, until: Date.now() + CODE_MINUTES * 60_000, guesses: 0 }
  return { code, until: open.until }
}

export function stopLinking(): void {
  open = null
}

/** A web address as a browser names it, or null. "null" (a sandboxed page) and
 *  a missing one are nobody, so they can never be linked. */
export function webOrigin(raw: string | undefined): string | null {
  try {
    const url = new URL(raw ?? '')
    return /^https?:$/.test(url.protocol) && url.origin === raw ? raw : null
  } catch {
    return null
  }
}

/** A damaged file links nobody. One that can't be opened just now is an error,
 *  so that a change never writes an empty list over it. */
async function load(): Promise<StoredLink[]> {
  const saved = await readSavedFile(file(), parseJsonObject)
  if (saved.state === 'unreadable') throw new Error(`the Foundry links can't be read: ${saved.reason}`)
  const links = saved.state === 'ok' ? saved.value.links : null
  const isLink = (l: Partial<StoredLink> | null): l is StoredLink =>
    !!l && [l.id, l.origin, l.linkedAt, l.keyHash].every((v) => typeof v === 'string')
  return Array.isArray(links) ? links.filter(isLink) : []
}

/** Reading and writing back is one step, so two changes never undo each other. */
let lastChange: Promise<unknown> = Promise.resolve()
function change(edit: (links: StoredLink[]) => StoredLink[]): Promise<void> {
  const mine = lastChange.then(async () => writeJson(file(), { version: 1, links: edit(await load()) }))
  lastChange = mine.catch(() => {})
  return mine
}

export async function listLinks(): Promise<FoundryLink[]> {
  return (await load()).map(({ id, origin, linkedAt, lastReceivedAt }) => ({ id, origin, linkedAt, lastReceivedAt }))
}

/** The key for whoever knows the code, or null. Linking the same address again
 *  replaces its earlier key. */
export async function linkWith(code: unknown, origin: string): Promise<string | null> {
  const now = currentCode()
  if (!now || typeof code !== 'string') return null
  if (!sameText(code.toUpperCase().replace(/[^A-Z0-9]/g, ''), now.code)) {
    now.guesses += 1
    if (now.guesses >= MAX_GUESSES) open = null
    return null
  }
  open = null
  const key = randomBytes(32).toString('base64url')
  const link: StoredLink = { id: randomUUID(), origin, linkedAt: new Date().toISOString(), keyHash: hash(key) }
  await change((links) => [...links.filter((l) => l.origin !== origin), link].slice(-MAX_LINKS))
  return key
}

export const isLinked = async (origin: string) => (await load()).some((l) => l.origin === origin)

/** Whether this key belongs to this address. */
export async function holdsKey(origin: string, authorization: string | undefined): Promise<boolean> {
  const key = /^Bearer (\S+)$/.exec(authorization ?? '')?.[1] ?? ''
  const link = (await load()).find((l) => l.origin === origin)
  return !!link && sameText(hash(key), link.keyHash)
}

export const noteReceived = (origin: string) =>
  change((links) => links.map((l) => (l.origin === origin ? { ...l, lastReceivedAt: new Date().toISOString() } : l)))

export const removeLink = (id: string) => change((links) => links.filter((l) => l.id !== id))
