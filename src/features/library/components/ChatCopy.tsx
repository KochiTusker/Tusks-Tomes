// A finished session as text for the group chat: what to include, for which
// app, and the messages exactly as they will be pasted.

import { useCallback, useMemo, useState } from 'react'
import { Button, Choice, Fold, Status } from '@/platform/desk'
import { chatMessages, chatParts, type ChatApp, type ChatPart, type ChatSession } from '../lib/chatText'
import { copyText } from '../lib/saveAs'

const APP_NAMES: Record<ChatApp, string> = { whatsapp: 'WhatsApp', discord: 'Discord' }

/** Below the buttons of a session, folded until it is wanted. */
export function ChatCopy({ campaign, sessionNumber, chronicle, extras, condensed }: ChatSession) {
  const session = useMemo(
    () => ({ campaign, sessionNumber, chronicle, extras, condensed }),
    [campaign, sessionNumber, chronicle, extras, condensed],
  )
  const parts = useMemo(() => chatParts(session), [session])
  const [open, setOpen] = useState(false)
  // The fold is the browser's own; its contents are only made while it is open.
  const watch = useCallback((el: HTMLDivElement) => {
    const toggled = (e: Event) => setOpen((e.target as HTMLDetailsElement).open)
    el.addEventListener('toggle', toggled, true)
    return () => el.removeEventListener('toggle', toggled, true)
  }, [])
  if (parts.length === 0) return null
  return (
    <div ref={watch}>
      <Fold title="Copy for WhatsApp or Discord">{open && <Messages session={session} parts={parts} />}</Fold>
    </div>
  )
}

function Messages({ session, parts }: { session: ChatSession; parts: ReturnType<typeof chatParts> }) {
  const [app, setApp] = useState<ChatApp>('whatsapp')
  const [ticked, setTicked] = useState<readonly ChatPart[] | null>(null)
  const picked = useMemo(() => ticked ?? parts.slice(0, 1).map((p) => p.id), [ticked, parts])
  const messages = useMemo(() => chatMessages(session, picked, app), [session, picked, app])
  const [copied, setCopied] = useState<readonly string[]>([])
  const several = messages.length > 1

  return (
    <>
      <fieldset>
        <legend>What to send</legend>
        <div className="flex flex-wrap gap-x-5">
          {parts.map(({ id, label }) => (
            <label key={id} className="flex min-h-11 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="size-5"
                checked={picked.includes(id)}
                onChange={(e) => setTicked(e.target.checked ? [...picked, id] : picked.filter((p) => p !== id))}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <Choice
        label="Where it is going"
        options={[
          ['whatsapp', APP_NAMES.whatsapp],
          ['discord', APP_NAMES.discord],
        ]}
        value={app}
        onChoose={setApp}
      />
      <p role="status" className="text-sm text-muted-foreground">
        {messages.length === 0
          ? 'Tick what to send.'
          : several
            ? `Too long for one ${APP_NAMES[app]} message, so it comes in ${messages.length}. Paste them in order.`
            : `${APP_NAMES[app]} turns the marks around words into bold and italics once it is sent.`}
      </p>
      {messages.map((message, i) => (
        <div key={i} className="w-full space-y-3">
          <pre
            tabIndex={0}
            aria-label={several ? `Message ${i + 1} of ${messages.length}` : 'The message'}
            className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-muted p-3 font-sans text-sm [overflow-wrap:anywhere]"
          >
            {message}
          </pre>
          <div className="flex flex-wrap items-center gap-3">
            <Button go onClick={() => void copyText(message).then((done) => done && setCopied((before) => [...before, message]))}>
              {several ? `Copy ${i + 1} of ${messages.length}` : `Copy for ${APP_NAMES[app]}`}
            </Button>
            {copied.includes(message) && <Status tone="good">Copied</Status>}
          </div>
        </div>
      ))}
    </>
  )
}
