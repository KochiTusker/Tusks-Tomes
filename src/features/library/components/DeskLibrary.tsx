// The Library in the Desk look: every session in one list with a search over
// their words, each opening on a page of its own, and the other jobs a
// transcript or a chronicle may need. App.tsx brings the jobs.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { ArrowLeft } from 'lucide-react'
import { Button, Card, Rows, Status } from '@/platform/desk'
import { askBeforeLeaving } from '@/platform/lib/leaveGuard'
import { useOpenSession, useSavedSessions } from '../hooks/useSavedSessions'
import { findChronicles, type ChronicleSummary } from '../lib/chronicleLibrary'
import { sessionDay } from '../lib/playedWords'
import { REWRITE_JOB, launchReforge } from '../lib/reforgeLaunch'
import { canBeRead, sessionName, type LibraryPlace, type OpenAt } from '../lib/summary'
import { SessionPage, type ExtraAction } from './SessionPage'
import type { ExtraTab } from './Tale'

/** Something else done with a transcript or a chronicle. Its page stays, out
 *  of sight, until it is opened: what runs in it goes on. */
export interface LibraryJob {
  id: string
  title: string
  about: string
  /** Shown while it is under way. */
  now?: string | false
  /** Its row was pressed. */
  onOpen?: () => void
  /** `leave` is for a job that ends: back to the list, or to a session. True
   *  when that session is now on the page. */
  page: ReactNode | ((leave: (to?: { chronicleId: string; tab: string }) => boolean) => ReactNode)
}

export interface DeskLibraryProps {
  /** The Library is the page being shown. */
  visible: boolean
  openAt: OpenAt
  /** The page now shown, for the browser's Back button, and whether the one
   *  before it is gone. */
  onPlace?: (place: LibraryPlace, gone?: boolean) => void
  jobs: readonly LibraryJob[]
  onAdd: () => void
  extraTab?: (chronicleId: string) => ExtraTab | null
  extraAction?: (chronicleId: string, sendTo: (job: string) => boolean) => ExtraAction | null
  /** Under the list. */
  children?: ReactNode
}

