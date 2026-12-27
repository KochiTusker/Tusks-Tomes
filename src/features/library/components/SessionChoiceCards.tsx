import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { NotebookText, Users, type LucideIcon } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { saveSettings } from '@/platform/lib/saveSettings'
import { useOutputFolder } from '../hooks/useOutputFolder'
import { useSessionChoice } from '../hooks/useReadyToShare'

/** One tick box about every finished session, on a card of its own. */
function ChoiceCard({ name, icon: Icon, title, label, children }: {
  name: Parameters<typeof useSessionChoice>[0]
  icon: LucideIcon
  title: string
  label: string
  children: ReactNode
}) {
  const saved = useSessionChoice(name)
  // The tick shows at once, and goes back if it could not be saved.
  const [chosen, setChosen] = useState<boolean | null>(null)
  const choose = (on: boolean) => {
    setChosen(on)
    saveSettings({ [name]: on }).catch((err: Error) => {
      setChosen(null)
      toast.error(err.message)
    })
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className="h-5 w-5" /> {title}
        </CardTitle>
        <CardDescription>{children}</CardDescription>
      </CardHeader>
      <CardContent>
        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0"
            checked={chosen ?? saved === true}
            disabled={saved === null}
            onChange={(e) => choose(e.target.checked)}
          />
          {label}
        </label>
      </CardContent>
    </Card>
  )
}

/** Whether a finished session names the people as well as the characters. */
export const PlayerNamesCard = () => (
  <ChoiceCard name="sharePlayerNames" icon={Users} title="Players' real names" label="Keep players' real names in finished sessions">
    Your transcript names each speaker as Character (Player). The AI you choose is told only the character, or a number
    for a voice you haven't named. In a finished session, and in every file or copy made from it, Tomes takes the
    player out of the speakers' names. A first name said out loud can still appear, in a quote or in the story, so check
    before you share. The transcript keeps both.
  </ChoiceCard>
)

/** Whether each finished session is also kept as a note. */
export const ObsidianNotesCard = () => {
  const output = useOutputFolder()
  return (
    <ChoiceCard name="sessionNotes" icon={NotebookText} title="Obsidian notes" label="Save every finished session as an Obsidian note">
      When a chronicle is finished, Tomes makes a note of it, ready for your vault: the short version if you had one
      written, key events, jests, gore and quotes, with links to the people and places you have notes for.{' '}
      {output === 'folder'
        ? 'It goes in your Output folder, under Obsidian notes, and one you have edited is never written over.'
        : 'Save it from the session: More, then Save as an Obsidian note.'}{' '}
      Tomes never writes in your vault.
    </ChoiceCard>
  )
}
