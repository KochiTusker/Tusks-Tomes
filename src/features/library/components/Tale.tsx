// A session's writing in its parts, one shown at a time: the chronicle, its
// short version, the quotes and the transcript. The Library's page for a saved
// session and the page of one just finished both read through this.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { withoutTags } from '@shared/engine/pipeline/wholeAnswer'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { entryToPlainText, hasCondensedVersion, quoteToPlainText, type CondenseOutput, type ExtrasOutput } from '@/features/pipeline'
import { Choice, Tabs } from '@/platform/desk'
import { transcriptToRead } from '@shared/contracts/transcriptMarkers'
import { splitTitle } from '@shared/lib/chronicleTitle'
import { copyText } from '../lib/saveAs'
import type { ExtrasCategory } from '@shared/engine/pipeline/types'
import { shownFirst } from '@shared/engine/pipeline/mainQuotes'
import { readable } from '@shared/engine/pipeline/readyToShare'
import { removedFrom } from '@shared/engine/pipeline/removedEntries'
import { removing, type OwnExtras } from '../lib/removing'
import { useSaveLater, type SavingLater } from '../hooks/useSaveLater'
import { Choosing } from './Choosing'
import { ExtrasList, QuotesView, RemovedList } from './ExtrasViews'

/** A tab another feature adds after these. */
export interface ExtraTab {
  value: string
  label: string
  content: ReactNode
}

interface Written {
  chronicle: string
  extras?: ExtrasOutput | null
  condensed?: CondenseOutput | null
  groundedTranscript?: string
}

/** What there is of a session, and which part is shown. */
export function useTale({ chronicle, extras: kept, condensed: keptShort, groundedTranscript }: Written, tab: string, extraTab?: ExtraTab | null) {
  const [quick, setQuick] = useState(false)
  /** The quotes are gone through one by one, or one of them is decided again. */
  const [choosing, setChoosing] = useState<'all' | { id: string } | null>(null)
  const { extras, condensed } = useMemo(() => readable({ extras: kept ?? undefined, condensed: keptShort ?? undefined }), [kept, keptShort])
  const { title, body } = splitTitle(chronicle ?? '')
  const transcript = groundedTranscript?.trim() ? transcriptToRead(groundedTranscript) : null
  const page = condensed && hasCondensedVersion(condensed) ? condensed : null
  const recap = condensed?.quickRecap ?? null
  const short = recap && (quick || !page) ? recap : page

  const tabs = [
    ['chronicle', 'Chronicle'] as const,
    ...(short ? [['short', 'Short version'] as const] : []),
    ...(extras ? [['quotes', 'Quotes'] as const] : []),
    ...(transcript ? [['transcript', 'Transcript'] as const] : []),
    ...(extraTab ? [[extraTab.value, extraTab.label] as const] : []),
  ]
  // The tab asked for, unless this session has none such (any more).
  const shown = tabs.some(([id]) => id === tab) ? tab : 'chronicle'
  const texts: Record<string, string | null | undefined> = {
    chronicle: chronicle && withoutTags(chronicle),
    short: short && storyText(short),
    quotes: extras && [...shownFirst(extras).map(quoteToPlainText), ...[...extras.jests, ...extras.gore].map((entry) => entryToPlainText(extras, entry))].join('\n'),
    transcript,
  }
  return {
    title,
    body,
    hasChronicle: !!chronicle?.trim(),
    extras,
    condensed,
    transcript,
    /** With every name as it was tagged, which the lines of a quote have too. */
    source: groundedTranscript,
    choosing,
    setChoosing,
    page,
    recap,
    short,
    quick,
    setQuick,
    tabs,
    shown,
    /** The shown part as text to copy. */
    text: texts[shown] ?? '',
  }
}

