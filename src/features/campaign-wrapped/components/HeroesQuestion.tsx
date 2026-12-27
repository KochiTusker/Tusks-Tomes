// "Are these your heroes?": without a hero no crime can be found, and Tomes
// has heard the names already.

import { useId, useState } from 'react'
import { plainName, speakersAtTable } from '@shared/rolls/names'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'
import { inWords } from '../lib/words'

/** What a recording calls a voice nobody has named. */
const NO_NAME = /^(speaker|voice|guest|player|unknown( speaker)?|unlisted speaker|user)?[\s_-]*\d*$/i

/** How a label says that this is the one who runs the game: "DM Zuri". */
const RUNS_IT = /(?<![\p{L}\p{N}])(dm|gm|dungeon[\s_-]*master|game[\s_-]*master|narrator|storyteller)(?![\p{L}\p{N}])/iu

type Heard = { voice: string; hero: string; ticked: boolean }
/** The character's name, where the label has the player's too. */
const asHero = (voice: string): Heard => {
  const { character } = speakersAtTable([{ speaker: voice }], [])[0]
  const named = !NO_NAME.test(character)
  return { voice, hero: named ? character : '', ticked: named && !RUNS_IT.test(voice) }
}
/** One row for "Kessa" and "kessa": which voices each row stands for. */
function rowsOf(heard: readonly string[]): Map<string, string[]> {
  const rows = new Map<string, string[]>()
  for (const voice of heard) {
    const same = [...rows.keys()].find((v) => asHero(v).hero && plainName(asHero(v).hero) === plainName(asHero(voice).hero))
    if (same) rows.get(same)!.push(voice)
    else rows.set(voice, [voice])
  }
  return rows
}

/** `heard`: the voices no hero is known for, the DM's own left out. `onSave`:
 *  each voice with its hero. */
export function HeroesQuestion({ heard, onSave }: { heard: readonly string[]; onSave: (heroes: Record<string, string>) => Promise<unknown> }) {
  const [said, setSaid] = useState<Record<string, Heard>>({})
  const [busy, setBusy] = useState(false)
  const id = useId()
  const rows = rowsOf(heard)
  const all = [...rows.keys()].map((voice) => (Object.hasOwn(said, voice) ? said[voice] : asHero(voice)))
  const [naming, setNaming] = useState(() => all.some((h) => !h.hero))
  if (!all.length) {
    return (
      <p className="text-sm">
        No session is read until Tomes knows a hero, and your transcripts don&apos;t say who is speaking. A transcript with a name before each line, like
        &ldquo;[Mira] I open the door&rdquo;, is enough.
      </p>
    )
  }
  const change = (h: Heard, to: Partial<Heard>) => setSaid({ ...said, [h.voice]: { ...h, ...to } })
  const heroes = all.filter((h) => h.ticked && h.hero.trim())
  const names = all.filter((h) => h.hero && !Object.hasOwn(said, h.voice)).map((h) => h.hero)
  const save = async () => {
    setBusy(true)
    await onSave(Object.fromEntries(heroes.flatMap((h) => rows.get(h.voice)!.map((voice) => [voice, h.hero.trim()]))))
    setBusy(false)
  }
  return (
    <div className="space-y-3 rounded-lg border border-border p-3 text-sm" role="group" aria-labelledby={`${id}q`} data-wrapped-heroes>
      <p id={`${id}q`} className="font-medium">
        {names.length === all.length ? `Tomes heard ${inWords(names)}. ` : ''}
        {all.length === 1 ? 'Is this one of your heroes?' : 'Are these your heroes?'}
      </p>
      <p className="text-muted-foreground">Crimes, romances and promises are kept for each hero. Untick the DM, and anybody who isn&apos;t one.</p>
      <ul className="flex flex-wrap gap-x-5 gap-y-2">
        {all.map((h) => (
          <li key={h.voice} className="flex min-h-9 items-center gap-2">
            <label className="desk-check flex items-center gap-2">
              <input type="checkbox" checked={h.ticked} aria-label={h.hero || h.voice} onChange={(e) => change(h, { ticked: e.target.checked })} />
              {naming ? h.voice : h.hero}
            </label>
            {naming && (
              <Input
                aria-label={`The hero ${h.voice} plays`}
                placeholder="Hero's name"
                className="w-40"
                maxLength={200}
                value={h.hero}
                onChange={(e) => change(h, { hero: e.target.value, ticked: e.target.value.trim() !== '' })}
              />
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || !heroes.length} onClick={() => void save()}>
          {heroes.length === 1 ? 'Yes, this is a hero' : 'Yes, these are my heroes'}
        </Button>
        {!naming && (
          <Button size="sm" variant="outline" onClick={() => setNaming(true)}>
            Change a name
          </Button>
        )}
      </div>
    </div>
  )
}
