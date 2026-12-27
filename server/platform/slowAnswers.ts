// How long the server waits for an AI to answer.
//
// Node gives up on a request that has sent nothing back for five minutes. A
// model on this computer, or a large one thinking through a long session, can
// be silent for longer and still be working: giving up threw its answer away,
// paid for, and asked again, only to give up again. Calls that need a shorter
// limit set their own.

import { Agent, EnvHttpProxyAgent, setGlobalDispatcher } from 'undici'
import { LONGEST_ANSWER_MS } from '../../shared/engine/providers/constants.js'

/** Every `fetch` the server makes from here on waits this long, the AI clients' included.
 *  A minute more than theirs, so theirs, in plainer words, is the one a person reads. */
export function waitForSlowAnswers(limitMs = LONGEST_ANSWER_MS + 60_000): void {
  const limits = { headersTimeout: limitMs, bodyTimeout: limitMs }
  // Someone who told Node to use their proxy keeps it.
  setGlobalDispatcher(process.env.NODE_USE_ENV_PROXY === '1' ? new EnvHttpProxyAgent(limits) : new Agent(limits))
}
