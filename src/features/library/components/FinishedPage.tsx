// A chronicle just finished, in the Desk look: that it is done and what to do
// with it, what could still be added, anything to check, and the writing
// itself as the Library shows it.
import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button, Card, ReadingColoursChoice, Status } from '@/platform/desk'
import { useReadingShade } from '@/platform/desk/prefs'
import { restoreBy } from '@/features/pipeline'
import type { RefusalRecord } from '@shared/engine/pipeline/refusalDetection'
import type { FinishedChronicle, FinishedChronicleProps } from '../hooks/useFinishedChronicle'
import { missingWords } from '../lib/missingWords'
import { playedWords } from '../lib/playedWords'
import { copyText, noteActions, saveData, saveMarkdown, saveWord } from '../lib/saveAs'
import { sessionName } from '../lib/summary'
import { ChatCopy } from './ChatCopy'
import { ChooseCard } from './ChooseCard'
import { ChronicleEditor } from './ChronicleEditor'
import { ExtrasNotices, extrasFellShort } from './DeclinedPartsNotice'
import { NameForm } from './NameForm'
import { More, type MoreAction } from './MoreMenu'
import { StartOver } from './StartOver'
import { TaleTabs, useTale } from './Tale'

const parts = (n: number) => (n === 1 ? '1 part' : `${n} parts`)

/** What an AI refused or cut short, as the reader knows it. */
const LACKS: Record<string, string> = {
  phase1_ground: 'the names in the transcript, left as they were',
  phase2_audit: 'questions for the DM',
  phase3_chronicle: 'the chronicle',
  phase4_extras: 'the quotes and moments',
  phase6_condense: 'the short version',
}
const lacks = (r: RefusalRecord) =>
  `${r.totalChunks > 1 ? `Part ${r.chunkIndex + 1} of ${r.totalChunks}` : 'Part'} of ${LACKS[r.phase] ?? 'this session'}`

