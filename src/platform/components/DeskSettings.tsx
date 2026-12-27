// Settings in the Desk look: seven groups, the same seven as Tusk's Vault,
// each showing how it is set and opening on a page of its own. App.tsx owns
// the cards and says which group holds which.
import { useEffect, useState, type ReactNode } from 'react'
import { apiJson } from '@shared/engine/platform/apiClient'
import { SETTINGS_CHANGED_EVENT } from '@/platform/lib/appEvents'
import { Groups, useBackgroundMotion, type Group } from '@/platform/desk'
import type { SettingsGroup } from '@/platform/lib/settingsGroups'
import { outputFolderLabel, usePairedVault } from '@/features/lore'
import { useSessionRollsOn } from '@/features/session-rolls'
import { useCampaignWrappedOn } from '@/features/campaign-wrapped'
import { useLaughterOn } from '@/features/transcription'
import { getPersonas } from '@/features/personas'

const GROUPS: ReadonlyArray<Omit<Group, 'page' | 'now'> & { id: SettingsGroup }> = [
  {
    id: 'ai',
    title: 'AI and models',
    about: 'Keys, subscriptions, and which model writes each step.',
    find:
      'api key gemini openrouter claude code codex provider model plan preset routing phase ' +
      'local ollama lm studio unsloth runner probe catalogue browse free paid tier',
  },
  {
    id: 'style',
    title: 'Style and content',
    about: 'The voice your chronicle is written in, what may be filtered, and whether players are named.',
    find: 'players real names privacy share persona narrator bard guardrails content mature safety harassment explicit',
  },
  { id: 'spending', title: 'Spending', about: 'The most one run may cost.', find: 'limit cap money dollars budget cost' },
  {
    id: 'storage',
    title: 'Storage and backup',
    about: 'Where your chronicles are saved, and a copy of everything.',
    find: 'output folder location word documents google drive synced sessions transcripts restore bring back recordings',
  },
  {
    id: 'addons',
    title: 'Add-ons',
    about: 'Extras you can switch on: recordings into text, listening for laughter, dice from Foundry, Campaign Wrapped, and the link with Tusk\'s Vault.',
    find: 'whisper install python gpu nvidia cpp bridge upload craig recording audio transcription laughter laugh funny dice damage rolls campaign wrapped metrics stats attendance pair paired discord',
  },
  {
    id: 'look',
    title: 'Look',
    about: 'Light or dark for long pages, and the moving background.',
    find: 'desk theme appearance colour color reading animation motion menu',
  },
  {
    id: 'advanced',
    title: 'Updates and advanced',
    about: 'New versions, quality switches, and what to send when something breaks.',
    find:
      'updater version restart diagnostics logs developer pipeline tuning quality cheaper lore condense quotes ' +
      'alias hints retrieval ledger saved answers',
  },
]

/** How the groups whose settings live on the server are set. Left out where
 *  the answer didn't come: opening the group shows why. */
function useStanding(reread: unknown): Partial<Record<SettingsGroup, string>> {
  const [now, setNow] = useState<Partial<Record<SettingsGroup, string>>>({})
  useEffect(() => {
    let gone = false
    const readSpending = () =>
      show(
        'spending',
        apiJson<{ runSpendCapUsd?: number }>('/api/settings', { errorMode: 'json' }).then(({ runSpendCapUsd: cap }) =>
          cap ? `$${cap} a run` : 'No limit',
        ),
      )
    const show = (group: SettingsGroup, read: Promise<string>) =>
      read.then((text) => !gone && setNow((n) => ({ ...n, [group]: text }))).catch(() => {})
    void readSpending()
    // A limit is saved as its box is left, which may be on the way back here.
    window.addEventListener(SETTINGS_CHANGED_EVENT, readSpending)
    void show(
      'storage',
      outputFolderLabel().then((folder) => folder ?? 'No folder chosen'),
    )
    void show(
      'style',
      getPersonas().then((doc) => doc.personas.find((p) => p.id === doc.selectedId)?.name ?? 'The Bard'),
    )
    return () => {
      gone = true
      window.removeEventListener(SETTINGS_CHANGED_EVENT, readSpending)
    }
  }, [reread])
  return now
}

interface Props {
  open: SettingsGroup | null
  onOpen: (group: SettingsGroup | null) => void
  /** The connection that runs, once known. */
  connection: string | null
  transcribes: boolean
  cards: Record<SettingsGroup, ReactNode>
  guidedSetup: ReactNode
}

export function DeskSettings({ open, onOpen, connection, transcribes, cards, guidedSetup }: Props) {
  const [motion] = useBackgroundMotion()
  const addons = [transcribes, useLaughterOn(transcribes), useSessionRollsOn(), useCampaignWrappedOn(), usePairedVault().status?.link === 'on'].filter(Boolean).length
  const now: Partial<Record<SettingsGroup, string | null>> = {
    ...useStanding(open),
    ai: connection,
    addons: addons ? `${addons} on` : 'None on',
    look: motion === 'on' ? 'Background moves' : 'Background still',
  }
  return (
    <Groups
      noun="settings"
      open={open}
      onOpen={(id) => onOpen(id as SettingsGroup | null)}
      groups={GROUPS.map((group) => ({ ...group, now: now[group.id], page: <div className="space-y-5">{cards[group.id]}</div> }))}
    >
      {guidedSetup}
    </Groups>
  )
}
