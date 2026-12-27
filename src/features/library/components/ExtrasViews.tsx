// The quotes, jests and gore of a chronicle, as the result view and a saved
// chronicle both show them.

import { useState } from 'react'
import { Copy, SquarePen, Trash2 } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { momentMarkdown, quoteMarkdown } from '@shared/engine/pipeline/chronicleMarkdown'
import { quoteSetsWhole, shortForm, type RunningJoke } from '@shared/engine/pipeline/mainQuotes'
import { LEFT_OUT, entryToPlainText, linesBehind, quoteToPlainText, shownQuote, shownTurns, withGaps, type ExtrasOutput, type Quote, type ShownLine } from '@/features/pipeline'
import type { RemovedEntry } from '@shared/engine/pipeline/types'
import { chatMoment, chatQuote } from '../lib/chatText'
import { CopyMenu } from './MoreMenu'

export const KINDS = { funny: 'Funny', stupid: 'Stupid', dark: 'Dark' } as const

/** What can be done with an entry. Without the others it can only be copied. */
interface OnQuote {
  onCopy: (text: string) => void
  onRemove?: (quote: Quote) => void
  /** Decide on it again: for quotes the user has gone through. */
  onChange?: (quote: Quote) => void
}

/** The main set, with whatever it leaves out folded under it. */
export function QuotesView({ extras, ...on }: { extras: Pick<ExtrasOutput, 'quotes' | 'chosen'> } & OnQuote) {
  if (!extras.quotes.length) {
    return <p className="text-sm text-muted-foreground">No quotes captured.</p>
  }
  const { parts, jokes, more } = quoteSetsWhole(extras)
  return (
    <div className="space-y-4">
      {parts.map(({ name, quotes }) => (
        <section key={name ?? ''}>
          {name && <h2>{name} ({quotes.length})</h2>}
          <QuoteList quotes={quotes} jokes={jokes} part={more.length > 0 || parts.length > 1} {...on} />
        </section>
      ))}
      {more.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">
            More from this session ({more.length})
          </summary>
          <QuoteList quotes={more} part {...on} />
        </details>
      )}
    </div>
  )
}