export function FinishedPage({ work, ...p }: FinishedChronicleProps & { work: FinishedChronicle }) {
  const [tab, setTab] = useState(p.chronicle.trim() ? 'chronicle' : 'quotes')
  const [naming, setNaming] = useState(false)
  // The run's own text is what an edit starts from; all else here is `shared`.
  const { shared } = work
  const tale = useTale({ ...shared, groundedTranscript: p.groundedTranscript }, tab)
  const { hasChronicle, page, recap } = tale
  const own = p.onChangeExtras && { kept: p.extras, save: p.onChangeExtras }
  const record = { campaign: p.campaign, sessionNumber: p.sessionNumber, chronicle: shared.chronicle, extras: shared.extras ?? undefined, condensed: shared.condensed ?? undefined }
  const replaced = p.fallbacks?.length ?? 0
  const missing = p.onRepairRefusal ? work.unrepairedRefusals : []
  const refused = missing.length
  const gap = missing.some((r) => r.phase === 'phase3_chronicle')
  const missingNote = missingWords(p.missingLines)
  const restore = restoreBy()
  const played = p.played && playedWords(p.played)
  const name = sessionName(p)
  // Inside Docker there is no folder to open it from: Save as Word does that.
  const outputFolder = !!work.loreStatus?.found && !work.loreStatus.inside

  const more: (MoreAction | false | undefined)[] = [
    ...(p.savedId && hasChronicle ? noteActions(p.savedId, !!page) : []),
    { label: 'Save as Markdown', onPress: () => saveMarkdown(record) },
    ...(page
      ? [
          { label: 'Save the short version as Word', onPress: () => saveWord(record, 'condensed') },
          { label: 'Save the short version as data (.json)', onPress: () => saveData(record, 'condensed') },
        ]
      : []),
    !!p.extras && { label: 'Save the quotes as data (.json)', onPress: () => saveData(record, 'extras') },
    work.vaultStatus?.paired && {
      label: 'Send to Vault',
      note: work.vaultStatus.loreDirWritable === false ? "Tomes can't save to Vault's folder. Check that it is there and can be written to." : undefined,
      disabled: work.vaultSending || !hasChronicle,
      onPress: () => void work.toVault(),
    },
    outputFolder && {
      label: "Save as Word in Tusk's Lore",
      note: 'Beside your other sessions there.',
      disabled: work.loreSavingMode !== null || !hasChronicle,
      onPress: () => void work.saveToLore('full'),
    },
    outputFolder &&
      !!page && {
        label: "Save the short version in Tusk's Lore",
        disabled: work.loreSavingMode !== null || !hasChronicle,
        onPress: () => void work.saveToLore('condensed'),
      },
    p.onRefile && { label: 'Change its name', note: 'The campaign or session number it is kept under.', onPress: () => setNaming(true) },
    !!page &&
      p.onCondense && {
        label: 'Write the short version again',
        note: 'The one there now is replaced.',
        disabled: !!p.condensing,
        onPress: p.onCondense,
      },
    !!recap &&
      p.onQuickRecap && {
        label: 'Write the quick recap again',
        note: 'The one there now is replaced.',
        disabled: !!p.condensing,
        onPress: p.onQuickRecap,
      },
    work.canRestore && {
      label: 'Restore what was toned down',
      note: `${restore.name} checks the whole chronicle against the transcript. ${restore.pays} You see the result before anything is replaced.`,
      disabled: work.restoreRunning,
      onPress: () => void work.runRestore(),
    },
  ]

  const adding = [
    hasChronicle &&
      !page &&
      p.onCondense && {
        text: 'Write a short version',
        busy: p.condensing === 'condensed' && 'Writing the short version…',
        about: 'The key parts of the story, retold in fewer words.',
        disabled: !!p.condensing,
        go: p.onCondense,
      },
    hasChronicle &&
      !recap &&
      p.onQuickRecap && {
        text: 'Write a quick recap',
        busy: p.condensing === 'quickRecap' && 'Writing the quick recap…',
        about: 'One paragraph and about five bullets. It costs little.',
        disabled: !!p.condensing,
        go: p.onQuickRecap,
      },
    !p.extras &&
      p.onGenerateExtras && {
        text: 'Collect quotes and moments',
        busy: p.generatingExtras && 'Collecting quotes and moments…',
        about: 'The best lines, the jokes and the fights, from the transcript.',
        // The page is taken by its progress, and what is typed would go.
        disabled: p.generatingExtras || work.editing,
        go: p.onGenerateExtras,
      },
  ].filter((x) => !!x)
  // What was pressed in the More menu, which closes behind it.
  const doing =
    (p.condensing && adding.every((a) => !a.busy) && 'Writing it again…') ||
    (work.restoreRunning && `${restore.name} is checking the whole chronicle. This can take a few minutes…`) ||
    (work.vaultSending && "Sending it to Tusk's Vault…") ||
    (work.loreSavingMode && "Saving it in Tusk's Lore…")

  return (
    <div className="desk-stack" data-testid="finished-chronicle">
      <Card lead title={tale.title ?? (gap ? 'Your chronicle is written, but part of it is missing' : hasChronicle ? 'Your chronicle is ready' : 'Your quotes and moments are ready')}>
        <p className="desk-quiet">
          {name}
          {played && `. Played ${played}`}
        </p>
        <Status tone={p.unsaved ? 'warn' : 'good'}>{p.unsaved ? 'Finished, but not in your Library' : 'Finished, and in your Library'}</Status>
        {missingNote && <p className="desk-quiet">{missingNote}</p>}
        {!hasChronicle && <p className="desk-quiet">The Library keeps chronicles only. Copy these before you go on, or save them under More.</p>}
        {p.onRefile && !p.campaign.trim() && !naming && (
          <div className="desk-notice">
            <p>It has no campaign name, so no text file was saved with it.</p>
            <Button onClick={() => setNaming(true)}>Give it a name</Button>
          </div>
        )}
        <div className="relative flex w-full flex-wrap gap-3">
          <Button go disabled={!hasChronicle} onClick={() => saveWord(record, 'full')}>
            Save as Word
          </Button>
          <Button disabled={!tale.text.trim()} onClick={() => copyText(tale.text)}>
            Copy
          </Button>
          {p.onChronicleRestored && hasChronicle && (
            <Button
              disabled={work.editing}
              onClick={() => {
                setTab('chronicle')
                work.setEditing(true)
              }}
            >
              Edit
            </Button>
          )}
          <More actions={more.filter((a) => !!a)} />
          <StartOver unsaved={!!p.unsaved} editing={work.editing} onStartOver={p.onReset} saveFirst="Save as Markdown, under More, or Copy">
            {(press) => <Button onClick={press}>Add the next session</Button>}
          </StartOver>
        </div>
        {naming && p.onRefile && (
          <NameForm campaign={p.campaign} sessionNumber={p.sessionNumber} onSave={p.onRefile} onClose={() => setNaming(false)} />
        )}
        {doing && (
          <p role="status" className="flex items-center gap-2">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
            {doing}
          </p>
        )}
        <ChatCopy campaign={p.campaign} sessionNumber={p.sessionNumber} chronicle={shared.chronicle} extras={tale.extras} condensed={tale.condensed} />
      </Card>

      {(replaced > 0 || refused > 0 || work.restorePreview || extrasFellShort(p.extras)) && (
        <Card title="Please check">
          {refused > 0 && (
            <div className="desk-notice">
              <p>
                The AI didn&apos;t finish {parts(refused)} of this session. Another of your AIs can write{' '}
                {refused === 1 ? 'it' : 'them'} instead.
              </p>
              <ul>
                {missing.map((r) => (
                  <li key={r.id}>{lacks(r)}</li>
                ))}
              </ul>
              <Button onClick={() => work.setRepairModalOpen(true)}>Repair what is missing</Button>
            </div>
          )}
          {replaced > 0 && (
            <div className="desk-notice">
              <p>
                The AI you chose for that wrote {parts(replaced)} that Claude Code wouldn&apos;t. Compare {replaced === 1 ? 'it' : 'them'} with the transcript and
                change any wording you like.
              </p>
              <Button onClick={() => work.setFallbackModalOpen(true)}>
                Check {replaced === 1 ? 'it' : 'them'}
              </Button>
            </div>
          )}
          <ExtrasNotices extras={p.extras} />
          {work.restorePreview && <Restored work={work} length={p.chronicle.length} />}
        </Card>
      )}

      {own && tale.extras && !tale.extras.chosen && tale.shown !== 'quotes' && (
        <ChooseCard
          extras={tale.extras}
          onOpen={() => {
            setTab('quotes')
            tale.setChoosing('all')
          }}
        />
      )}

      {adding.length > 0 && (
        <Card title="Add to it">
          <ul className="w-full divide-y">
            {adding.map((a) => (
              <li key={a.text} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
                <p className="desk-quiet min-w-[min(100%,16rem)] flex-1">{a.about}</p>
                <Button disabled={a.disabled} onClick={a.go}>
                  {a.busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden />}
                  {a.busy || a.text}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {p.offer}

      <div className="tale-sheet" data-shade={useReadingShade()}>
        <div className="mb-4 flex justify-end">
          <ReadingColoursChoice />
        </div>
        <article className="desk-tale">
          <TaleTabs
            tale={tale}
            onTab={setTab}
            own={own}
            editor={work.editing && <ChronicleEditor value={p.chronicle} kept={work.draft} onCancel={() => work.setEditing(false)} onSave={work.saveEdit} />}
            empty="No chronicle was asked for. The quotes and the transcript are in the tabs above."
            recapNote={
              work.unknownNames.length > 0 && (
                <p className="desk-notice">
                  {work.unknownNames.map((n) => `“${n}”`).join(', ')} {work.unknownNames.length === 1 ? 'is' : 'are'} not in the chronicle. Check
                  before you share this, or have the quick recap written again (under More).
                </p>
              )
            }
          />
        </article>
      </div>
    </div>
  )
}

/** The restored chronicle, before it takes the place of this one. */
function Restored({ work, length }: { work: FinishedChronicle; length: number }) {
  const { chronicle, extras } = work.restorePreview!
  return (
    <div className="desk-notice">
      <h3>The restored chronicle</h3>
      {chronicle.length < length * 0.6 && (
        <Status tone="warn">It is much shorter than yours, so its end may be missing. Read it through first.</Status>
      )}
      <p className="desk-quiet">
        {chronicle.length.toLocaleString()} characters; yours has {length.toLocaleString()}.
        {extras && ` It comes with ${extras.quotes.length} quotes, ${extras.jests.length} jests and ${extras.gore.length} moments of gore.`}
      </p>
      <div tabIndex={0} role="region" aria-label="The restored chronicle" className="max-h-96 w-full overflow-auto whitespace-pre-wrap">
        {chronicle}
      </div>
      <div className="flex flex-wrap gap-3">
        <Button go onClick={work.applyRestore}>
          Use this one
        </Button>
        <Button onClick={work.discardRestore}>Keep mine</Button>
      </div>
    </div>
  )
}
