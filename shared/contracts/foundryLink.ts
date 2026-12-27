// Sessions that come straight from the dice recorder in Foundry, and the links
// that allow it (/api/foundry). The recorder is a package of its own; its
// tomes-link.js is the other side of this, so change both together.

/** The two addresses a page on another website may call, and only with a link
 *  code or a link's key. The Docker sign-in gate names the same two. */
export const FOUNDRY_LINK_PATH = '/api/foundry/link'
export const FOUNDRY_SESSIONS_PATH = '/api/foundry/sessions'

/** Where the recorder opens Tomes to hand sessions over by hand. */
export const FROM_FOUNDRY_PAGE = '/from-foundry'

/** A Foundry that may add dice files. Its key is stored as a hash only. */
export type FoundryLink = {
  id: string
  /** The exact address Foundry is opened at. */
  origin: string
  linkedAt: string
  lastReceivedAt?: string
}

/** The code to type in Foundry while it is valid. */
export type LinkCode = { code: string; until: number }

export type FoundryLinkState = { links: FoundryLink[]; code: LinkCode | null }

/** waiting: not read yet. done: its dice are saved with a chronicle.
 *  left-out: the user doesn't want it; kept, and can be brought back. */
export type ReceivedState = 'waiting' | 'done' | 'left-out'

/** One session as it arrived. */
export type ReceivedSession = {
  id: string
  /** Foundry's own id for the session. */
  session: string
  origin: string
  receivedAt: string
  /** Names this copy: a later, longer one has another. */
  digest: string
  state: ReceivedState
  /** Nothing in it but rolls made to try something out. */
  test: boolean
}

export type ReceivedSessionFile = ReceivedSession & { csv: string }

/** DELETE /api/foundry/received: the copies the user saw and wants gone. */
export type ClearReceived = { sessions: Pick<ReceivedSession, 'id' | 'digest'>[] }

/** What the recorder is told once a session is safely stored. */
export type SessionReceipt = { session: string; rows: number }
