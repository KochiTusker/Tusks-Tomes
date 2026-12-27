/** The Desk look's groups in Settings, the same in Tusk's Vault. */
export type SettingsGroup = 'ai' | 'style' | 'spending' | 'storage' | 'addons' | 'look' | 'advanced'

/** Where the parts of today's Settings are in Desk, for the buttons that open
 *  one by its section's name. */
const GROUP_OF: Record<string, SettingsGroup> = {
  providers: 'ai',
  tuning: 'advanced',
  narration: 'style',
  addons: 'addons',
  maintenance: 'advanced',
  look: 'look',
}

export const settingsGroup = (section: string): SettingsGroup | null => GROUP_OF[section] ?? null
