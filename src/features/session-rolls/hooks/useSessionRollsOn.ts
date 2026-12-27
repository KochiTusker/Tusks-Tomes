// Whether Dice from Foundry is switched on in Settings.

import { useSettingOn } from '@/platform/hooks/useSettingOn'

export const useSessionRollsOn = (): boolean => useSettingOn('sessionRolls')
