import { toast } from 'sonner'
import { BookHeart, BookOpen, Copy, Download, ListChecks, Pencil, RotateCcw, ShieldAlert, Sparkles, Wrench } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/platform/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/platform/ui/tabs'
import { restoreBy } from '@/features/pipeline'
import { DESK } from '@/platform/lib/look'
import { ExtrasNotices } from './DeclinedPartsNotice'
import { FlameLoader } from '../../../platform/components/FlameLoader'
import { RuneDivider } from '../../../platform/components/RuneDivider'
import { buildMarkdown } from '@shared/engine/pipeline/chronicleMarkdown'
import { downloadChronicleDocx } from '@/features/library/lib/exportDocx'
import { useFinishedChronicle, type FinishedChronicle, type FinishedChronicleProps } from '../hooks/useFinishedChronicle'
import { missingWords } from '../lib/missingWords'
import { ChronicleEditor } from './ChronicleEditor'
import { ExtrasList, QuotesView } from './ExtrasViews'
import { FinishedPage } from './FinishedPage'
import { FallbackReviewModal, RefusalRepairModal } from './RefusalDialogs'
import { StartOver } from './StartOver'

function downloadFile(filename: string, contents: string, mime = 'text/markdown') {
  const blob = new Blob([contents], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

/** The chronicle a run has just finished, or one brought back to the page. */
export function ChronicleView(props: FinishedChronicleProps) {
  const work = useFinishedChronicle(props)
  const { fallbacks, refusals, onApplyFallbackEdit, onRepairRefusal } = props
  return (
    <>
      {DESK ? <FinishedPage {...props} work={work} /> : <TodaysView {...props} work={work} />}
      {onApplyFallbackEdit && (
        <FallbackReviewModal
          open={work.fallbackModalOpen}
          onOpenChange={work.setFallbackModalOpen}
          fallbacks={fallbacks ?? []}
          onApply={onApplyFallbackEdit}
        />
      )}
      {onRepairRefusal && (
        <RefusalRepairModal
          open={work.repairModalOpen}
          onOpenChange={work.setRepairModalOpen}
          refusals={refusals ?? []}
          onRepair={onRepairRefusal}
        />
      )}
    </>
  )
}

/** The look before Desk. */
function TodaysView({ work, ...props }: FinishedChronicleProps & { work: FinishedChronicle }) {
  const {
    campaign,
    sessionNumber,
    chronicle,
    condensing,
    onCondense,
    onQuickRecap,
    generatingExtras,
    onGenerateExtras,
    onReset,
    unsaved = false,
    fallbacks,
    onChronicleRestored,
    onRepairRefusal,
    onRefile,
    pageIdentity,
  } = props
  const {
    shared,
    condensedVersion,
    quickRecap,
    unknownNames,
    editing,
    setEditing,
    saveEdit,
    unrepairedRefusals,
    setFallbackModalOpen,
    setRepairModalOpen,
    canRestore,
    restoreRunning,
    runRestore,
    restorePreview,
    applyRestore,
    discardRestore,
    vaultStatus,
    vaultSending,
    toVault,
    loreStatus,
    loreSavingMode,
    saveToLore,
    refileAs,
  } = work
  const restore = restoreBy()
  const { extras } = shared
  const missing = missingWords(props.missingLines)
  const hasFallbacks = (fallbacks?.length ?? 0) > 0
  const hasRefusals = unrepairedRefusals.length > 0

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${label} copied to clipboard`)
    } catch {
      toast.error('Clipboard write failed')
    }
  }

  const filenameBase = `${(campaign || 'campaign').replace(/[^\w-]+/g, '_')}-session-${sessionNumber}`

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle>
            {campaign || 'Campaign'} — Session {sessionNumber}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            {/* Generate extras after the fact — visible only when the
              * parent opted-out at run start (extras is null) AND the
              * parent provided the callback. Hidden once extras lands. */}
            {onGenerateExtras && !extras && (
              <Button
                variant="default"
                size="sm"
                onClick={onGenerateExtras}
                disabled={generatingExtras || editing}
                title="Run an optional Phase 4 pass that extracts quotes, jests, and gore from the grounded transcript."
              >
                {generatingExtras ? (
                  <FlameLoader size={16} className="mr-1" />
                ) : (
                  <Sparkles className="mr-1 h-4 w-4" />
                )}
                {generatingExtras ? 'Generating extras…' : 'Generate extras'}
              </Button>
            )}
            {onCondense && (
              <Button
                variant={condensedVersion ? 'outline' : 'default'}
                size="sm"
                onClick={onCondense}
                disabled={!!condensing || !chronicle.trim()}
                title={
                  !chronicle.trim()
                    ? 'Condense needs a chronicle — start a fresh run with Chronicle checked.'
                    : condensedVersion
                    ? 'Re-run the condense pass — replaces the existing condensed version.'
                    : 'Run an optional Phase 5 pass that retells the chronicle in fewer words.'
                }
              >
                {condensing === 'condensed' ? (
                  <FlameLoader size={16} className="mr-1" />
                ) : (
                  <Sparkles className="mr-1 h-4 w-4" />
                )}
                {condensing === 'condensed' ? 'Condensing…' : condensedVersion ? 'Re-condense' : 'Condense'}
              </Button>
            )}
            {onQuickRecap && (
              <Button
                variant="outline"
                size="sm"
                onClick={onQuickRecap}
                disabled={!!condensing || !chronicle.trim()}
                title="Write a short paragraph and about five bullets from this chronicle. One small call; your lore is not sent."
              >
                {condensing === 'quickRecap' ? (
                  <FlameLoader size={16} className="mr-1" />
                ) : (
                  <ListChecks className="mr-1 h-4 w-4" />
                )}
                {condensing === 'quickRecap' ? 'Writing recap…' : quickRecap ? 'Redo quick recap' : 'Quick recap'}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => downloadFile(`${filenameBase}.md`, buildMarkdown({ campaign, sessionNumber, ...shared }))}
            >
              <Download className="mr-1 h-4 w-4" />
              Download .md
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!chronicle.trim()}
              title="Download a formatted Word document with the chronicle, condensed version, quick recap, jests, gore, and quotes (whatever was generated)."
              onClick={() => {
                void downloadChronicleDocx({
                  campaign,
                  sessionNumber,
                  ...shared,
                  mode: 'full',
                }).catch((err) => toast.error(`Download failed: ${(err as Error).message}`))
              }}
            >
              <Download className="mr-1 h-4 w-4" />
              Download .docx
            </Button>
            {vaultStatus?.paired && (
              <Button
                variant="outline"
                size="sm"
                onClick={toVault}
                disabled={vaultSending || !chronicle.trim()}
                title={
                  vaultStatus.loreDirWritable === false
                    ? `Vault detected at ${vaultStatus.vaultRoot} but its Lore folder isn't writable — fix permissions to enable export.`
                    : `Push this chronicle to Tusk's Vault at ${vaultStatus.loreDir}/Tomes/${campaign || '<campaign>'}/...`
                }
                className="border-violet-500/40 text-violet-700 hover:bg-violet-500/10 hover:text-violet-700 dark:text-violet-300 dark:hover:text-violet-200"
              >
                {vaultSending ? (
                  <FlameLoader size={16} className="mr-1" />
                ) : (
                  <BookHeart className="mr-1 h-4 w-4" />
                )}
                {vaultSending ? 'Sending…' : 'Send to Vault'}
              </Button>
            )}
            {loreStatus?.found && !loreStatus.inside && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void saveToLore('full')}
                  disabled={loreSavingMode !== null || !chronicle.trim()}
                  title={`Render the full chronicle + Gallery of Jests/Gore + Quotes to ${loreStatus.sessionsDir}/${campaign || '<campaign>'}/Session-NN-<date>-full.docx`}
                  className="border-amber-500/40 text-amber-700 hover:bg-amber-500/10 hover:text-amber-700 dark:text-amber-300 dark:hover:text-amber-200"
                >
                  {loreSavingMode === 'full' ? (
                    <FlameLoader size={16} className="mr-1" />
                  ) : (
                    <BookOpen className="mr-1 h-4 w-4" />
                  )}
                  {loreSavingMode === 'full' ? 'Saving…' : 'Save full .docx'}
                </Button>
                {condensedVersion && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void saveToLore('condensed')}
                    disabled={loreSavingMode !== null || !chronicle.trim()}
                    title={`Render the condensed chronicle + quick recap + extras to ${loreStatus.sessionsDir}/${campaign || '<campaign>'}/Session-NN-<date>-condensed.docx`}
                    className="border-amber-500/40 text-amber-700 hover:bg-amber-500/10 hover:text-amber-700 dark:text-amber-300 dark:hover:text-amber-200"
                  >
                    {loreSavingMode === 'condensed' ? (
                      <FlameLoader size={16} className="mr-1" />
                    ) : (
                      <BookOpen className="mr-1 h-4 w-4" />
                    )}
                    {loreSavingMode === 'condensed' ? 'Saving…' : 'Save condensed .docx'}
                  </Button>
                )}
              </>
            )}
            {hasFallbacks && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setFallbackModalOpen(true)}
                title="Review the chunks the failsafe repaired: see the transcript source, edit the wording, and apply it back."
                className="border-rose-500/40 text-rose-700 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-300 dark:hover:text-rose-200"
              >
                <ShieldAlert className="mr-1 h-4 w-4" />
                Review fallbacks ({fallbacks?.length})
              </Button>
            )}
            {hasRefusals && onRepairRefusal && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setRepairModalOpen(true)}
                title="The AI refused these parts or stopped part-way, so they are missing here. Another of your AIs can write them instead."
                className="border-amber-500/40 text-amber-700 hover:bg-amber-500/10 hover:text-amber-700 dark:text-amber-300 dark:hover:text-amber-200"
              >
                <Wrench className="mr-1 h-4 w-4" />
                Review &amp; Repair Refusals ({unrepairedRefusals.length})
              </Button>
            )}
            {canRestore && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void runRestore()}
                disabled={restoreRunning}
                title="Optional, costlier: reconcile the WHOLE chronicle against the WHOLE transcript to restore content softened without an outright refusal. You review the result before it replaces anything. The per-chunk failsafe above is cheaper and usually enough."
              >
                {restoreRunning ? (
                  <FlameLoader size={16} className="mr-1" />
                ) : (
                  <Sparkles className="mr-1 h-4 w-4" />
                )}
                {restoreRunning ? 'Restoring…' : 'Deep restore (whole transcript)'}
              </Button>
            )}
            {canRestore && <p className="self-center text-xs">Deep restore uses {restore.name}. {restore.pays}</p>}
            <StartOver unsaved={unsaved} onStartOver={onReset} saveFirst="Download .md or Copy">
              {(press) => (
                <Button variant="outline" size="sm" onClick={press}>
                  <RotateCcw className="mr-1 h-4 w-4" />
                  Start over
                </Button>
              )}
            </StartOver>
          </div>
        </div>
        {refileAs && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>The top of the page now names another session. This chronicle keeps its own unless you file it again.</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => pageIdentity && onRefile?.(pageIdentity)}
              title="Rename this chronicle here and in Saved Chronicles, and save its file under the new name. The file already saved stays where it is."
            >
              File as {refileAs}
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent>
        {/* Decorative amethyst rune break between the action row above and
            the chronicle body — shared idiom with Tusk's Vault. */}
        <RuneDivider className="!my-3 sm:!my-4" />

        {missing && <p className="mb-3 text-sm text-muted-foreground">{missing}</p>}

        {/* Auto-offer: the failsafe repaired one or more refused chunks. */}
        {hasFallbacks && (
          <div className="mb-3 rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-sm">
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <div className="flex-1">
                <p className="font-medium">
                  {fallbacks?.length} chunk{(fallbacks?.length ?? 0) === 1 ? '' : 's'} repaired by
                  the explicit-content failsafe.
                </p>
                <p className="text-muted-foreground">
                  Claude Code looked like it refused, so the AI you chose for that wrote those passages. Review
                  each against the transcript and edit the wording to ground it yourself.
                </p>
              </div>
              <Button size="sm" onClick={() => setFallbackModalOpen(true)}>
                Review &amp; ground
              </Button>
            </div>
          </div>
        )}

        {/* Review panel: restored chronicle awaiting Replace / Discard. */}
        {restorePreview && (
          <div className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Restored chronicle — review before replacing</p>
              <span className="flex gap-2">
                <Button size="sm" onClick={applyRestore}>
                  Replace
                </Button>
                <Button size="sm" variant="ghost" onClick={() => discardRestore()}>
                  Discard
                </Button>
              </span>
            </div>
            <p className="mb-2 text-xs text-muted-foreground">
              {restorePreview.chronicle.length.toLocaleString()} chars
              {restorePreview.chronicle.length < chronicle.length * 0.6
                ? ' — ⚠ much shorter than the original; it may have been truncated past the output cap. Review carefully before replacing.'
                : ''}
              {restorePreview.extras
                ? ` · re-extracted extras: ${restorePreview.extras.gore.length} gore, ${restorePreview.extras.quotes.length} quotes, ${restorePreview.extras.jests.length} jests`
                : ''}
            </p>
            <div className="max-h-96 overflow-auto whitespace-pre-wrap rounded bg-[oklch(0.16_0.025_245)] p-4 text-sm">
              {restorePreview.chronicle}
            </div>
          </div>
        )}

        <ExtrasNotices extras={extras} />

        <Tabs defaultValue="chronicle">
          <TabsList>
            <TabsTrigger value="chronicle">Chronicle</TabsTrigger>
            <TabsTrigger value="jests">Jests ({extras?.jests.length ?? 0})</TabsTrigger>
            <TabsTrigger value="gore">Gore ({extras?.gore.length ?? 0})</TabsTrigger>
            <TabsTrigger value="quotes">Quotes ({extras?.quotes.length ?? 0})</TabsTrigger>
            {condensedVersion && (
              <TabsTrigger value="condensed">Condensed</TabsTrigger>
            )}
            {!!condensedVersion?.bulletPoints.length && (
              <TabsTrigger value="recap">Main points ({condensedVersion.bulletPoints.length})</TabsTrigger>
            )}
            {quickRecap && <TabsTrigger value="quick-recap">Quick recap</TabsTrigger>}
          </TabsList>

          <TabsContent value="chronicle">
            {editing ? (
              <ChronicleEditor
                value={chronicle}
                onCancel={() => setEditing(false)}
                onSave={saveEdit}
              />
            ) : (
              <>
                <div className="flex justify-end gap-1 pb-2">
                  {onChronicleRestored && (
                    <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
                      <Pencil className="mr-1 h-4 w-4" />
                      Edit
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => copy(shared.chronicle, 'Chronicle')}
                  >
                    <Copy className="mr-1 h-4 w-4" />
                    Copy
                  </Button>
                </div>
                <article className="chronicle-prose whitespace-pre-wrap rounded-md border border-border/70 bg-[oklch(0.16_0.025_245)] p-6 shadow-inner">
                  {shared.chronicle || '(empty)'}
                </article>
              </>
            )}
          </TabsContent>

          <TabsContent value="jests">
            <ExtrasList items={extras?.jests} extras={extras} emptyLabel="No jests captured." onCopy={(t) => copy(t, 'Jests')} />
          </TabsContent>

          <TabsContent value="gore">
            <ExtrasList items={extras?.gore} extras={extras} emptyLabel="No gore captured." onCopy={(t) => copy(t, 'Gore')} />
          </TabsContent>

          <TabsContent value="quotes">
            <QuotesView extras={extras ?? { quotes: [] }} onCopy={(t) => copy(t, 'Quotes')} />
          </TabsContent>

          {condensedVersion && (
            <TabsContent value="condensed">
              <div className="flex justify-end pb-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => copy(condensedVersion.narrative, 'Condensed chronicle')}
                >
                  <Copy className="mr-1 h-4 w-4" />
                  Copy
                </Button>
              </div>
              <article className="chronicle-prose whitespace-pre-wrap rounded-md border border-border/70 bg-[oklch(0.16_0.025_245)] p-6 shadow-inner">
                {condensedVersion.narrative || '(empty)'}
              </article>
            </TabsContent>
          )}

          {/* Older condensed versions came with bullets; they stay readable. */}
          {!!condensedVersion?.bulletPoints.length && (
            <TabsContent value="recap">
              <div className="flex justify-end pb-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    copy(
                      condensedVersion.bulletPoints.map((b) => `- ${b}`).join('\n'),
                      'Main points'
                    )
                  }
                >
                  <Copy className="mr-1 h-4 w-4" />
                  Copy all
                </Button>
              </div>
              <ul className="list-disc space-y-2 rounded-md border bg-card p-4 pl-8 text-sm">
                {condensedVersion.bulletPoints.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </TabsContent>
          )}

          {quickRecap && (
            <TabsContent value="quick-recap">
              <div className="flex justify-end pb-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    copy(
                      [quickRecap.narrative, quickRecap.bulletPoints.map((b) => `- ${b}`).join('\n')]
                        .filter(Boolean)
                        .join('\n\n'),
                      'Quick recap',
                    )
                  }
                >
                  <Copy className="mr-1 h-4 w-4" />
                  Copy
                </Button>
              </div>
              <div className="space-y-3 rounded-md border bg-card p-4 text-sm">
                {unknownNames.length > 0 && (
                  <p className="text-amber-700 dark:text-amber-300">
                    {unknownNames.map((n) => `"${n}"`).join(', ')} {unknownNames.length === 1 ? 'is' : 'are'} not in
                    the chronicle. Check before you share this, or press Redo quick recap.
                  </p>
                )}
                {quickRecap.narrative && <p>{quickRecap.narrative}</p>}
                <ul className="list-disc space-y-2 pl-5">
                  {quickRecap.bulletPoints.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>
            </TabsContent>
          )}
        </Tabs>
      </CardContent>
    </Card>
  )
}
