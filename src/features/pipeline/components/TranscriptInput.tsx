import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Upload } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { Textarea } from '@/platform/ui/textarea'
import { Label } from '@/platform/ui/label'
import { isSbv, sbvToText } from '@/features/caption-repair'
import { minutesInCaptions } from '@shared/contracts/captions'
import { readPlayed, type Played } from '@shared/contracts/playedSession'
import { looksLikeText } from '@/features/pipeline/lib/textFile'

type Props = {
  value: string
  /** `played`: what a caption file says about the session. */
  onChange: (next: string, played?: Played) => void
  onRun: () => void
  disabled?: boolean
  /** The three-step Chronicle layout renders its own Run button in step 3,
   *  beside the rail and the estimate — hide the built-in one there. */
  hideRunButton?: boolean
  rows?: number
}

export function TranscriptInput({ value, onChange, onRun, disabled, hideRunButton, rows = 14 }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [loading, setLoading] = useState(false)

  const onFile = async (file: File) => {
    setLoading(true)
    try {
      const raw = await file.text()
      // Catch the wrong-file mistake here rather than three phases and
      // several dollars later. Refusing the load is not censoring a
      // choice — nobody means to chronicle a PDF.
      const verdict = looksLikeText(raw)
      if (!verdict.ok) {
        toast.error(`Couldn't read ${file.name} — ${verdict.reason}.`, {
          description: 'Pick a .txt or .sbv transcript, or paste the text in directly.',
          duration: 8000,
        })
        return
      }
      const cleaned = isSbv(raw) ? sbvToText(raw) : raw
      onChange(cleaned, isSbv(raw) ? readPlayed({ recordedMinutes: minutesInCaptions(raw) }) : undefined)
      toast.success(
        isSbv(raw)
          ? `Loaded SBV (${cleaned.length.toLocaleString()} chars after timestamp strip)`
          : `Loaded text (${cleaned.length.toLocaleString()} chars)`
      )
    } catch (err) {
      toast.error(`Failed to read file: ${(err as Error).message}`)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <Label htmlFor="transcript">Raw transcript</Label>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => inputRef.current?.click()}
            disabled={disabled || loading}
          >
            <Upload className="mr-2 h-4 w-4" />
            {loading ? 'Loading…' : 'Load .txt / .sbv'}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept=".txt,.sbv,.md"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) onFile(f)
              e.target.value = ''
            }}
          />
        </div>
      </div>
      <Textarea
        id="transcript"
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Paste your raw transcript here, or load a .sbv / .txt file…"
        disabled={disabled}
        className="font-mono text-xs"
      />
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          {value.length.toLocaleString()} characters
        </p>
        {!hideRunButton && (
          <Button
            data-slot="primary-cta"
            onClick={onRun}
            disabled={disabled || !value.trim()}
            size="lg"
            className="font-display tracking-wider uppercase"
          >
            Begin the Chronicle
          </Button>
        )}
      </div>
    </div>
  )
}
