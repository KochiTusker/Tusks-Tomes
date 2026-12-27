// The page's answers to the run code's ports, installed before anything that
// might call it.
import './platform/lib/pageRunPorts'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Toaster, toast } from 'sonner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/platform/ui/tabs'
import { BuyMeACoffeeButton } from '@/platform/components/BuyMeACoffeeButton'
import { FEEDBACK_URL, FeedbackButton } from '@/platform/components/FeedbackButton'
import { Card } from '@/platform/desk'
import { Button } from '@/platform/ui/button'
import { RecommendedSetupWizard, getRouting, HybridRoutingEditor } from '@/features/routing'
import { Backdrop } from '@/platform/components/Backdrop'
import type { JobSummary } from '@shared/contracts/jobs'
import { DeskHome, SessionTitle } from '@/platform/components/DeskHome'
import { DeskSettings } from '@/platform/components/DeskSettings'
import { DeskView } from '@/platform/components/DeskView'
import { Header } from '@/platform/components/Header'
import { LookPanel } from '@/platform/components/LookPanel'
import { CaptionRepair, isSbv, sbvToText } from '@/features/caption-repair'
import { UploadPanel } from '@/features/transcription/components/UploadPanel'
import { BackupCard } from '@/features/backup'
import type { Played } from '@shared/contracts/playedSession'
import { GlossaryEditor, SpeakerEditor } from '@/features/corrections'
import { CampaignsCard, useOpenCampaign } from '@/features/campaigns'
import { GuardrailsCard } from '@/features/guardrails'
import {
  FoldersCard,
  PairedVaultLine,
  VaultLinkAddOn,
  VaultPairCard,
  useLoreDocuments,
} from '@/features/lore'
import {
  PAGE_SECTION_OPEN_EVENT,
  PageSection,
  PageSectionNav,
  type PageSectionDef,
} from '@/platform/components/PageSection'
import {
  KeyRound,
  Wand2,
  Puzzle,
  BookMarked,
  Wrench,
  SpellCheck,
  Search,
  FolderTree,
  Palette,
} from 'lucide-react'
import {
  ProviderSettings,
  useActiveConnection,
  ConnectionRow,
  CodexPanel,
  probeClaudeCode,
  probeCodex,
  probeLocalRunners,
  probeWhisperCpp,
  LS_REFINEMENT,
  LS_UPLOAD_SESSION,
} from '@/features/providers'
import { DiagnosticsCard, DevTestModeCard, SavedFilesNotice, UpdaterCard, useSettingsReplaced } from '@/features/maintenance'
import {
  PipelineTuningCard,
  SpendingCard,
  HumourTasteCard,
  initialRefinementState,
  pageHeld,
  takeTranscript,
  waitsBeside,
  type RefinementState,
} from '@/features/pipeline'
import { OpenRouterModelPicker } from '@/features/providers/components/OpenRouterModelPicker'
import { LocalLLMPanel } from '@/features/providers/components/LocalLLMPanel'
import { ClaudeCodePanel } from '@/features/providers/components/ClaudeCodePanel'
import {
  WhisperCppPanel,
  CloudTranscriptionPanel,
  LaughterAddOn,
  WhisperSettings,
  SessionsList,
  AddonsManager,
  type UploadStage,
} from '@/features/transcription'
import { ObsidianNotesCard, PlayerNamesCard } from '@/features/library'
import { ReforgePanel } from '@/features/reforge'
import { CampaignWrapped, ReadEachSession, ReadingUsed, WrappedAddOn, WrappedOff, WrappedOffer, useCampaignWrappedOn } from '@/features/campaign-wrapped'
import { REWRITE_JOB, type LibraryJob, type LibraryPlace, type OpenAt } from '@/features/library'
import { DeskLibraryWithDice, DICE_JOB, DICE_TAB, DiceAddOn, DiceWaiting, FoundryLink, SessionsWithDice } from '@/features/session-rolls'
import {
  ACTIVE_PROVIDER_CHANGED_EVENT,
  OPEN_SETUP_WIZARD_EVENT,
  REFORGE_COMPLETE_EVENT,
  SWITCH_TAB_EVENT,
  shouldSwitchToChronicle,
  type ReforgeCompleteDetail,
  refinementStateFromReforge,
  REFORGE_RUNNING_EVENT,
} from '@/platform/lib/appEvents'
import { RefinementTool } from '@/features/pipeline/components/RefinementTool'
import { ChronicleHome, RunNotice } from '@/features/server-runs'
import { PersonasManager } from '@/features/personas'
import { DocsViewer, AboutPage, type OpenGuide } from '@/features/help'
import { Fold } from '@/platform/desk'
import { ArcaneSigil } from '@/platform/components/ArcaneSigil'
import { useAddons } from '@/platform/contexts/AddonContext'
import { safeGet, safeRemove, safeSet } from '@/platform/lib/storage'
import { useBackButton } from '@/platform/hooks/useBackButton'
import { useModelReplacedToast } from '@/platform/hooks/useModelReplacedToast'
import { useStorageQuotaToasts } from '@/platform/hooks/useStorageQuotaToasts'
import { DESK, placeName } from '@/platform/lib/look'
import { TAB_IN, deskPlace, resolveTabValue } from '@/platform/lib/tabs'
import { settingsGroup, type SettingsGroup } from '@/platform/lib/settingsGroups'
import { transitionOrJustDo, type TransitionCapableDocument } from '@/platform/lib/viewTransition'

/** Tome of Lore groups. Ordered as a newcomer meets them: the folders Tomes
 *  reads and saves to, then the corrections applied to transcripts. */
