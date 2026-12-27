// Moving a saved session to another campaign from any screen: what it answers
// is told the same way, and nothing is filed over a number that is taken.

import { toast } from 'sonner'
import { emitChronicleLibraryChanged } from '@/features/library'
import type { MoveSessionReply } from '../../../../shared/contracts/campaigns'
import { moveSession } from './campaigns'

export function tellMoved(to: string, { copied, notCopied }: Extract<MoveSessionReply, { ok: true }>): void {
  const missed = notCopied.length
  if (missed) {
    toast.warning(`Moved to ${to}, but ${missed === 1 ? 'one Word file was' : `${missed} Word files were`} not copied: ${notCopied.join(', ')}`, { duration: 20_000 })
  } else {
    toast.success(copied.length ? `Moved to ${to}. Its Word files and transcript were copied, and the old ones left where they are.` : `Moved to ${to}.`)
  }
  emitChronicleLibraryChanged()
}

/** File a saved session under another campaign. When that campaign has a
 *  session of the number already, the user is asked first. */
export async function fileUnder(to: { id: string; name: string }, sessionId: string, sessionNumber: number, keepBoth = false): Promise<void> {
  try {
    const reply = await moveSession(to.id, { sessionId, sessionNumber, keepBoth })
    if (reply.ok) return tellMoved(to.name, reply)
    toast.warning(`${to.name} already has a session ${reply.sessionNumber}. Nothing was changed.`, {
      duration: Infinity,
      action: { label: 'Keep both', onClick: () => void fileUnder(to, sessionId, sessionNumber, true) },
    })
  } catch (err) {
    toast.error((err as Error).message)
  }
}
