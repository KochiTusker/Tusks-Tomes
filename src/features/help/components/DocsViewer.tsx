import { apiJson } from '@shared/engine/platform/apiClient'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import { Guides, linkedGuide, ReadingPage, showSection, type Guide, type GuideGroup } from '@/platform/desk'
import { wrapH2SectionsInDetails } from '@/features/help/lib/collapsibleMarkdown'
import { renderDocsAlerts } from '@/features/help/lib/docsAlerts'
import { docFileUrl, resolveDocAsset } from '@/features/help/lib/docAssets'

// Restrictive HTML sanitiser configuration. rehype-raw enables raw HTML
// in markdown — required so the collapsible <details>/<summary>/<div>
// wrappers injected by wrapH2SectionsInDetails render as actual DOM
// (and not as escaped text). Without sanitisation a compromised .md
// (e.g. via a hostile update fetch) would execute arbitrary script
// against the user's local Tomes — and that origin can read
// /api/provider-keys. The schema below allows only the tags we
// actually use, blocks event-handler attributes, and uses the upstream
// `defaultSchema` as a known-safe base.
//
// EXPORTED so the regression test (DocsViewer.xss.test.ts) imports the
// REAL schema rather than a copy. A future change here that loosens
// the schema must update the test in lockstep.
export const SAFE_HTML_SCHEMA = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    'details',
    'summary',
  ],
  attributes: {
    ...defaultSchema.attributes,
    details: ['className', 'class', 'open'],
    summary: ['className', 'class'],
    div: ['className', 'class'],
  },
}

const HELP_DOC_EVENT = 'sbts:open-doc'

/** Dispatch helper for other components (AddonsManager, WhisperSettings) that
 *  want to deep-link the Help tab to a specific guide. App.tsx opens Help at
 *  it. */
export function openHelpDoc(slug: string): void {
  window.dispatchEvent(new CustomEvent(HELP_DOC_EVENT, { detail: { slug } }))
}

/** The guide being read, and the heading to open it at. */
export interface OpenGuide {
  slug: string
  section: string | null
}

/** Alerts first: the rewrite emits <div> blocks, and the section wrapper passes
 *  any non-H2 line through untouched. Doing it the other way round would hide
 *  alerts that sit in the preamble. */
const readable = (md: string) => wrapH2SectionsInDetails(renderDocsAlerts(md))

interface Props {
  /** The guide being read, or null for the list. App keeps it, so the
   *  browser's Back button can return to the list. */
  open: OpenGuide | null
  onOpen: (to: OpenGuide | null) => void
  /** Sits beside the list. */
  side?: ReactNode
}

/** The guides, and the one being read. */
export function DocsViewer({ open, onOpen, side }: Props) {
  const [list, setList] = useState<{ groups: GuideGroup[]; developers: Guide[] } | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let left = false
    apiJson<{ groups: GuideGroup[]; developers: Guide[] }>('/api/docs', { errorMode: 'json' })
      .then((read) => !left && setList(read))
      .catch(() => !left && setFailed(true))
    return () => {
      left = true
    }
  }, [])

  const all = list ? [...list.groups.flatMap((group) => group.guides), ...list.developers] : []
  const guide = open && all.find(({ slug }) => slug === open.slug)

  if (failed) {
    return (
      <p role="alert" className="desk-help">
        Couldn't load the guides. Check that Tomes is still running, then open Help again.
      </p>
    )
  }
  if (!list) return <p className="text-sm text-muted-foreground">Loading…</p>
  return (
    <div className="desk-help">
      <div hidden={!!guide}>
        <div className="desk-columns">
          <Guides groups={list.groups} onOpen={({ slug }, section) => onOpen({ slug, section })} />
          {side}
        </div>
      </div>
      {guide && <GuidePage guide={guide} open={open} all={all} onOpen={onOpen} />}
    </div>
  )
}

/** One guide, shown from the part that was asked for. A piece of its own so it
 *  is on the page, and its reading page has gone to the top, before that part
 *  is looked for. */
function GuidePage({ guide, open, all, onOpen }: { guide: Guide; open: OpenGuide; all: readonly Guide[]; onOpen: (to: OpenGuide | null) => void }) {
  const page = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open.section && page.current) showSection(page.current, open.section)
    else window.scrollTo(0, 0)
  }, [open])
  return (
    <div ref={page}>
      <ReadingPage back={{ label: 'All guides', go: () => onOpen(null) }}>
        <Markdown
          remarkPlugins={[remarkGfm]}
          // Order matters: rehypeRaw converts raw HTML in the markdown into
          // the rehype AST first, then rehypeSanitize prunes anything
          // outside the allowlisted schema. Reversing them would let a
          // hostile <script> tag through because sanitize wouldn't see it
          // as an HTML element yet.
          rehypePlugins={[rehypeRaw, [rehypeSanitize, SAFE_HTML_SCHEMA]]}
          // Images are written relative to the markdown file so they also
          // work on GitHub and the docs site; here they are resolved
          // against the file, not the app's URL.
          urlTransform={(url, key, node) => {
            const safe = defaultUrlTransform(url)
            return key === 'src' && node.tagName === 'img' ? resolveDocAsset(guide.path, safe) : safe
          }}
          components={{
            // A link to another guide opens it here. Any other file of the
            // project is on GitHub.
            a: ({ node: _node, href = '', children, ...rest }) => {
              const to = linkedGuide(guide, href, all)
              if (!to) {
                return (
                  <a {...rest} href={docFileUrl(guide.path, href)} target="_blank" rel="noopener noreferrer">
                    {children}
                  </a>
                )
              }
              return (
                <a
                  {...rest}
                  href={href}
                  onClick={(e) => {
                    e.preventDefault()
                    onOpen({ slug: to.guide.slug, section: to.section })
                  }}
                >
                  {children}
                </a>
              )
            },
          }}
        >
          {readable(guide.content)}
        </Markdown>
      </ReadingPage>
    </div>
  )
}
