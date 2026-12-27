// The one way a Settings card saves to settings.json: a refusal carries the
// server's own words, and the settings-file notice hears that a save landed.

import { apiJson } from '@shared/engine/platform/apiClient'
import { emitSettingsChanged, emitSettingsReplaced } from './appEvents'

export async function saveSettings<T>(patch: Record<string, unknown>): Promise<T> {
  const saved = await apiJson<T & { replacedDamagedFile?: boolean }>('/api/settings', { method: 'POST', body: patch, errorMode: 'json' })
  if (saved.replacedDamagedFile) emitSettingsReplaced()
  emitSettingsChanged()
  return saved
}
