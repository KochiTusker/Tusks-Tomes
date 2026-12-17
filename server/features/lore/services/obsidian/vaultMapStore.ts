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
import { readVaultLayout, writeVaultLayout } from './vaultLayoutStore.js'
import { VAULT_EXCLUDE_DIRS } from './vaultAdapter.js'
import type { VaultLayout } from '../../../../../shared/contracts/vaultLayout.js'
import {
  layoutFromMap,
  sanitizeVaultMap,
  type StoredVaultMap,
  type VaultMap,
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
  return map ? { fingerprint: raw.fingerprint, builtAt: raw.builtAt, map } : null
}

/** The lore folder's layout file, if this vault's stored map wrote it. The
 *  file names no vault, so it is tied to the map by its `builtAt`, which the
 *  map write stamps on both: another vault's layout, or one left by an older
 *  map, is ignored and the built-in folder list is used instead. */
export async function readVaultLayoutFor(vaultPath: string): Promise<VaultLayout | null> {
  const stored = await readStoredVaultMap(vaultPath)
  if (!stored) return null
  const layout = await readVaultLayout()
  return layout && layout.builtAt !== '' && layout.builtAt === stored.builtAt ? layout : null
}

/** Store a map, and write its folder roles to the lore folder's layout file.
 *  `scannedFolders` are the folder paths of the structure the map was written
 *  for; only those can become layout keys. */
export async function writeStoredVaultMap(
  vaultPath: string,
  fingerprint: string,
  map: VaultMap,
  scannedFolders: readonly string[],
): Promise<StoredVaultMap> {
  const stored: StoredVaultMap = { fingerprint, builtAt: new Date().toISOString(), map }
  await writeJson(vaultMapPath(vaultPath), stored)
  await writeLayoutFromMap(vaultPath, stored, scannedFolders)
  return stored
}

/** Write the layout a stored map implies. A map with no roles (the model gave
 *  none) writes nothing; the file left on disk no longer matches its builtAt,
 *  so readVaultLayoutFor ignores it. A layout that can't be written does not
 *  undo the map: the map still helps the phases. */
async function writeLayoutFromMap(
  vaultPath: string,
  stored: StoredVaultMap,
  scannedFolders: readonly string[],
): Promise<void> {
  const layout = layoutFromMap(stored.map, stored.builtAt, scannedFolders, VAULT_EXCLUDE_DIRS)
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
  scannedFolders: readonly string[],
): Promise<void> {
  if (await readVaultLayoutFor(vaultPath)) return
  await writeLayoutFromMap(vaultPath, stored, scannedFolders)
}