/** `part`: other quotes of the session are listed elsewhere, so its button copies these alone. */
export function QuoteList({ quotes, jokes = [], part = false, ...on }: { quotes: Quote[]; jokes?: RunningJoke[]; part?: boolean } & OnQuote) {
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => on.onCopy([...quotes, ...jokes.flatMap((j) => j.quotes)].map((q) => `[${q.kind ?? 'funny'}] ${quoteToPlainText(shortForm(q))}`).join('\n'))}
        >
          <Copy className="mr-1 h-4 w-4" />
          {part ? 'Copy these' : 'Copy all'}
        </Button>
      </div>
      {quotes.length > 0 && <QuoteItems quotes={quotes} {...on} />}
      {jokes.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-display text-sm uppercase tracking-wider text-muted-foreground">Running jokes ({jokes.length})</h3>
          {jokes.map(({ name, quotes: best, others }) => (
            <section key={name}>
              <h4 className="mb-2 font-semibold">
                {name}
                {others > 0 && <span className="font-normal text-muted-foreground"> and {others} more below</span>}
              </h4>
              <QuoteItems quotes={best} {...on} />
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

const QuoteItems = ({ quotes, ...on }: { quotes: Quote[] } & OnQuote) => (
  <ul className="space-y-2 rounded-md border bg-card p-4">
    {quotes.map((q, i) => (
      <QuoteItem key={`${i} ${q.line}`} quote={q} {...on} />
    ))}
  </ul>
)

/** One quote, in its short form until the whole exchange is asked for. What is
 *  copied is what is on the page. */
function QuoteItem({ quote, onCopy, onRemove, onChange }: { quote: Quote } & OnQuote) {
  const [whole, setWhole] = useState(false)
  const short = shortForm(quote)
  const q = whole ? quote : short
  const lines = shownQuote(q)
  const hidden = shownQuote(quote).length - shownQuote(short).length
  return (
    <li className="flow-root text-sm">
      <EntryButtons
        of={q.context || `${lines[0].who}: ${lines[0].words}`}
        onCopy={onCopy}
        onRemove={onRemove && (() => onRemove(quote))}
        onChange={onChange && (() => onChange(quote))}
        texts={{
          whatsapp: () => chatQuote(q, 'whatsapp'),
          discord: () => chatQuote(q, 'discord'),
          obsidian: () => quoteMarkdown(q).join('\n'),
          plain: () => plainText(q.context, lines),
        }}
      />
      <span className="mr-2 font-display text-xs uppercase tracking-wider text-muted-foreground">{KINDS[q.kind ?? 'funny']}</span>
      {lines.length > 1 ? (
        <>
          <span className="font-semibold">{q.speaker}</span>
          {q.context ? <span className="italic text-muted-foreground"> — {q.context}</span> : null}
          <ExchangeLines lines={lines} />
        </>
      ) : (
        <>
          <SaidLine line={lines[0]} />
          {q.context ? <span className="italic text-muted-foreground"> — {q.context}</span> : null}
        </>
      )}
      {short !== quote && (
        <button type="button" className="block min-h-11 text-primary underline underline-offset-4" aria-expanded={whole} onClick={() => setWhole(!whole)}>
          {whole ? 'Show the short form' : `Show the whole exchange${hidden > 0 ? ` (${hidden} more ${hidden === 1 ? 'line' : 'lines'})` : ''}`}
        </button>
      )}
    </li>
  )
}

const PLACES = [
  ['whatsapp', 'WhatsApp'],
  ['discord', 'Discord'],
  ['obsidian', 'Obsidian'],
  ['plain', 'Plain text'],
] as const

/** Copies one entry, written for the place it is going, takes it out, or has
 *  the user decide on it again. */
function EntryButtons({ of, texts, onCopy, onRemove, onChange }: { of: string; texts: Record<(typeof PLACES)[number][0], () => string>; onCopy: (text: string) => void; onRemove?: () => void; onChange?: () => void }) {
  return (
    <div className="float-right ml-2 flex">
      <CopyMenu of={of} actions={PLACES.map(([place, label]) => ({ label, onPress: () => onCopy(texts[place]()) }))} />
      {onRemove && (
        <Button variant="ghost" size="sm" className="min-h-11" data-remove-entry="" aria-label={`Remove: ${of}`} onClick={onRemove}>
          <Trash2 className="mr-1 h-4 w-4" />
          Remove
        </Button>
      )}
      {onChange && (
        <Button variant="ghost" size="sm" className="min-h-11" aria-label={`Change: ${of}`} onClick={onChange}>
          <SquarePen className="mr-1 h-4 w-4" />
          Change
        </Button>
      )}
    </div>
  )
}

/** An entry without any marks, a line for each person. */
const plainText = (opening: string | undefined, lines: ShownLine[]): string =>
  [opening, ...withGaps(lines, ({ who, words }) => `${who}: ${words}`, LEFT_OUT)].filter(Boolean).join('\n')

export function SaidLine({ line: { who, words } }: { line: ShownLine }) {
  return (
    <>
      <span className="font-semibold">{who}:</span> <span className="italic">{words}</span>
    </>
  )
}

function ExchangeLines({ lines }: { lines: ShownLine[] }) {
  return (
    <ul className="mt-1 list-none space-y-1 border-l pl-3">
      {lines.map((line, i) => (
        <li key={i}>
          {line.gap && <div className="text-muted-foreground" aria-label="Some lines left out">{LEFT_OUT}</div>}
          <SaidLine line={line} />
        </li>
      ))}
    </ul>
  )
}

export function ExtrasList({
  items,
  extras,
  emptyLabel,
  onCopy,
  onRemove,
}: {
  items: string[] | undefined
  /** Where the lines behind each entry are kept. */
  extras: ExtrasOutput | null
  emptyLabel: string
  onCopy: (text: string) => void
  onRemove?: (index: number) => void
}) {
  if (!items?.length) {
    return <p className="text-sm text-muted-foreground">{emptyLabel}</p>
  }
  return (
    <>
      <div className="flex justify-end pb-2">
        <Button variant="ghost" size="sm" onClick={() => onCopy(items.map((item) => entryToPlainText(extras, item)).join('\n'))}>
          <Copy className="mr-1 h-4 w-4" />
          Copy all
        </Button>
      </div>
      <ul className="list-disc space-y-2 rounded-md border bg-card p-4 pl-8 text-sm">
        {items.map((item, i) => {
          const lines = shownTurns(linesBehind(extras, item))
          return (
            <li key={i}>
              <div className="flow-root">
                <EntryButtons
                  of={item}
                  onCopy={onCopy}
                  onRemove={onRemove && (() => onRemove(i))}
                  texts={{
                    whatsapp: () => chatMoment(extras, item, 'whatsapp'),
                    discord: () => chatMoment(extras, item, 'discord'),
                    obsidian: () => momentMarkdown(extras, item).join('\n'),
                    plain: () => plainText(item, lines),
                  }}
                />
                {item}
                {lines.length > 0 && <ExchangeLines lines={lines} />}
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}

/** What was taken out, folded away, to be put back. */
export function RemovedList({ entries, onBack }: { entries: RemovedEntry[]; onBack: (index: number) => void }) {
  if (!entries.length) return null
  return (
    <details data-removed-list>
      <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">Removed ({entries.length})</summary>
      <p className="pb-2 text-sm text-muted-foreground">
        These are left out of every copy and file you make from here, and of Campaign Wrapped. The transcript keeps every word. Having the quotes written again can bring one back, and empties this list.
      </p>
      <ul className="space-y-2 rounded-md border bg-card p-4">
        {entries.map((r, i) => {
          const lines = r.list === 'quotes' ? shownQuote(r.entry) : shownTurns(r.lines ?? [])
          const opening = r.list === 'quotes' ? r.entry.context : r.entry
          return (
            <li key={`${r.list} ${r.at} ${r.when}`} className="flow-root text-sm">
              <Button variant="outline" size="sm" className="float-right ml-2 min-h-11" aria-label={`Bring back: ${opening || lines[0]?.words}`} onClick={() => onBack(i)}>
                Bring back
              </Button>
              {opening}
              <ExchangeLines lines={lines} />
            </li>
          )
        })}
      </ul>
    </details>
  )
}
