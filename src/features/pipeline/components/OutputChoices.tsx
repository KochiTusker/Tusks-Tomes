import { BookOpen, FileText, ListChecks, Sparkles } from 'lucide-react'
import type { OutputSelection } from '@shared/engine/pipeline/types'
import type { ReadingPrice } from '@shared/wrapped/readingYes'
import { CondenseSlider } from './CondenseSlider'
import { FunnyMomentsField } from './FunnyMomentsField'
import { HumourTasteLine } from './HumourTaste'
import { WrappedChoice } from './WrappedChoice'

/** What a run is to write. The condensed version and the quick recap are made
 *  from the chronicle, so ticking either ticks the chronicle, and unticking
 *  the chronicle unticks both. */
export function OutputChoices({
  value,
  onChange,
  funnyMoments,
  onFunnyMoments,
  chronicleWords,
  wrapped,
}: {
  value: OutputSelection
  onChange: (value: OutputSelection) => void
  funnyMoments: string
  onFunnyMoments: (value: string) => void
  /** A guess at the chronicle's length, for the slider's preview. */
  chronicleWords: number
  /** The session is written on the server, so Campaign Wrapped can read it after. */
  wrapped?: { usd?: number; price?: ReadingPrice }
}) {
  const quickRecap = value.quickRecap ?? false
  return (
    <>
      <label className="flex cursor-pointer items-start gap-3 rounded border p-3 hover:bg-muted/40">
        <input
          type="checkbox"
          checked={value.chronicle}
          onChange={(e) =>
            onChange({
              ...value,
              chronicle: e.target.checked,
              condensed: value.condensed && e.target.checked,
              quickRecap: quickRecap && e.target.checked,
            })
          }
          className="mt-1 h-4 w-4"
          aria-label="Generate chronicle"
        />
        <span className="flex flex-1 flex-col">
          <span className="flex items-center gap-2 font-medium">
            <BookOpen className="h-4 w-4" /> Chronicle
          </span>
          <span className="text-xs text-muted-foreground">
            The session written up as a story. It takes the most work, so leave it out if you only want
            the quotes, jests and gore.
          </span>
        </span>
      </label>

      <label className="flex cursor-pointer items-start gap-3 rounded border p-3 hover:bg-muted/40">
        <input
          type="checkbox"
          checked={value.extras}
          onChange={(e) => onChange({ ...value, extras: e.target.checked })}
          className="mt-1 h-4 w-4"
          aria-label="Generate extras"
        />
        <span className="flex flex-1 flex-col">
          <span className="flex items-center gap-2 font-medium">
            <Sparkles className="h-4 w-4" /> Extras (quotes, jests, gore)
          </span>
          <span className="text-xs text-muted-foreground">
            Lists of the memorable lines, the funny moments and the bloody ones. They come from the
            transcript, so you can have them without a chronicle.
          </span>
        </span>
      </label>
      {value.extras && (
        <>
          <HumourTasteLine />
          <FunnyMomentsField value={funnyMoments} onChange={onFunnyMoments} />
        </>
      )}

      <label className="flex cursor-pointer items-start gap-3 rounded border p-3 hover:bg-muted/40">
        <input
          type="checkbox"
          checked={value.condensed}
          onChange={(e) => onChange({ ...value, condensed: e.target.checked, chronicle: value.chronicle || e.target.checked })}
          className="mt-1 h-4 w-4"
          aria-label="Generate condensed chronicle"
        />
        <span className="flex flex-1 flex-col">
          <span className="flex items-center gap-2 font-medium">
            <FileText className="h-4 w-4" /> Condensed chronicle
          </span>
          <span className="text-xs text-muted-foreground">
            The key parts of the story, retold to the length you pick. It is written from the
            chronicle, so ticking this ticks Chronicle too.
          </span>
          {value.condensed && (
            <CondenseSlider
              value={value.condensePercentage}
              onChange={(condensePercentage) => onChange({ ...value, condensePercentage })}
              estimatedChronicleWords={chronicleWords}
            />
          )}
        </span>
      </label>

      <label className="flex cursor-pointer items-start gap-3 rounded border p-3 hover:bg-muted/40">
        <input
          type="checkbox"
          checked={quickRecap}
          onChange={(e) => onChange({ ...value, quickRecap: e.target.checked, chronicle: value.chronicle || e.target.checked })}
          className="mt-1 h-4 w-4"
          aria-label="Generate quick recap"
        />
        <span className="flex flex-1 flex-col">
          <span className="flex items-center gap-2 font-medium">
            <ListChecks className="h-4 w-4" /> Quick recap
          </span>
          <span className="text-xs text-muted-foreground">
            One short paragraph and about five bullets, for keeping track from session to session.
            Always about the same length. Written from the finished chronicle without sending your
            lore, so it costs little. Ticking this ticks Chronicle too.
          </span>
        </span>
      </label>

      {wrapped && value.chronicle && <WrappedChoice value={value} onChange={onChange} {...wrapped} />}
    </>
  )
}