const LORE_SECTIONS: PageSectionDef[] = [
  {
    id: 'lore-source',
    title: 'Folders',
    blurb: 'The folder Tomes reads your lore from, and the folder it saves chronicles to.',
    icon: <FolderTree className="h-4 w-4" />,
    // Setup, not routine: you choose a source once and rarely revisit it.
    // Collapsed by default, but its summary carries a live status chip so
    // the closed state still answers "what am I grounding against?".
  },
  {
    id: 'lore-corrections',
    title: 'Names & corrections',
    blurb: 'Fix names transcription mishears, and map speakers to characters.',
    icon: <SpellCheck className="h-4 w-4" />,
    // The one thing here edited session to session — a misheard name is
    // fixed permanently by a glossary entry, so this is the tab's real
    // day-to-day surface. Open on arrival.
    defaultOpen: true,
  },
]

/** Settings groups, in the order they appear. Ordered by frequency of use:
 *  Providers is what you set up first and return to; Maintenance is rare and
 *  used to occupy the top of the page with update warnings. */
const SETTINGS_SECTIONS: PageSectionDef[] = [
  {
    id: 'providers',
    title: 'Providers & models',
    blurb: 'API keys, which provider runs, and what model handles each phase.',
    icon: <KeyRound className="h-4 w-4" />,
    defaultOpen: true,
  },
  {
    id: 'tuning',
    title: 'Pipeline tuning',
    blurb: 'Optional quality and cost adjustments, and runs that go on with the page closed.',
    icon: <Wand2 className="h-4 w-4" />,
  },
  {
    id: 'narration',
    title: 'Voice & content',
    blurb: 'The voice your chronicle is written in, what the models may filter, and whether players are named.',
    icon: <BookMarked className="h-4 w-4" />,
  },
  {
    id: 'addons',
    title: 'Transcription',
    blurb: 'Turning recorded audio into a transcript — the one feature that installs.',
    icon: <Puzzle className="h-4 w-4" />,
  },
  {
    id: 'maintenance',
    title: 'Maintenance',
    blurb: 'Updates, diagnostics, and developer tools.',
    icon: <Wrench className="h-4 w-4" />,
  },
  {
    id: 'look',
    title: 'Look & motion',
    blurb: 'The new look or the old tabs, and light or dark for long pages.',
    icon: <Palette className="h-4 w-4" />,
  },
]

/** What the settings search matches, per section — title and blurb are
 *  always included; these are the extra words people actually type. */
const SETTINGS_KEYWORDS: Record<string, string> = {
  providers:
    'api key gemini openrouter claude code codex model models plan preset routing phase ' +
    'local ollama lm studio unsloth runner probe catalogue browse free paid tier',
  tuning: 'cost quality lore condense quotes alias hints retrieval tuning cheaper',
  narration:
    'persona narrator voice bard guardrails filter content mature safety harassment explicit',
  addons: 'whisper transcription audio install python gpu nvidia cpp bridge upload craig',
  maintenance: 'update updater diagnostics logs version developer restart',
  look: 'desk theme appearance colour color dark light reading background animation motion menu',
}

export const LOAD_TRANSCRIPT_EVENT = 'sbts:load-transcript'

