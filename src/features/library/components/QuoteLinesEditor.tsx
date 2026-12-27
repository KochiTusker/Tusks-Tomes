// One quote among the lines of its transcript, to take lines in or out and to
// put right what was misheard.

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/platform/desk'
import { shownTurns } from '@/features/pipeline'
import { reworded, turnsIn, type LineRow, type QuoteRows } from '@shared/engine/pipeline/quoteLines'
import type { QuoteTurn } from '@shared/engine/pipeline/types'
import { SaidLine } from './ExtrasViews'

/** How many lines are shown on either side, and how many more each time. */
const AROUND = 4
const MORE = 5

interface Props {
  found: QuoteRows
  hasTranscript: boolean
  /** The user has changed this quote before. */
  isChanged: boolean
  nameless: (turns: QuoteTurn[]) => QuoteTurn[]
  /** Null puts the quote back as it was found. */
  onSave: (turns: QuoteTurn[] | null) => Promise<void>
  onCancel: () => void
}

export function QuoteLinesEditor({ found, hasTranscript, isChanged, nameless, onSave, onCancel }: Props) {
  const [start] = useState(found)
  const [rows, setRows] = useState(start.rows)
  const [from, setFrom] = useState(Math.max(0, start.first - AROUND))
  const [to, setTo] = useState(Math.min(start.rows.length, start.last + AROUND + 1))
  const [typing, setTyping] = useState<number | null>(null)
  const [isBusy, setBusy] = useState(false)
  const root = useRef<HTMLFormElement>(null)
  useEffect(() => {
    root.current?.scrollIntoView?.({ block: 'start' })
    root.current?.querySelector<HTMLElement>('input:checked')?.focus({ preventScroll: true })
  }, [])

  const turns = turnsIn({ ...start, rows })
  const put = (at: number, change: Partial<LineRow>) => setRows(rows.map((row, i) => (i === at ? { ...row, ...change } : row)))
  const save = async (lines: QuoteTurn[] | null) => {
    if (lines && JSON.stringify(lines) === JSON.stringify(turnsIn(start))) return onCancel()
    setBusy(true)
    await onSave(lines)
    setBusy(false)
  }

  return (
    <form
      ref={root}
      className="choose-lines"
      aria-label="Change the lines"
      onSubmit={(e) => {
        e.preventDefault()
        if (typing !== null) setTyping(null)
        else if (turns.length && !isBusy) void save(turns)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        if (typing !== null) setTyping(null)
        else onCancel()
      }}
    >
      <h2>Change the lines</h2>
      <p className="text-muted-foreground">
        {start.isPlaced
          ? 'This is the transcript around it. Tick what belongs in the quote. Where you skip a line, the quote shows “…”.'
          : hasTranscript
            ? 'These words come up more than once in the transcript, or not quite like this, so Tomes can’t show what was said around them. You can still take lines out and fix the words.'
            : 'No transcript was saved with this session, so there are no lines to add. You can still take lines out and fix the words.'}
      </p>
      {from > 0 && (
        <button type="button" className="choose-more" onClick={() => setFrom(Math.max(0, from - MORE))}>
          Show earlier lines
        </button>
      )}
      <div role="list" className="choose-rows">
        {rows.slice(from, to).map((row, i) => {
          const at = from + i
          return <Row key={at} row={row} nameless={nameless} isTyping={typing === at} onType={(on) => setTyping(on ? at : null)} onChange={(change) => put(at, change)} />
        })}
      </div>
      {to < rows.length && (
        <button type="button" className="choose-more" onClick={() => setTo(Math.min(rows.length, to + MORE))}>
          Show later lines
        </button>
      )}
      <div className="flex flex-wrap gap-3">
        <Button go disabled={!turns.length || isBusy} onClick={() => void save(turns)}>
          Save these lines
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
        {isChanged && (
          <Button disabled={isBusy} onClick={() => void save(null)}>
            Put it back as it was
          </Button>
        )}
      </div>
    </form>
  )
}

function Row({ row, nameless, isTyping, onType, onChange }: { row: LineRow; nameless: Props['nameless']; isTyping: boolean; onType: (on: boolean) => void; onChange: (change: Partial<LineRow>) => void }) {
  // What is typed is kept as typed until it is done: a space at the end is one
  // on the way to the next word.
  const [typed, setTyped] = useState<string[]>([])
  const fix = useRef<HTMLButtonElement>(null)
  const wasTyping = useRef(false)
  useEffect(() => {
    if (wasTyping.current && !isTyping && document.activeElement === document.body) fix.current?.focus()
    wasTyping.current = isTyping
  }, [isTyping])
  const [who] = nameless([{ speaker: row.speaker, line: '-' }])
  const words = row.turns.map((t) => t.line).join(' ')
  const heard = row.turns.some((t) => t.said) && row.turns.map((t) => t.said ?? t.line).join(' ')
  if (isTyping)
    return (
      <div role="listitem" className="choose-row" data-in="">
        <div className="choose-typing">
          {row.turns.map((turn, i) => (
            <textarea
              key={i}
              autoFocus={i === 0}
              rows={Math.min(8, Math.ceil(turn.line.length / 60) + 1)}
              aria-label={`Words of this line, said by ${who.speaker}`}
              value={typed[i] ?? turn.line}
              onChange={(e) => {
                const next = row.turns.map((t, j) => typed[j] ?? t.line)
                next[i] = e.target.value
                setTyped(next)
                onChange({ turns: row.turns.map((t, j) => (j === i ? reworded(t, e.target.value) : t)) })
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey) return
                e.preventDefault()
                setTyped([])
                onType(false)
              }}
            />
          ))}
          <Button
            onClick={() => {
              setTyped([])
              onType(false)
            }}
          >
            Done
          </Button>
        </div>
      </div>
    )
  return (
    <div role="listitem" className="choose-row" data-in={row.isIn ? '' : undefined}>
      <label>
        <input type="checkbox" checked={row.isIn} onChange={() => onChange({ isIn: !row.isIn })} />
        <span>
          {shownTurns(nameless(row.turns)).map((line, i) => (
            <span key={i} className="block">
              <SaidLine line={line} />
            </span>
          ))}
          {heard && <small>Transcript: {heard}</small>}
        </span>
      </label>
      {row.isIn && (
        <div className="choose-row-links">
          {row.whole && (
            <button type="button" aria-label={`Use the whole line: ${words}`} onClick={() => {
                // This button goes.
                fix.current?.focus()
                onChange({ turns: [{ speaker: row.speaker, line: row.whole! }], whole: undefined })
              }}>
              Use the whole line
            </button>
          )}
          <button ref={fix} type="button" aria-label={`Fix the words: ${words}`} onClick={() => onType(true)}>
            Fix the words
          </button>
        </div>
      )}
    </div>
  )
}