export function DeskLibrary({ visible, openAt, onPlace, jobs, onAdd, extraTab, extraAction, children }: DeskLibraryProps) {
  const { items, failed, refresh } = useSavedSessions()
  const { openId, gone, record, open, close, savePlayed, saveText, changeExtras, remove } = useOpenSession()
  const [tab, setTab] = useState('chronicle')
  const [asked, setJob] = useState<string | null>(null)
  // One whose add-on was switched off meanwhile is no page any more.
  const job = jobs.some((j) => j.id === asked) ? asked : null

  const [editing, setEditing] = useState(false)
  const draft = useRef<string | null>(null)
  const edit = useCallback((on: boolean) => {
    draft.current = null
    setEditing(on)
  }, [])
  const now = useRef({ openId, editing, saved: record?.chronicle, job, jobs, visible })
  now.current = { openId, editing, saved: record?.chronicle, job, jobs, visible }
  const unsaved = useCallback(
    () => now.current.editing && draft.current !== null && draft.current !== now.current.saved,
    [],
  )
  useEffect(() => askBeforeLeaving(unsaved), [unsaved])
  /** Asked before the session on the page is swapped for anything else. */
  const mayLeave = useCallback(() => {
    if (!unsaved()) return true
    setTab('chronicle')
    toast.info('Save or cancel the edit you have open first.')
    return false
  }, [unsaved])

  const openSession = useCallback(
    (id: string, at = 'chronicle') => {
      edit(false)
      setTab(at)
      setJob(null)
      void open(id)
    },
    [edit, open],
  )
  const toList = useCallback(() => {
    setJob(null)
    close()
  }, [close])
  // An edit goes with its session, also when that is deleted.
  useEffect(() => edit(false), [openId, edit])

  // A session may have been added in another tab or on another computer.
  const seen = useRef(visible)
  useEffect(() => {
    if (visible && !seen.current) void refresh()
    seen.current = visible
  }, [visible, refresh])

  const tellPlace = useCallback(() => {
    onPlace?.({ chronicleId: openId, job: job ?? undefined }, gone.current && now.current.visible)
    gone.current = false
  }, [onPlace, openId, job, gone])
  useEffect(tellPlace, [tellPlace])
  const stayed = useRef(tellPlace)
  stayed.current = tellPlace

  useEffect(() => {
    if (!openAt) return
    if (openAt.chronicleId === null) {
      // Pressing Library in the menu finds an edit where it was left.
      if (openAt.job ? !mayLeave() : unsaved()) return stayed.current()
      const before = now.current.job
      toList()
      if (!openAt.job) return
      const next = now.current.jobs.find((j) => j.id === openAt.job)
      if (!next) return onPlace?.({ chronicleId: null }, true)
      // From the job's own page there is nowhere to go but its top.
      if (before === next.id) window.scrollTo(0, 0)
      else next.onOpen?.()
      setJob(next.id)
    } else if (unsaved() && now.current.openId === openAt.chronicleId) setTab('chronicle')
    else if (mayLeave()) openSession(openAt.chronicleId, openAt.tab)
    else stayed.current()
  }, [openAt, openSession, toList, mayLeave, unsaved, onPlace])

  const goTo = (next: string | null) => {
    setJob(next)
    window.scrollTo(0, 0)
  }
  /** From the session on the page to a job, unless an edit is in the way. */
  const sendTo = (next: string) => {
    if (!mayLeave()) return false
    toList()
    goTo(next)
    return true
  }
  /** A job that ended by itself moves nobody who has gone elsewhere. */
  const leave = (id: string) => (to?: { chronicleId: string; tab: string }) => {
    if (now.current.job !== id) return false
    if (!now.current.visible) {
      setJob(null)
      return false
    }
    if (to) openSession(to.chronicleId, to.tab)
    else goTo(null)
    return !!to
  }
  const root = useRef<HTMLDivElement>(null)
  const jobBefore = useRef(job)
  useEffect(() => {
    if (jobBefore.current === job) return
    jobBefore.current = job
    if (!job) return
    // After a session's page has put the list back where it was scrolled to.
    window.scrollTo(0, 0)
    root.current?.querySelector<HTMLElement>(`[data-job-page="${job}"] h2`)?.focus({ preventScroll: true })
  }, [job])

  return (
    <div ref={root}>
      <div data-steps-aside="">
        <div hidden={job !== null} className="desk-groups" data-library-list>
          <Sessions items={items} failed={failed} onRetry={() => void refresh()} onOpen={(id) => openSession(id)} onAdd={onAdd} />
          {children}
          <Card title="Other jobs">
            <Rows
              rows={jobs.map((j) => ({
                id: j.id,
                text: j.now ? <>{j.title} <Status tone="good">{j.now}</Status></> : j.title,
                note: j.about,
                onOpen: () => {
                  j.onOpen?.()
                  goTo(j.id)
                },
              }))}
            />
          </Card>
        </div>
        {jobs.map((j) => (
          <div key={j.id} hidden={job !== j.id} className="desk-groups" data-job-page={j.id}>
            <button type="button" className="desk-link" onClick={() => goTo(null)}>
              <ArrowLeft size={18} aria-hidden />
              All sessions
            </button>
            <h2 tabIndex={-1}>{j.title}</h2>
            {typeof j.page === 'function' ? j.page(leave(j.id)) : j.page}
          </div>
        ))}
      </div>
      {/* The reading page takes the whole screen, so only while this is it. */}
      {visible && openId && (
        <SessionPage
          key={openId}
          record={record}
          tab={tab}
          onTab={setTab}
          onBack={() => {
            if (mayLeave()) toList()
          }}
          editing={editing}
          onEditing={edit}
          draft={draft}
          onSaveText={(text) => saveText(openId, text).then(() => edit(false))}
          onSavePlayed={(change) => savePlayed(openId, change)}
          onChangeExtras={(change) => changeExtras(openId, change)}
          onRewrite={() => {
            if (sendTo(REWRITE_JOB)) launchReforge(openId)
          }}
          onDelete={() => remove(openId)}
          extraTab={record && extraTab?.(record.id)}
          extraAction={record && extraAction?.(record.id, sendTo)}
        />
      )}
    </div>
  )
}

