// One saved session in the Desk look: a page to read, with everything that
// can be done to it above. DeskLibrary.tsx owns which session it is, and an
// edit that is not saved yet.

import { useState, type RefObject } from 'react'
import { toast } from 'sonner'
import { usePairedVault } from '@/features/lore'
import { Button, ReadingPage } from '@/platform/desk'
import type { PlayedChange } from '@shared/contracts/playedSession'
import type { SavedChronicle } from '../lib/chronicleLibrary'
import { useOutputFolder } from '../hooks/useOutputFolder'
import { useRecordToShare } from '../hooks/useReadyToShare'
import type { ExtrasChange } from '../lib/removing'
import { copyText, noteActions, saveData, saveMarkdown, saveTranscript, saveWord } from '../lib/saveAs'
import { written } from '../lib/exportMarkdown'
import { sendToVault } from '../lib/sendToVault'
import { sessionName } from '../lib/summary'
import { ChatCopy } from './ChatCopy'
import { ChronicleEditor } from './ChronicleEditor'
import { More } from './MoreMenu'
import { PlayedLine } from './PlayedLine'
import { TaleTabs, useTale, type ExtraTab } from './Tale'

export interface ExtraAction {
  label: string
  onPress: () => void
}

interface Props {
  /** Null while it is fetched. */
  record: SavedChronicle | null
  tab: string
  onTab: (tab: string) => void
  onBack: () => void
  editing: boolean
  onEditing: (editing: boolean) => void
  /** The edit as typed so far. */
  draft: RefObject<string | null>
  onSaveText: (text: string) => Promise<void>
  onSavePlayed: (change: PlayedChange) => Promise<void>
  onChangeExtras: (change: ExtrasChange) => Promise<boolean>
  onRewrite: () => void
  onDelete: () => Promise<unknown>
  /** What another feature adds: a tab after its own, and a line under More. */
  extraTab?: ExtraTab | null
  extraAction?: ExtraAction | null
}

export function SessionPage(p: Props) {
  return (
    <ReadingPage back={{ label: 'All sessions', go: p.onBack }}>
      {p.record ? <Opened key={p.record.id} {...p} record={p.record} /> : <p>Opening the session…</p>}
    </ReadingPage>
  )
}

const Opened = (p: Props & { record: SavedChronicle }) => {
  const shared = useRecordToShare(p.record)
  return shared && <Session {...p} record={shared} saved={p.record} />
}

function Session({ record, saved, tab, onTab, editing, onEditing, draft, onSaveText, onSavePlayed, onChangeExtras, onRewrite, onDelete, extraTab, extraAction }: Props & { record: SavedChronicle; saved: SavedChronicle }) {
  const [deleting, setDeleting] = useState(false)
  const vault = usePairedVault().status
  const output = useOutputFolder()
  const noSending = !record.campaign?.trim()
    ? "It has no campaign name, so Vault couldn't file it."
    : vault?.loreDirWritable === false
      ? "Tomes can't save to Vault's folder. Check that it is there and can be written to."
      : undefined
  const tale = useTale(record, tab, extraTab)
  const { transcript, page, extras, hasChronicle } = tale
  const sources = { hasGroundedTranscript: !!transcript, hasChronicle }

  return (
    <>
      <h1>{tale.title ?? sessionName(record)}</h1>
      <div className="tale-aside space-y-4">
        <div className="space-y-1">
          {tale.title && <p className="text-muted-foreground">{sessionName(record)}</p>}
          <PlayedLine played={record} onSave={onSavePlayed} />
          {record.noteFile && output && output !== 'inside' && (
            <p className="text-sm text-muted-foreground">
              Obsidian note, in the folder this campaign is saved in: <span className="break-words">{record.noteFile}</span>
            </p>
          )}
        </div>
        <div className="relative flex flex-wrap gap-3">
          <Button disabled={!sources.hasChronicle} onClick={() => saveWord(record, 'full')}>
            Save as Word
          </Button>
          <Button disabled={!tale.text.trim()} onClick={() => copyText(tale.text)}>Copy</Button>
          {sources.hasChronicle ? (
            <Button
              disabled={editing}
              onClick={() => {
                onTab('chronicle')
                onEditing(true)
              }}
            >
              Edit
            </Button>
          ) : (
            <Button go onClick={onRewrite}>
              Write it now
            </Button>
          )}
          <More
            actions={[
              { label: 'Write it again', note: canRewrite(sources.hasGroundedTranscript), onPress: onRewrite },
              ...(sources.hasChronicle
                ? [
                    ...noteActions(record.id, !!page),
                    { label: 'Save as Markdown', onPress: () => saveMarkdown(record) },
                  ]
                : []),
              ...(transcript ? [{ label: 'Save the transcript', onPress: () => saveTranscript(record) }] : []),
              ...(page
                ? [
                    { label: 'Save the short version as Word', onPress: () => saveWord(record, 'condensed') },
                    { label: 'Save the short version as data (.json)', onPress: () => saveData(record, 'condensed') },
                  ]
                : []),
              ...(extras ? [{ label: 'Save the quotes as data (.json)', onPress: () => saveData(record, 'extras') }] : []),
              ...(vault?.paired && sources.hasChronicle
                ? [{ label: 'Send to Vault', note: noSending, onPress: () => (noSending ? void toast.error(noSending) : void sendToVault(written(record))) }]
                : []),
              ...(extraAction ? [extraAction] : []),
              { label: 'Delete the session', onPress: () => setDeleting(true) },
            ]}
          />
        </div>
        <ChatCopy campaign={record.campaign} sessionNumber={record.sessionNumber} chronicle={record.chronicle ?? ''} extras={tale.extras} condensed={tale.condensed} />
        {deleting && <ConfirmDelete name={sessionName(record)} onKeep={() => setDeleting(false)} onDelete={onDelete} />}
      </div>
      <div className="tale-tabs">
        <TaleTabs
          tale={tale}
          onTab={onTab}
          own={{ kept: saved.extras, save: onChangeExtras }}
          extraTab={extraTab}
          editor={
            editing && <ChronicleEditor value={saved.chronicle} kept={draft} onCancel={() => onEditing(false)} onSave={(next) => onSaveText(next)} />
          }
          empty="This session has a transcript but no chronicle yet. Press Write it now to have one written."
        />
      </div>
    </>
  )
}

const canRewrite = (hasTranscript: boolean): string =>
  hasTranscript
    ? 'The chronicle, its short version or its quotes. This one is kept.'
    : 'Its short version or its quotes. No transcript was saved with it, so the chronicle itself stays as it is.'

function ConfirmDelete({ name, onKeep, onDelete }: { name: string; onKeep: () => void; onDelete: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false)
  return (
    <div role="group" aria-label="Delete the session" className="space-y-3 rounded-lg border border-destructive p-4">
      <p>
        <strong>Delete {name}?</strong> Its chronicle, short version, quotes and transcript leave the Library for good. Files
        already saved to your folder stay there.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button autoFocus onClick={onKeep}>
          Keep it
        </Button>
        <Button
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void onDelete().finally(() => setBusy(false))
          }}
        >
          Delete it
        </Button>
      </div>
    </div>
  )
}