export function TaleTabs({
  tale,
  onTab,
  extraTab,
  own,
  editor,
  empty,
  recapNote,
}: {
  tale: ReturnType<typeof useTale>
  onTab: (tab: string) => void
  extraTab?: ExtraTab | null
  /** Lets the user take entries out, and go through the quotes. */
  own?: OwnExtras
  /** Takes the chronicle's place while it is edited. */
  editor?: ReactNode
  /** Said where there is no chronicle. */
  empty: string
  /** Something to check in the quick recap. */
  recapNote?: ReactNode
}) {
  const { extras, page, recap, short, shown } = tale
  const saving = useSaveLater(own)
  const panels: Record<string, () => ReactNode> = {
    chronicle: () =>
      editor ? <div className="tale-aside">{editor}</div> : tale.hasChronicle ? <Prose>{tale.body}</Prose> : <p>{empty}</p>,
    short: () => (
      <>
        {page && recap && (
          <Choice
            label="Which short version"
            options={[
              ['page', 'One page'],
              ['quick', 'Quick recap'],
            ]}
            value={tale.quick ? 'quick' : 'page'}
            onChoose={(which) => tale.setQuick(which === 'quick')}
          />
        )}
        {short === recap && recapNote}
        {short && <Story {...short} />}
      </>
    ),
    quotes: () => extras && <Moments tale={tale} extras={extras} own={own} saving={saving} />,
    transcript: () => <div className="tale-aside whitespace-pre-wrap">{tale.transcript}</div>,
  }
  return (
    <Tabs label="Parts of this session" tabs={tale.tabs} current={shown} onGo={onTab}>
      {saving?.isFailed && (
        <p role="alert" className="desk-notice mb-4">
          Your last choices aren&apos;t saved yet.{' '}
          <button type="button" className="min-h-11 text-primary underline underline-offset-4" onClick={saving.retry}>
            Try again
          </button>
        </p>
      )}
      {extraTab && shown === extraTab.value ? <div className="tale-aside">{extraTab.content}</div> : panels[shown]?.()}
    </Tabs>
  )
}

function Moments({ tale, extras, own, saving }: { tale: ReturnType<typeof useTale>; extras: ExtrasOutput; own?: OwnExtras; saving?: SavingLater }) {
  const change = own && removing(own.kept, own.save)
  const root = useRef<HTMLDivElement>(null)
  /** Which Remove button was pressed: it goes with its entry, so the keyboard
   *  goes on from the one that takes its place. -1 for Bring back. */
  const pressed = useRef<number | null>(null)
  const buttons = () => [...(root.current?.querySelectorAll<HTMLElement>('[data-remove-entry]') ?? [])]
  useEffect(() => {
    if (pressed.current === null) return
    const left = buttons()
    const next = pressed.current < 0 ? undefined : left[Math.min(pressed.current, left.length - 1)]
    if (document.activeElement === document.body) (next ?? root.current?.querySelector<HTMLElement>('[data-removed-list] > summary') ?? left[0])?.focus({ preventScroll: true })
    pressed.current = null
  }, [extras])
  const removes = change && ((list: ExtrasCategory, index: number) => {
    pressed.current = buttons().indexOf(document.activeElement as HTMLElement)
    change.remove(list, index)
  })
  const removed = removedFrom(extras)
  return (
    <div ref={root} className="tale-aside space-y-6">
      {saving && extras.quotes.length > 0 && (
        <Choosing extras={extras} saving={saving} source={tale.source} now={tale.choosing} onNow={tale.setChoosing} />
      )}
      {tale.choosing || (own && extras.chosen && extras.quotes.length) ? null : !extras.quotes.length && removed.some((r) => r.list === 'quotes') ? (
        <p className="text-sm text-muted-foreground">You removed every quote.</p>
      ) : (
        <QuotesView extras={extras} onCopy={copyText} onRemove={removes && ((quote) => removes('quotes', extras.quotes.indexOf(quote)))} />
      )}
      {!tale.choosing && (
        [
          ['Jests', 'jests'],
          ['Gore', 'gore'],
        ] as const
      ).map(
        ([name, list]) =>
          extras[list].length > 0 && (
            <section key={list}>
              <h2>{name}</h2>
              <ExtrasList items={extras[list]} extras={extras} emptyLabel="" onCopy={copyText} onRemove={removes && ((index) => removes(list, index))} />
            </section>
          ),
      )}
      {change && !tale.choosing && <RemovedList entries={removed} onBack={(index) => { pressed.current = -1; change.back(index) }} />}
    </div>
  )
}

/** Prose as it was written: headings, lists and every line break of it. */
const Prose = ({ children }: { children: string }) => (
  <div className="tale-prose">
    {/* A picture named in the text would be fetched from the internet. */}
    <Markdown remarkPlugins={[remarkGfm]} disallowedElements={['img']}>
      {withoutTags(children)}
    </Markdown>
  </div>
)

const Story = ({ narrative, bulletPoints }: { narrative: string; bulletPoints: readonly string[] }) => (
  <>
    <Prose>{narrative}</Prose>
    {bulletPoints.length > 0 && (
      <ul>
        {bulletPoints.map((point, i) => (
          <li key={i}>{point}</li>
        ))}
      </ul>
    )}
  </>
)

const storyText = (s: { narrative: string; bulletPoints: readonly string[] }) =>
  [s.narrative, ...s.bulletPoints.map((point) => `- ${point}`)].filter(Boolean).join('\n')