/** The words typed, once somebody stops typing. */
function useSettled(words: string): string {
  const [settled, setSettled] = useState(words)
  useEffect(() => {
    const later = setTimeout(() => setSettled(words), 250)
    return () => clearTimeout(later)
  }, [words])
  return settled
}

/** How many sessions the list starts with, so what is under it stays in reach. */
const AT_FIRST = 20

interface SessionsProps {
  items: ChronicleSummary[] | null
  failed: boolean
  onRetry: () => void
  onOpen: (id: string) => void
  onAdd: () => void
}

function Sessions({ items, failed, onRetry, onOpen, onAdd }: SessionsProps) {
  const [words, setWords] = useState('')
  const [whole, setWhole] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  // The button pressed is gone, so the keyboard goes on from the next session.
  useEffect(() => {
    if (whole) root.current?.querySelector<HTMLElement>(`li:nth-child(${AT_FIRST + 1}) button`)?.focus({ preventScroll: true })
  }, [whole])
  const asked = useSettled(words.trim())
  const [found, setFound] = useState<{ words: string; items: ChronicleSummary[] | 'unread' } | null>(null)
  useEffect(() => {
    if (!asked) return setFound(null)
    const stop = new AbortController()
    const { signal } = stop
    findChronicles(asked, signal).then(
      (all) => !signal.aborted && setFound({ words: asked, items: all.filter(canBeRead) }),
      () => !signal.aborted && setFound({ words: asked, items: 'unread' }),
    )
    return () => stop.abort()
    // A session saved, changed or deleted meanwhile is looked for again.
  }, [asked, items])

  if (items === null)
    return failed ? (
      <Card>
        <Status tone="warn">Your sessions couldn&apos;t be read just now</Status>
        <div>
          <Button onClick={onRetry}>Try again</Button>
        </div>
      </Card>
    ) : (
      <p role="status">Reading your sessions…</p>
    )
  if (items.length === 0)
    return (
      <Card lead title="Your sessions will be here">
        <p>Each one keeps its chronicle, short version, quotes and transcript together.</p>
        <div>
          <Button go onClick={onAdd}>
            Add a session
          </Button>
        </div>
      </Card>
    )

  const searched = words.trim() && found
  const shown = searched ? found.items : whole ? items : items.slice(0, AT_FIRST)
  const times = new Map<string, number>()
  for (const s of items) times.set(sessionName(s), (times.get(sessionName(s)) ?? 0) + 1)
  return (
    <div ref={root} className="contents">
      <input
        type="search"
        className="desk-field"
        aria-label="Search sessions, people or places"
        placeholder="Search sessions, people or places"
        value={words}
        onChange={(e) => setWords(e.target.value)}
      />
      {shown === 'unread' ? (
        <Card>
          <Status tone="warn">Your sessions couldn&apos;t be searched just now</Status>
        </Card>
      ) : shown.length > 0 ? (
        <Card>
          <Rows
            rows={shown.map((s) => ({
              id: s.id,
              ...said(s, when(s, times.get(sessionName(s))! > 1)),
              onOpen: () => onOpen(s.id),
            }))}
          />
          {!searched && shown.length < items.length && (
            <div>
              <Button onClick={() => setWhole(true)}>Show all {items.length} sessions</Button>
            </div>
          )}
        </Card>
      ) : null}
      <p role="status" className="desk-quiet">
        {shown !== 'unread' && shown.length === 0 && 'No session mentions that. Try a shorter word.'}
      </p>
    </div>
  )
}

/** A row's words. What was found in a session is long, so it goes last and
 *  the day beside the title. */
function said(s: ChronicleSummary, day: string) {
  const under = s.found ? [s.title, day].filter(Boolean).join(' · ') : s.title
  return {
    text: (
      <span data-saved-session={s.id}>
        {sessionName(s)}
        {under && <span className="desk-quiet block">{under}</span>}
        {s.found && <span className="desk-quiet block">{s.found}</span>}
      </span>
    ),
    note: s.found ? undefined : day,
  }
}

/** The day it was played, or else saved. Two of the same session are told
 *  apart by when each was saved. */
function when(s: ChronicleSummary, twice: boolean): string {
  if (twice) return `Saved ${new Date(s.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
  return sessionDay(s)
}