export default function App() {
  const [activeTab, setActiveTabRaw] = useState<string>('refinement')
  // Cross-fade tab switches where the platform can (View Transitions API,
  // feature-detected) and the user hasn't asked for reduced motion. Falls
  // through to an instant switch everywhere else — never a behaviour fork.
  /** Desk: the page behind Home where a session is added and written, and
   *  which end of it to show. Null is Home itself. */
  const [sessionPage, setSessionPage] = useState<{ at: 'top' | 'chronicle' } | null>(null)
  /** Desk: the group of Settings being shown, or its list. */
  const [openGroup, setOpenGroup] = useState<SettingsGroup | null>(null)
  /** The saved session to open: one pressed on Home, or whose dice wait. */
  const [sessionToOpen, setSessionToOpen] = useState<OpenAt>(null)
  /** Desk: the page of the Library being shown. */
  const [libraryPlace, setLibraryPlace] = useState<LibraryPlace>({ chronicleId: null })
  /** The guide being read in Help. */
  const [guide, setGuide] = useState<OpenGuide | null>(null)
  const setActiveTab = (
    tab: string,
    session: typeof sessionPage = null,
    group?: SettingsGroup | null,
    library?: OpenAt,
    help: OpenGuide | null = null,
  ) => {
    transitionOrJustDo(
      () => {
        setActiveTabRaw(tab)
        setSessionPage(session)
        setGuide(help)
        if (group !== undefined) setOpenGroup(group)
        if (!library) return
        setSessionToOpen(library)
        setLibraryPlace({ chronicleId: library.chronicleId, job: library.job })
      },
      document as TransitionCapableDocument,
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
  }
  const pageIsGone = useBackButton(
    {
      tab: activeTab,
      session: DESK && sessionPage !== null,
      group: DESK && activeTab === 'settings' ? openGroup : null,
      library: DESK && activeTab === 'library' ? libraryPlace : null,
      guide,
    },
    ({ tab, session, group, library, guide }) => setActiveTab(tab, session ? { at: 'top' } : null, group, library, guide),
  )
  const showLibraryPlace = useCallback(
    (place: LibraryPlace, gone?: boolean) => {
      if (gone) pageIsGone()
      setLibraryPlace(place)
    },
    [pageIsGone],
  )
  // In Desk the upload card is above the chronicle, so going to the chronicle
  // also means scrolling to it.
  const showChronicle = () => setActiveTab('refinement', { at: 'chronicle' })
  /** What the chronicle page shows: a run of the server's pressed on another
   *  page, or its own form or chronicle (null). */
  const [asked, setAsked] = useState<{ id: string | null; goingOn?: boolean } | null>(null)
  const [runInFull, setRunInFull] = useState<JobSummary>()
  const showRun = (id?: string) => {
    // Without one, it is what the page itself has: a transcript or a chronicle.
    setAsked(id ? { id } : { id: null, goingOn: true })
    showChronicle()
  }
  /** A recording already sent on makes way for the next one. */
  const clearSentRecording = () => {
    // Asked of the record too: until the upload card is there, its stage says 'none'.
    if (audioLoaded && uploadStage === 'none' && safeGet<{ sentOn?: boolean } | null>(LS_UPLOAD_SESSION, null)?.sentOn) {
      safeRemove(LS_UPLOAD_SESSION)
      setUploadRound((n) => n + 1)
    }
  }
  const addSession = () => {
    setAsked({ id: null, goingOn: uploadStage !== 'none' })
    clearSentRecording()
    setActiveTab('refinement', { at: 'top' })
  }
  useEffect(() => {
    if (!DESK || !sessionPage) return
    if (sessionPage.at === 'top') window.scrollTo(0, 0)
    else document.getElementById('desk-chronicle')?.scrollIntoView({ block: 'start' })
  }, [sessionPage])
  const [uploadStage, setUploadStage] = useState<UploadStage>('none')
  const [uploadRound, setUploadRound] = useState(0)
  // The window listeners below are registered once, so they would otherwise
  // see the tab that was active at boot forever. A ref keeps the current
  // value readable from inside those stale closures.
  const activeTabRef = useRef(activeTab)
  useEffect(() => {
    activeTabRef.current = activeTab
  }, [activeTab])
  // Moves when the settings the cards read are no longer in force.
  const settingsRead = useSettingsReplaced()
  const [setupWizardOpen, setSetupWizardOpen] = useState(false)
  // The Saved chronicles section and whether a reforge is running inside it.
  // Both live here because the section has to open itself when a run starts
  // and stay honest about that run while collapsed.
  const [chroniclesOpen, setChroniclesOpen] = useState(false)
  const [reforgeRunning, setReforgeRunning] = useState(false)
  // Settings search: filters sections and force-opens matches. Query is
  // session-local by design — a filter is a moment, not a preference.
  const [settingsQuery, setSettingsQuery] = useState('')
  const settingsMatches = (id: string, title: string, blurb: string): boolean => {
    const q = settingsQuery.trim().toLowerCase()
    if (!q) return true
    const haystack = `${title} ${blurb} ${SETTINGS_KEYWORDS[id] ?? ''}`.toLowerCase()
    return q.split(/\s+/).every((word) => haystack.includes(word))
  }
  const visibleSettingsSections = SETTINGS_SECTIONS.filter((sec) =>
    settingsMatches(sec.id, sec.title, sec.blurb),
  ).length
  const { isLoaded } = useAddons()
  const wrappedOn = useCampaignWrappedOn()
  // Every session is read for it, so only when somebody looks.
  const [wrappedLooks, setWrappedLooks] = useState(0)
  useEffect(() => {
    if (activeTab === 'wrapped') setWrappedLooks((n) => n + 1)
  }, [activeTab])
  /** Goes up each time it is opened to have sessions read. */
  const [wrappedToQuestion, setWrappedToQuestion] = useState(0)
  const audioLoaded = isLoaded('audio-addon')

  // The OpenRouter picker only appears once a key is configured. The
  // catalogue itself needs no key, but a model list is noise to someone who
  // has not opted into that provider.
  const { options, active, notConnected } = useActiveConnection()
  const openrouterConfigured = options.some((o) => o.id === 'openrouter')
  // Live chip for the collapsed Providers section: a closed section that
  // still says which plan is active is worth far more than one you must
  // open to check. What the next chronicle uses, even while this computer
  // isn't connected to it: a backup brings the choice back, never the key.
  const activeShort = active && (notConnected ? `${active.short}, not connected yet` : active.short)

  // Hidden 5-tap on the coat-of-arms logo reveals the dev-mode updater
  // toggle on the UpdaterCard. Android-style. Taps only count up inside
  // a 2-second window — idle resets the counter. State is session-local
  // (closing the tab re-hides the toggle); the actual updaterRemote
  // setting persists in {configDir}/settings.json regardless.
  const [devModeUnlocked, setDevModeUnlocked] = useState(false)
  const devTapCountRef = useRef(0)
  const devTapTimerRef = useRef<number | null>(null)
  const handleSecretTap = () => {
    if (devTapTimerRef.current !== null) window.clearTimeout(devTapTimerRef.current)
    devTapCountRef.current += 1
    if (devTapCountRef.current >= 5) {
      setDevModeUnlocked((prev) => !prev)
      devTapCountRef.current = 0
    } else {
      devTapTimerRef.current = window.setTimeout(() => {
        devTapCountRef.current = 0
      }, 2000)
    }
  }

  // What grounding reads right now labels the Folders section, so its closed
  // state still answers "what am I grounding against?".
  const { source: loreSource } = useLoreDocuments()
  // Which folders are chosen depends on the campaign that is open.
  const openCampaign = useOpenCampaign()
  const campaignId = openCampaign?.id
  /** The Campaigns card asks for a new campaign's name while this is above 0. */
  const [addingCampaign, setAddingCampaign] = useState(0)
  const askForCampaign = () => setAddingCampaign((n) => n + 1)
  const loreSourceLabel =
    loreSource === 'obsidian-vault' ? 'Obsidian vault' : loreSource === 'input-folder' ? 'Input folder' : 'Output folder'

  useStorageQuotaToasts()
  useModelReplacedToast()

  // Before paint, so opening Tomes never flashes the other look.
  useLayoutEffect(() => {
    if (!DESK) return
    document.documentElement.dataset.look = 'desk'
    return () => {
      delete document.documentElement.dataset.look
    }
  }, [])

  useEffect(() => {
    function handleLoadTranscript(e: Event) {
      // RefinementTool also listens for this event, but its <TabsContent>
      // unmounts when the Chronicle tab isn't active — and the Send to
      // Refinement buttons live on other tabs, so the listener doesn't
      // exist at the moment the event fires. Persist the transcript to
      // LS_REFINEMENT directly so RefinementTool picks it up via its
      // useLocalStorage initializer the instant it mounts.
      const detail = (e as CustomEvent).detail as { text?: string; played?: Played } | undefined
      if (detail?.text) {
        // Sessions / Upload hand off the raw .sbv, timestamp lines and all.
        // TranscriptInput converts on the file-load path; this listener has to
        // do the same or Phase 1 grounds 4,096 timestamp lines it must then
        // preserve, carrying them into every downstream phase. Measured on
        // Session 29: ~56% of Phase 3's input tokens were timestamps.
        const incoming = isSbv(detail.text) ? sbvToText(detail.text) : detail.text
        const current = safeGet<RefinementState>(LS_REFINEMENT, initialRefinementState)
        safeSet(LS_REFINEMENT, takeTranscript(current, incoming, detail.played))
      }
      showRun()
    }
    // A reforge finished. RefinementTool hydrates itself when it is mounted;
    // this half persists the same artefact so the Chronicle tab shows the new
    // outputs even if it was not. One builder serves both listeners, so the
    // two writes cannot disagree about what a finished reforge becomes.
    function handleReforgeComplete(e: Event) {
      const d = (e as CustomEvent).detail as ReforgeCompleteDetail | undefined
      if (pageHeld()) {
        toast('Reforge finished', {
          description: 'An edit or a repair is still open on the chronicle here, so it stays. The new one is in your saved chronicles.',
          duration: 12000,
        })
        return
      }
      if (d) {
        const current = safeGet<RefinementState>(LS_REFINEMENT, initialRefinementState)
        const reforged = refinementStateFromReforge(d)
        safeSet(LS_REFINEMENT, { ...reforged, ...waitsBeside(current, reforged) })
      }
      // Only move the user when they are already on Chronicle. A reforge
      // takes minutes and people spend them elsewhere — mid-upload on
      // Sessions, mid-edit in the glossary — and the result is persisted
      // above whether or not they look now. Everywhere else, offer the
      // switch rather than perform it.
      // In Desk the upload card shares Home, so being on it doesn't count.
      if (!DESK && shouldSwitchToChronicle(activeTabRef.current)) {
        showRun()
      } else {
        toast('Reforge finished', {
          description: `The new chronicle is ready on the ${placeName('chronicle')}.`,
          duration: 12000,
          action: {
            label: 'Show chronicle',
            onClick: () => showRun(),
          },
        })
      }
    }
    // When another component (AddonsManager, WhisperSettings) deep-links
    // into a specific doc, open Help at it.
    function handleOpenDoc(e: Event) {
      const slug = (e as CustomEvent<{ slug?: string }>).detail?.slug
      setActiveTab('help', null, undefined, undefined, slug ? { slug, section: null } : null)
    }
    function handleSwitchTab(e: Event) {
      const detail = (e as CustomEvent).detail as { tab?: string; job?: string } | undefined
      // Legacy values (upload/about/captions) map to their new homes --
      // a dispatcher we missed lands somewhere sensible, never on a tab
      // that no longer exists.
      if (!detail?.tab) return
      // Library is Desk's own, not one of the tabs.
      if (DESK && detail.tab === TAB_IN.library) {
        setActiveTab('library', null, undefined, { chronicleId: null, job: detail.job })
        return
      }
      const tab = resolveTabValue(detail.tab)
      setActiveTab(tab, deskPlace(tab) === 'home' ? { at: 'top' } : null)
    }
    function handleOpenWizard() {
      setSetupWizardOpen(true)
    }
    // PersonaPicker → "Manage" button fires this; we jump to Settings.
    // PersonasManager finds itself via DOM scroll after the tab switch.
    function handleOpenPersonas() {
      setActiveTab('settings')
      setOpenGroup('style')
      requestAnimationFrame(() => {
        document.getElementById('personas-manager')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })
    }
    // A button that opens one part of Settings names today's section.
    function handleOpenSection(e: Event) {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id
      setOpenGroup(settingsGroup(id ?? ''))
    }
    // A reforge runs for minutes inside a section that starts collapsed and
    // can be collapsed again with one click. Opening the section when a run
    // starts means the run is never hidden by a state the user set before
    // there was anything to hide.
    function handleReforgeRunning(e: Event) {
      const running = ((e as CustomEvent).detail as { running?: boolean } | undefined)?.running === true
      setReforgeRunning(running)
      if (running) setChroniclesOpen(true)
    }
    window.addEventListener(REFORGE_RUNNING_EVENT, handleReforgeRunning)
    window.addEventListener(LOAD_TRANSCRIPT_EVENT, handleLoadTranscript)
    window.addEventListener(REFORGE_COMPLETE_EVENT, handleReforgeComplete)
    window.addEventListener('sbts:open-doc', handleOpenDoc)
    window.addEventListener(SWITCH_TAB_EVENT, handleSwitchTab)
    window.addEventListener(OPEN_SETUP_WIZARD_EVENT, handleOpenWizard)
    window.addEventListener('sbts:open-personas', handleOpenPersonas)
    window.addEventListener(PAGE_SECTION_OPEN_EVENT, handleOpenSection)
    return () => {
      window.removeEventListener(LOAD_TRANSCRIPT_EVENT, handleLoadTranscript)
      window.removeEventListener(REFORGE_COMPLETE_EVENT, handleReforgeComplete)
      window.removeEventListener('sbts:open-doc', handleOpenDoc)
      window.removeEventListener(SWITCH_TAB_EVENT, handleSwitchTab)
      window.removeEventListener(OPEN_SETUP_WIZARD_EVENT, handleOpenWizard)
      window.removeEventListener('sbts:open-personas', handleOpenPersonas)
      window.removeEventListener(PAGE_SECTION_OPEN_EVENT, handleOpenSection)
      window.removeEventListener(REFORGE_RUNNING_EVENT, handleReforgeRunning)
    }
  }, [])

  // If the active tab becomes hidden (add-on routes not loaded — either
  // uninstalled, or installed but pending a server restart), fall back.
  useEffect(() => {
    if (!audioLoaded && activeTab === 'sessions') {
      setActiveTab('refinement')
    }
  }, [audioLoaded, activeTab])

  const handleSendToRefinement = (sbv: string, played: Played) => {
    window.dispatchEvent(new CustomEvent(LOAD_TRANSCRIPT_EVENT, { detail: { text: sbv, played } }))
  }

  const chronicleInView = DESK ? sessionPage !== null : activeTab === 'refinement'
  const chronicle = (
    <ChronicleHome
      show={asked}
      inView={chronicleInView}
      onNext={DESK ? clearSentRecording : undefined}
      onInFull={setRunInFull}
      page={(server) => (
        <RefinementTool
          server={server}
          offer={(chronicleId) => (
            <WrappedOffer
              key={chronicleId}
              chronicleId={chronicleId}
              onOpen={(question) => {
                if (question) setWrappedToQuestion((n) => n + 1)
                setActiveTab('wrapped')
              }}
            />
          )}
          afterwards={(chronicleId) => <ReadingUsed key={chronicleId} chronicleId={chronicleId} />}
        />
      )}
    />
  )
  // The page with the runs on it says the same in full.
  const runNotice = activeTab !== 'refinement' && <RunNotice onOpen={showRun} />
  // The cards. Which of them a page holds is each look's own business.
  // Caption repair is an action on a transcript, not a
  // destination: it lives with the transcript work.
  const captionRepair = (
    <details className="rounded-md border border-border bg-card/40 p-4">
      <summary className="cursor-pointer font-display text-sm uppercase tracking-wider">
        Repair a caption file
        <span className="ml-2 text-xs font-normal normal-case text-muted-foreground">
          {'\u2014'} fix names in a YouTube .sbv and export it corrected.
        </span>
      </summary>
      <div className="reveal-on-open mt-4">
        <CaptionRepair />
      </div>
    </details>
  )
  // The chronicles this tab produces live where they were made.
  // Controlled rather than left to the DOM, because a reforge runs
  // for minutes in here and the section has to be able to open
  // itself for one, and to say so while it is collapsed.
  const savedChronicles = (
    <>
      <DiceWaiting
        onOpen={(chronicleId) => {
          setChroniclesOpen(true)
          setSessionToOpen({ chronicleId, tab: DICE_TAB })
        }}
      />
      <details
        className="rounded-md border border-border bg-card/40 p-4"
        open={chroniclesOpen}
        onToggle={(e) => setChroniclesOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
        <summary className="cursor-pointer font-display text-sm uppercase tracking-wider">
          Saved chronicles
          <span className="ml-2 text-xs font-normal normal-case text-muted-foreground">
            {'\u2014'} everything produced so far, and re-forging it.
          </span>
          {reforgeRunning && (
            <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-normal normal-case text-amber-700 dark:text-amber-400">
              Reforge running
            </span>
          )}
        </summary>
        <div className="reveal-on-open mt-4 space-y-4">
          <SessionsWithDice openAt={sessionToOpen} />
          <ReforgePanel />
        </div>
      </details>
    </>
  )
  const nameFixes = (
    <PageSection {...LORE_SECTIONS[1]} itemCount={2}>
      <GlossaryEditor />
      <SpeakerEditor />
    </PageSection>
  )
  const connections = (
    <>
      {/* Linear flow: keys → active key → per-phase routing. One
          row per phase owns the whole "which model runs this"
          decision; there is no second grid competing with it.
          The connection panels (local runners, the two CLIs)
          always render and report their own detected status —
          an absent CLI is a row with a remedy, not a hidden
          feature. */}
      <ProviderSettings />
      {/* The connections: one row shape for everything you
          point the app at. Absent is a visible row with a
          remedy, never a hidden feature. */}
      <ConnectionRow name="Claude Code (your subscription)" connection="claudeCode" experimental probe={probeClaudeCode}>
        <ClaudeCodePanel />
      </ConnectionRow>
      <ConnectionRow name="Codex (your ChatGPT subscription)" connection="codex" experimental probe={probeCodex}>
        <CodexPanel />
      </ConnectionRow>
      <ConnectionRow name="Local runners — Ollama, LM Studio, Unsloth" probe={probeLocalRunners}>
        <LocalLLMPanel />
      </ConnectionRow>
      <HybridRoutingEditor />
      {openrouterConfigured && <OpenRouterModelPicker />}
    </>
  )
  const voiceAndContent = (
    <>
      <PersonasManager />
      {/* Content-filter categories were previously reached from
          inside the provider card — a beginner picking a key
          shouldn't meet safety toggles on the way. They live
          with voice now: both decide what the prose may say. */}
      <GuardrailsCard />
      <PlayerNamesCard />
      <ObsidianNotesCard />
    </>
  )
  const transcriptionOptions = (
    <>
      {audioLoaded && <WhisperSettings />}
      {audioLoaded && <CloudTranscriptionPanel />}
      <ConnectionRow name="whisper.cpp bridge (your own build)" experimental probe={probeWhisperCpp}>
        <WhisperCppPanel />
      </ConnectionRow>
    </>
  )
  const transcription = (
    <>
      <AddonsManager />
      {transcriptionOptions}
    </>
  )
  const maintenance = (
    <>
      <UpdaterCard devModeUnlocked={devModeUnlocked} />
      {devModeUnlocked && <DevTestModeCard />}
    </>
  )
  const guidedSetup = (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card/60 p-4">
      <div className="min-w-0">
        <p className="font-medium">New here? Let us set it up for you</p>
        <p className="text-sm text-muted-foreground">
          Walks through the configuration that works best, and shows you exactly what it will
          change before changing anything.
        </p>
      </div>
      <Button onClick={() => setSetupWizardOpen(true)}>Guided setup</Button>
    </div>
  )
  const settingsPage = (
    <div className="flex gap-6">
      <PageSectionNav
        sections={SETTINGS_SECTIONS.filter((sec) =>
          settingsMatches(sec.id, sec.title, sec.blurb),
        )}
      />
      <div className="min-w-0 flex-1 space-y-3">
        {/* Search first: five sections, most nested — the person
            who knows the word they want should not have to know
            which group it was filed under. */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            aria-label="Search settings"
            value={settingsQuery}
            onChange={(e) => setSettingsQuery(e.target.value)}
            placeholder="Search settings… e.g. api key, persona, whisper"
            className="w-full rounded-md border border-border bg-card/60 py-2 pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus:border-primary"
          />
        </div>
        {/* Guided setup sits ABOVE the sections, not inside one: it
            spans providers, add-ons and routing, so filing it under
            any single section would hide it from the people who need
            it most — first-time users who don't yet know what the
            sections mean. */}
        {guidedSetup}

        {/* Ordered by how often you touch it, not by subsystem.
            Providers first (the thing you set up and revisit);
            Maintenance last (rarely, and it used to greet you with
            two alarm-coloured panels on arrival). */}
        {settingsMatches(SETTINGS_SECTIONS[0].id, SETTINGS_SECTIONS[0].title, SETTINGS_SECTIONS[0].blurb) && (
        <PageSection {...SETTINGS_SECTIONS[0]} forceOpen={settingsQuery.trim() !== '' ? true : undefined} itemCount={5} status={activeShort ?? undefined}>
          {connections}
        </PageSection>
        )}

        {settingsMatches(SETTINGS_SECTIONS[1].id, SETTINGS_SECTIONS[1].title, SETTINGS_SECTIONS[1].blurb) && (
        <PageSection {...SETTINGS_SECTIONS[1]} forceOpen={settingsQuery.trim() !== '' ? true : undefined} itemCount={1}>
          <PipelineTuningCard under={{ sessionRolls: <FoundryLink />, campaignWrapped: <ReadEachSession /> }} beforeOff={{ campaignWrapped: (ask) => <WrappedOff {...ask} /> }} />
        </PageSection>
        )}

        {settingsMatches(SETTINGS_SECTIONS[2].id, SETTINGS_SECTIONS[2].title, SETTINGS_SECTIONS[2].blurb) && (
        <PageSection {...SETTINGS_SECTIONS[2]} forceOpen={settingsQuery.trim() !== '' ? true : undefined} itemCount={2}>
          {voiceAndContent}
        </PageSection>
        )}

        {settingsMatches(SETTINGS_SECTIONS[3].id, SETTINGS_SECTIONS[3].title, SETTINGS_SECTIONS[3].blurb) && (
        <PageSection {...SETTINGS_SECTIONS[3]} forceOpen={settingsQuery.trim() !== '' ? true : undefined} itemCount={audioLoaded ? 4 : 2} status={audioLoaded ? 'Installed' : 'Not installed'}>
          {transcription}
        </PageSection>
        )}

        {settingsMatches(SETTINGS_SECTIONS[4].id, SETTINGS_SECTIONS[4].title, SETTINGS_SECTIONS[4].blurb) && (
        <PageSection {...SETTINGS_SECTIONS[4]} forceOpen={settingsQuery.trim() !== '' ? true : undefined} itemCount={devModeUnlocked ? 3 : 2}>
          {maintenance}
          <DiagnosticsCard />
        </PageSection>
        )}

        {settingsMatches(SETTINGS_SECTIONS[5].id, SETTINGS_SECTIONS[5].title, SETTINGS_SECTIONS[5].blurb) && (
        <PageSection {...SETTINGS_SECTIONS[5]} forceOpen={settingsQuery.trim() !== '' ? true : undefined} itemCount={1}>
          <LookPanel />
        </PageSection>
        )}

        {visibleSettingsSections === 0 && (
          <div className="rounded-lg border border-border/70 bg-card/30 p-6 text-center">
            <p className="font-medium">Nothing matches “{settingsQuery.trim()}”</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Try a plainer word — “key”, “model”, “voice”, “whisper”, “update”.
            </p>
            <button
              type="button"
              onClick={() => setSettingsQuery('')}
              className="mt-3 text-sm font-medium text-primary underline-offset-2 hover:underline"
            >
              Clear the search
            </button>
          </div>
        )}
      </div>
    </div>
  )
  const about = (
    <details className="rounded-md border border-border bg-card/40 p-4">
      <summary className="cursor-pointer font-display text-sm uppercase tracking-wider">
        About Tusk's Tomes
      </summary>
      <div className="reveal-on-open mt-4">
        <AboutPage />
      </div>
    </details>
  )
  const stillStuck = (
    <Card title="Still stuck?">
      <p>Say what you were doing and what you saw. Leave out any keys.</p>
      <a className="desk-button" href={FEEDBACK_URL} target="_blank" rel="noopener noreferrer">
        Report a problem
      </a>
    </Card>
  )
  // Mounted at the app root, not inside the Settings tab: the wizard
  // restarts its own state on open, and keeping it here means a future
  // entry point (first-run prompt, help menu) can open it from anywhere.
  const wizardAndToasts = (
    <>
      <RecommendedSetupWizard open={setupWizardOpen} onOpenChange={setSetupWizardOpen} />
      <Toaster position="top-right" richColors closeButton theme="dark" />
    </>
  )

  if (DESK) {
    const libraryJobs: LibraryJob[] = [
      ...(audioLoaded
        ? [
            {
              id: 'recordings',
              title: 'Recordings',
              about: 'The recordings you have added, and the transcript of each.',
              page: <SessionsList onSendToRefinement={handleSendToRefinement} />,
            },
          ]
        : []),
      {
        id: REWRITE_JOB,
        title: 'Write a chronicle again',
        about: 'One of yours, or one you paste in. The original is kept.',
        now: reforgeRunning && 'Under way',
        page: <ReforgePanel />,
      },
      {
        id: 'captions',
        title: 'Tidy a caption file',
        about: 'Fixes names in a YouTube .sbv file, without writing a chronicle.',
        page: <CaptionRepair />,
      },
    ]
    return (
      <>
        <DeskView
          place={deskPlace(activeTab)}
          wrapped={wrappedOn}
          onGo={(place) => {
            // Pressed on the Library's own page, that page says where it led: an open edit stays.
            if (place === 'library' && activeTab === 'library') setSessionToOpen({ chronicleId: null })
            else setActiveTab(TAB_IN[place], null, null, place === 'library' ? { chronicleId: null } : null)
          }}
          onAddCampaign={() => {
            askForCampaign()
            setActiveTab('kb')
          }}
          onSecretTap={handleSecretTap}
          alerts={
            <>
              <SavedFilesNotice screen={activeTab} />
              {runNotice}
            </>
          }
          session={{
            title: <SessionTitle run={runInFull} />,
            open: sessionPage !== null,
            onClose: () => setActiveTab('refinement'),
            page: (
              <>
                {/* Out of the way, but never taken off the page, while it holds
                    nothing and a chronicle is in hand (palette.css). */}
                {audioLoaded && (
                  <div data-upload={uploadStage}>
                    <UploadPanel key={uploadRound} onStage={setUploadStage} />
                  </div>
                )}
                <div id="desk-chronicle" className="scroll-mt-4 space-y-5">
                  {chronicle}
                </div>
              </>
            ),
          }}
          pages={{
            home: (
              <DeskHome
                upload={audioLoaded ? uploadStage : 'none'}
                transcribes={audioLoaded}
                connection={activeShort}
                onAdd={addSession}
                onChronicle={() => showRun()}
                onRun={showRun}
                onSession={(chronicleId, tab) => {
                  setActiveTab('library', null, undefined, { chronicleId, tab })
                }}
                onDice={() => {
                  setActiveTab('library', null, undefined, { chronicleId: null, job: DICE_JOB })
                }}
                onLibrary={() => {
                  setActiveTab('library', null, undefined, { chronicleId: null })
                }}
                onCampaign={() => setActiveTab('kb')}
                onSettings={(group) => {
                  setActiveTab('settings', null, group)
                }}
              />
            ),
            library: (
              <DeskLibraryWithDice
                visible={deskPlace(activeTab) === 'library'}
                openAt={sessionToOpen}
                onPlace={showLibraryPlace}
                jobs={libraryJobs}
                onAdd={addSession}
              />
            ),
            wrapped: wrappedLooks > 0 && (
              <>
                {!wrappedOn && <p>Campaign Wrapped is switched off. You can switch it on in Settings, under Add-ons.</p>}
                <CampaignWrapped looks={wrappedLooks} toQuestion={wrappedToQuestion} />
              </>
            ),
            folders: (
              <>
                <CampaignsCard adding={addingCampaign} onAdd={askForCampaign} onClose={() => setAddingCampaign(0)} />
                <FoldersCard key={campaignId} campaign={openCampaign?.name} onOtherCampaign={askForCampaign} />
                <PairedVaultLine />
                <GlossaryEditor />
                <SpeakerEditor />
                <HumourTasteCard />
              </>
            ),
            settings: (
              <DeskSettings
                key={settingsRead}
                open={openGroup}
                onOpen={setOpenGroup}
                connection={activeShort}
                transcribes={audioLoaded}
                guidedSetup={guidedSetup}
                cards={{
                  ai: connections,
                  style: voiceAndContent,
                  spending: <SpendingCard />,
                  storage: (
                    <>
                      <FoldersCard only="output" />
                      <BackupCard />
                    </>
                  ),
                  addons: (
                    <>
                      <p>
                        Everything here is optional. Switch something on and it appears where you&apos;d use it. Switch it
                        off and it disappears, and nothing is deleted.
                      </p>
                      <AddonsManager>
                        <Fold title="Where it runs and how fast">
                          <div className="w-full space-y-5">{transcriptionOptions}</div>
                        </Fold>
                      </AddonsManager>
                      {audioLoaded && <LaughterAddOn />}
                      <DiceAddOn />
                      <WrappedAddOn />
                      <VaultLinkAddOn />
                    </>
                  ),
                  look: <LookPanel />,
                  advanced: (
                    <>
                      {maintenance}
                      <PipelineTuningCard />
                      <Fold title="Diagnostics" now="For when something breaks">
                        <DiagnosticsCard />
                      </Fold>
                    </>
                  ),
                }}
              />
            ),
            help: (
              <>
                <DocsViewer open={guide} onOpen={setGuide} side={stillStuck} />
                <div data-steps-aside="">{about}</div>
              </>
            ),
          }}
        />
        {wizardAndToasts}
      </>
    )
  }

  return (
    <div className="flex min-h-screen flex-col">
      <Backdrop />
      {/* Two corner sigils that bloom in/out every ~28s. Pure-CSS reveal
          animation, ignorable to assistive tech. */}
      <ArcaneSigil corner="tl" />
      <ArcaneSigil corner="br" />
      <Header onSecretTap={handleSecretTap} />
      <main
        className={`tab-bg relative mx-auto w-full max-w-6xl flex-1 px-6 pt-6 pb-36`}
        data-tab={activeTab}
      >
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
          {/* The work tabs sit left, in the order the weekly loop uses
              them; Settings and Help sit apart on the right, where every
              application people already know keeps them. */}
          <TabsList className="w-full bg-card/60 border border-border">
            {audioLoaded && (
              <TabsTrigger value="sessions" className="font-display tracking-wider uppercase">
                Sessions
              </TabsTrigger>
            )}
            <TabsTrigger value="refinement" className="font-display tracking-wider uppercase">
              Chronicle
            </TabsTrigger>
            <TabsTrigger value="kb" className="font-display tracking-wider uppercase">
              Tome of Lore
            </TabsTrigger>
            <TabsTrigger value="settings" className="ml-auto font-display tracking-wider uppercase">
              Settings
            </TabsTrigger>
            <TabsTrigger value="help" className="font-display tracking-wider uppercase">
              Help
            </TabsTrigger>
          </TabsList>
          <SavedFilesNotice screen={activeTab} />
          {runNotice}
          {/* forceMount: this panel owns an in-flight pipeline run and the
              AbortController that cancels it on unmount. Unmounting on a tab
              switch therefore aborted the run — silently, because AbortError
              is the one error the diagnostics path deliberately ignores. The
              cost of staying mounted is nil: 'refinement' is the default tab,
              so it mounts at boot regardless. */}
          <TabsContent value="refinement" className="space-y-4" forceMount>
            {chronicle}
            {captionRepair}
            {savedChronicles}
            <CampaignWrapped />
          </TabsContent>
          <TabsContent value="kb">
            <div className="flex gap-6">
              <PageSectionNav sections={LORE_SECTIONS} />
              <div className="min-w-0 flex-1 space-y-3">
                <PageSection
                  {...LORE_SECTIONS[0]}
                  status={loreSourceLabel}
                  itemCount={4}
                >
                  <CampaignsCard adding={addingCampaign} onAdd={askForCampaign} onClose={() => setAddingCampaign(0)} />
                  <FoldersCard key={campaignId} campaign={openCampaign?.name} onOtherCampaign={askForCampaign} />
                  <BackupCard />
                  <VaultPairCard />
                </PageSection>

                {nameFixes}
                <HumourTasteCard />
              </div>
            </div>
          </TabsContent>
          {audioLoaded && (
            /* forceMount: the upload panel holds the staged files, the XHR
               in flight and the pointer to the session being transcribed,
               none of which survive an unmount — and Whisper carries on
               regardless, so leaving the tab mid-upload produced a running
               job with no view onto it. Unlike Settings (whose panels probe
               CLIs on mount, so it stays unmounted by design) the cost here
               is one sessions-list fetch at boot and a 2 s status poll only
               while a job is running. */
            <TabsContent value="sessions" className="space-y-4" forceMount>
              {/* Creating a session and listing sessions are one object --
                  the upload is the list's primary action, not a sibling
                  tab. */}
              <UploadPanel />
              <SessionsList onSendToRefinement={handleSendToRefinement} />
            </TabsContent>
          )}
          <TabsContent value="settings" key={settingsRead}>
            {settingsPage}
          </TabsContent>
          <TabsContent value="help" className="space-y-4">
            <DocsViewer open={guide} onOpen={setGuide} side={stillStuck} />
            {about}
          </TabsContent>
        </Tabs>
      </main>
      {/* Feedback + BMAC pills, mounted at the app root so they persist across
          every tab. Floating bottom-right (feedback above BMAC, BMAC in its
          sister-project parity slot); on a phone they would cover text, so
          there they sit in a row at the end of the page. */}
      <div className="flex justify-end gap-3 px-6 pb-6 sm:contents">
        <FeedbackButton />
        <BuyMeACoffeeButton />
      </div>
      {wizardAndToasts}
    </div>
  )
}
