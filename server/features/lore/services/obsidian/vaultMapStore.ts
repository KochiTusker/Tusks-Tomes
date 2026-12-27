// Where the vault map lives: the app's cacheDir (or, for a vault read in the
// browser, beside that copy: browserCopy.ts), keyed by a hash of the vault
// path, beside the derived alias index. Never inside the vault, which Tusk's
// Tomes reads strictly read-only on the grounding path.
//
// Writing a map also writes the folder roles it gives to the lore folder's
// vault layout file (vaultLayoutStore.ts), the copy Tusk's Vault reads too.

import path from 'node:path'
import { createHash } from 'node:crypto'
import { readJson, writeJson } from '../../../../platform/appData.js'
import { derivedDirFor } from '../browserCopy.js'
import { slog } from '../../../../platform/slog.js'
import { readUserVaultLayout, readVaultLayout, writeVaultLayout } from './vaultLayoutStore.js'
import { VAULT_EXCLUDE_DIRS } from './vaultAdapter.js'
import type { VaultLayout } from '../../../../../shared/contracts/vaultLayout.js'
import {
  layoutFromMap,
  sanitizeVaultMap,
  type StoredVaultMap,
  type VaultStructure,
} from '../../../../../shared/contracts/vaultMap.js'

function vaultMapPath(vaultPath: string): string {
  const hash = createHash('sha1').update(vaultPath).digest('hex').slice(0, 12)
  return path.join(derivedDirFor(vaultPath), `${hash}.map.json`)
}

/** The stored map for a vault, or null when there is none or it no longer
 *  passes the sanitizer. */
export async function readStoredVaultMap(vaultPath: string): Promise<StoredVaultMap | null> {
  const raw = await readJson<Partial<StoredVaultMap> | null>(vaultMapPath(vaultPath), null)
  if (!raw || typeof raw.fingerprint !== 'string' || typeof raw.builtAt !== 'string') return null
  const map = sanitizeVaultMap(raw.map)
  const folders = (list: unknown) => (Array.isArray(list) ? list.filter((dir): dir is string => typeof dir === 'string') : [])
  return map ? { fingerprint: raw.fingerprint, builtAt: raw.builtAt, map, leftOut: folders(raw.leftOut), excluded: folders(raw.excluded) } : null
}

/** The user's own layout at the top of the vault, else the lore folder's
 *  layout file, if this vault's stored map wrote it. The
 *  file names no vault, so it is tied to the map by its `builtAt`, which the
 *  map write stamps on both: another vault's layout, or one left by an older
 *  map, is ignored and the built-in folder list is used instead. */
export async function readVaultLayoutFor(vaultPath: string): Promise<VaultLayout | null> {
  const own = await readUserVaultLayout(vaultPath)
  if (own) return own
  const stored = await readStoredVaultMap(vaultPath)
  if (!stored) return null
  const layout = await readVaultLayout()
  return layout && layout.builtAt !== '' && layout.builtAt === stored.builtAt ? layout : null
}

/** Store a map, and write its folder roles to the lore folder's layout file.
 *  Only the folders of the `structure` it was written for, and the ones it
 *  `excluded`, can become layout keys. */
export async function writeStoredVaultMap(
  vaultPath: string,
  written: Omit<StoredVaultMap, 'builtAt'>,
  structure: VaultStructure,
): Promise<StoredVaultMap> {
  const stored: StoredVaultMap = { ...written, builtAt: new Date().toISOString() }
  await writeJson(vaultMapPath(vaultPath), stored)
  await writeLayoutFromMap(vaultPath, stored, structure)
  return stored
}

/** Write the layout a stored map implies. A map with no roles (the model gave
 *  none) writes nothing; the file left on disk no longer matches its builtAt,
 *  so readVaultLayoutFor ignores it. A layout that can't be written does not
 *  undo the map: the map still helps the phases. */
async function writeLayoutFromMap(
  vaultPath: string,
  stored: StoredVaultMap,
  structure: VaultStructure,
): Promise<void> {
  const excluded = stored.excluded ?? []
  const rows = structure.folders.map((f) => f.path)
  const joined = structure.folderPaths.filter((dir) => !rows.includes(dir))
  const layout = layoutFromMap(stored.map, stored.builtAt, [...rows, ...joined, ...excluded], [...VAULT_EXCLUDE_DIRS, ...excluded], joined)
  if (!layout) return
  try {
    await writeVaultLayout(vaultPath, layout)
  } catch (err) {
    slog('vault-layout', { event: 'write_failed', error: (err as Error).message })
  }
}

/** Put a fresh map's layout back when the lore folder holds another one, as
 *  after switching to another vault and back: the map is still current, so
 *  no AI call is made, and its roles are written again from it. */
export async function restoreVaultLayout(
  vaultPath: string,
  stored: StoredVaultMap,
  structure: VaultStructure,
): Promise<void> {
  if (await readVaultLayoutFor(vaultPath)) return
  await writeLayoutFromMap(vaultPath, stored, structure)
}
