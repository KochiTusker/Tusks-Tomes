// Where the vault layout file lives: the root of the Tusk's Lore folder,
// beside its marker, so Tusk's Vault reads the same file
// (shared/contracts/vaultLayout.ts). Never inside the Obsidian vault, which
// Tusk's Tomes reads strictly read-only on the grounding path: when the lore
// folder is the vault, or sits inside it, nothing is written.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { resolveLoreRoot } from '../../../../platform/loreRoot.js'
import { createDocumentStore } from '../../../../platform/documentStore.js'
import { slog } from '../../../../platform/slog.js'
import {
  sanitizeVaultLayout,
  VAULT_LAYOUT_FILENAME,
  type VaultLayout,
} from '../../../../../shared/contracts/vaultLayout.js'

function layoutStore(loreRoot: string) {
  return createDocumentStore<VaultLayout | null>({
    file: () => path.join(loreRoot, VAULT_LAYOUT_FILENAME),
    seed: () => null,
    sanitize: sanitizeVaultLayout,
    // An absent file is "no layout": reading never creates one.
    persistSeedOnRead: false,
  })
}

/** True when `inner` is `outer` or a folder beneath it, compared on the real
 *  paths: a symlink or junction on either side must not let the file land in
 *  the vault through another name. Windows and macOS folders are compared
 *  case-insensitively, as their file systems are by default. A path that
 *  can't be resolved counts as inside, so the write is refused. */
async function isWithin(inner: string, outer: string): Promise<boolean> {
  let a: string
  let b: string
  try {
    ;[a, b] = await Promise.all([fs.realpath(inner), fs.realpath(outer)])
  } catch {
    return true
  }
  if (process.platform === 'win32' || process.platform === 'darwin') {
    a = a.toLowerCase()
    b = b.toLowerCase()
  }
  const rel = path.relative(b, a)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** A layout file the user wrote at the top of their Input folder, or null.
 *  It is their own description of their vault: it wins over the one a map
 *  build writes, and carries no `builtAt` tie. A file Tomes wrote stamps a
 *  `builtAt`; when the Input folder is the very folder Tomes keeps its layout
 *  file in, such a file is not the user's, so it is left to the `builtAt`
 *  check against the stored map (readVaultLayoutFor) instead of winning
 *  unconditionally. */
export async function readUserVaultLayout(inputFolder: string): Promise<VaultLayout | null> {
  let layout: VaultLayout | null
  try {
    layout = await layoutStore(inputFolder).load()
  } catch {
    return null
  }
  if (!layout || layout.builtAt === '') return layout
  const { root } = await resolveLoreRoot()
  if (root && (await isWithin(root, inputFolder)) && (await isWithin(inputFolder, root))) return null
  return layout
}

/** The layout file in the lore folder, or null when there is no lore folder,
 *  no file, or a file that is not a usable version 1 layout. Null means
 *  every reader behaves exactly as it did before the file existed. */
export async function readVaultLayout(): Promise<VaultLayout | null> {
  const { root } = await resolveLoreRoot()
  if (!root) return null
  try {
    return await layoutStore(root).load()
  } catch {
    // Unparseable JSON or an unreadable file: the same as no file.
    return null
  }
}

export type VaultLayoutWrite =
  | { written: true; path: string }
  | { written: false; reason: 'no-lore-folder' | 'lore-folder-in-vault' }

/** Write a layout to the lore folder (atomically, through the document
 *  store's writer). Refuses when the lore folder is the vault or inside it.
 *  Reading the layout back goes through readVaultLayoutFor (vaultMapStore.ts),
 *  which honours it only for the vault whose map wrote it. */
export async function writeVaultLayout(vaultPath: string, layout: VaultLayout): Promise<VaultLayoutWrite> {
  const { root } = await resolveLoreRoot()
  if (!root) return { written: false, reason: 'no-lore-folder' }
  if (await isWithin(root, vaultPath)) return { written: false, reason: 'lore-folder-in-vault' }
  await layoutStore(root).save(layout)
  const file = path.join(root, VAULT_LAYOUT_FILENAME)
  slog('vault-layout', { event: 'written', roles: Object.keys(layout.roles).length })
  return { written: true, path: file }
}
