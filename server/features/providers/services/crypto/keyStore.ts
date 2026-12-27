// Encrypted API key storage (ROADMAP Step 6).
//
// Algorithm: AES-256-GCM. Key derivation: scrypt over a stable machine
// identity (hostname + username + platform) salted by a per-machine random
// value stored alongside the ciphertext. This is OBFUSCATION, not high-grade
// cryptography — the keys are recoverable on the same machine. A future
// step could layer a user-supplied master password on top.

import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import { ensureDir, providersFile, saltFile, writeFileAtomic } from '../../../../platform/appData.js'
import path from 'node:path'
import { beforeReplacing, parseJsonObject, readSavedFile, watchSavedFile } from '../../../../platform/savedFile.js'
import type { SavedFileProblem } from '../../../../../shared/contracts/savedFileProblem.js'

export type ProviderKey =
  | 'gemini'
  | 'geminiFallback'
  // JSON-encoded `{ baseUrl, username?, password?, bearerToken? }`. Stored as
  // a single keystore slot so the password / token sits behind the same
  // machine-bound encryption as the cloud API keys.
  | 'unsloth'
  | 'openrouter'

export type KeyBundle = Partial<Record<ProviderKey, string>>

type EncryptedDocument = {
  version: 1
  iv: string
  authTag: string
  ciphertext: string
}

async function readSalt(): Promise<Buffer> {
  const file = saltFile()
  try {
    return await fs.readFile(file)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    await ensureDir(path.dirname(file))
    const fresh = randomBytes(16)
    await fs.writeFile(file, fresh)
    return fresh
  }
}

async function deriveKey(): Promise<Buffer> {
  const salt = await readSalt()
  const identity = `${os.hostname()}::${os.userInfo().username}::${os.platform()}`
  return scryptSync(identity, salt, 32)
}

async function writeDocument(doc: EncryptedDocument): Promise<void> {
  const file = providersFile()
  await writeFileAtomic(file, JSON.stringify(doc, null, 2))
}

async function encrypt(plain: KeyBundle): Promise<EncryptedDocument> {
  const key = await deriveKey()
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const json = Buffer.from(JSON.stringify(plain), 'utf8')
  const ciphertext = Buffer.concat([cipher.update(json), cipher.final()])
  const authTag = cipher.getAuthTag()
  return {
    version: 1,
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  }
}

function decrypt(doc: EncryptedDocument, key: Buffer): KeyBundle {
  const iv = Buffer.from(doc.iv, 'base64')
  const authTag = Buffer.from(doc.authTag, 'base64')
  const ciphertext = Buffer.from(doc.ciphertext, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(authTag)
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  return JSON.parse(plain.toString('utf8')) as KeyBundle
}

// One-time .env migration: if no providers.enc exists yet and the caller's
// process has env vars for any provider, seed the bundle from them so the
// upgrade is invisible. Called automatically on first `loadKeys()`.
function seedFromEnv(): KeyBundle {
  const env = process.env
  const seed: KeyBundle = {}
  if (env.PAID_GEMINI_API_KEY) seed.gemini = env.PAID_GEMINI_API_KEY
  if (env.VITE_GEMINI_API_KEY && env.VITE_GEMINI_API_KEY !== env.PAID_GEMINI_API_KEY) {
    if (!seed.gemini) seed.gemini = env.VITE_GEMINI_API_KEY
    else seed.geminiFallback = env.VITE_GEMINI_API_KEY
  }
  if (env.OPENROUTER_API_KEY) seed.openrouter = env.OPENROUTER_API_KEY
  return seed
}

/** The last file that unlocked, so looking again costs no key derivation. */
let unlocked: { sealed: string; keys: KeyBundle } | null = null

/** The keys on disk; null for a first start. `damaged` includes a file locked
 *  to another computer or account, which this one can never open. */
async function readStored(): Promise<{ keys: KeyBundle | null; problem?: SavedFileProblem }> {
  const saved = await readSavedFile(providersFile(), parseJsonObject)
  if (saved.state === 'missing') return { keys: null }
  if (saved.state !== 'ok') return { keys: {}, problem: saved.state }
  const sealed = JSON.stringify(saved.value)
  if (unlocked?.sealed === sealed) return { keys: unlocked.keys }
  let key: Buffer
  try {
    key = await deriveKey()
  } catch {
    return { keys: {}, problem: 'unreadable' }
  }
  try {
    unlocked = { sealed, keys: decrypt(saved.value as unknown as EncryptedDocument, key) }
    return { keys: unlocked.keys }
  } catch {
    return { keys: {}, problem: 'damaged' }
  }
}

watchSavedFile('keys', { file: providersFile, check: async () => (await readStored()).problem })

let cache: KeyBundle | null = null

// Promise-chain mutex for write paths. setKey / clearKey are
// read-modify-write under an atomic rename, so two concurrent calls
// could either race on the rename (EPERM on Windows) or last-writer-
// wins on the in-memory cache. Chaining via `writeChain = writeChain.then(...)`
// serialises all writes in arrival order. Reads (loadKeys) intentionally
// don't take the lock — they're idempotent against the on-disk doc.
let writeChain: Promise<unknown> = Promise.resolve()
function serializeWrite<T>(body: () => Promise<T>): Promise<T> {
  const next = writeChain.then(body, body)
  // Detach this run's failure from the chain so a single failed write
  // doesn't poison subsequent calls. The chain only needs to enforce
  // ordering, not success propagation.
  writeChain = next.catch(() => undefined)
  return next
}

export async function loadKeys(): Promise<KeyBundle> {
  if (cache) return cache
  const { keys, problem } = await readStored()
  // Not remembered, so putting a good file back is enough.
  if (problem) return {}
  if (!keys) {
    const seed = seedFromEnv()
    if (Object.keys(seed).length > 0) {
      console.warn(
        '[keystore] No providers.enc found — seeding from environment variables. Going forward, manage keys via the Settings tab.'
      )
      await writeDocument(await encrypt(seed))
    }
    cache = seed
    return cache
  }
  cache = keys
  return cache
}

/** Change the saved keys inside the write mutex, so concurrent calls see each
 *  other's updates. A file that will not open refuses the change, and a damaged
 *  one is copied before it is replaced. */
function changeKeys(change: (keys: KeyBundle) => KeyBundle): Promise<void> {
  return serializeWrite(async () => {
    const { problem } = await readStored()
    await beforeReplacing('keys', providersFile(), problem)
    const next = change({ ...(cache ?? (await loadKeys())) })
    await writeDocument(await encrypt(next))
    cache = next
  })
}

export async function setKey(name: ProviderKey, value: string): Promise<void> {
  return changeKeys((keys) => ({ ...keys, [name]: value }))
}

export async function clearKey(name: ProviderKey): Promise<void> {
  return changeKeys((keys) => {
    delete keys[name]
    return keys
  })
}

/** Read-only summary safe to expose over HTTP. */
export async function summarize(): Promise<{
  configured: ProviderKey[]
  hasFallback: { gemini: boolean }
}> {
  const bundle = await loadKeys()
  const configured = (Object.keys(bundle) as ProviderKey[]).filter((k) => !!bundle[k])
  return {
    configured,
    hasFallback: { gemini: !!bundle.geminiFallback },
  }
}
