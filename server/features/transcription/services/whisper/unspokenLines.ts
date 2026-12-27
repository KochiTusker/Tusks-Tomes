// Leaves out lines a cloud speech model wrote where nobody spoke.
//
// Given a breath, a cough or a mouse click, Whisper often writes a stock
// phrase ("Thank you.", "Bye"). The local engine rarely does, because it looks
// for a voice first; a cloud engine is sent whatever was loud enough. So a
// line that is short, or that the model itself scores as no speech, is checked
// with the same speech finder, on this computer (scripts/whisper/speech_check.py).
// How sure the finder has to be is set in openrouterFormat.ts, with what it
// was measured on.
//
// A line is never lost to a fault here: when the check can't run, every line
// is kept.

import { spawn } from 'node:child_process'
import path from 'node:path'
import { repoRoot } from '../../../../platform/repoRoot.js'
import { pythonBin } from './bootstrap.js'
import type { Segment } from './invoke.js'
import type { DoubtedLine } from './openrouterFormat.js'

/** Loading the finder takes about a second, a piece a few milliseconds. */
const CHECK_TIMEOUT_MS = 5 * 60_000

type Piece = { file: string }
type Answer = { segments: Segment[]; doubted?: DoubtedLine[] }

/** Ask the speech finder about each span of each piece. */
export function voiceIn(
  pieces: Array<{ path: string; spans: Array<[number, number]> }>,
  signal?: AbortSignal,
): Promise<number[][]> {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin(), [path.join(repoRoot(), 'scripts', 'whisper', 'speech_check.py')], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      timeout: CHECK_TIMEOUT_MS,
      signal,
    })
    let out = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (text: string) => (out += text))
    child.stdin.on('error', () => undefined)
    child.on('error', reject)
    child.on('close', (code) => {
      try {
        const answer = JSON.parse(out) as { kind: string; speech?: number[][]; error?: string }
        if (answer.kind === 'result' && answer.speech?.length === pieces.length) resolve(answer.speech)
        else reject(new Error(answer.error ?? 'an answer that does not fit the question'))
      } catch {
        reject(new Error(`the speech check stopped (code ${code})`))
      }
    })
    // stdin stays open: the check ends when this process does.
    child.stdin.write(`${JSON.stringify({ pieces })}\n`)
  })
}

/** The answers without the lines that nobody said. */
export async function withoutUnspokenLines<A extends Answer>(
  pieces: Piece[],
  answers: A[],
  signal?: AbortSignal,
  ask: typeof voiceIn = voiceIn,
): Promise<A[]> {
  const asked = answers.flatMap((answer, i) => (answer.doubted?.length ? [{ i, doubted: answer.doubted }] : []))
  if (asked.length === 0) return answers
  let voice: number[][]
  try {
    voice = await ask(
      asked.map(({ i, doubted }) => ({ path: pieces[i].file, spans: doubted.map((d) => [d.startMs, d.endMs]) })),
      signal,
    )
  } catch (err) {
    if (signal?.aborted) throw new Error('Aborted')
    console.warn(`[invoke] Lines the speech model doubted were kept, because they could not be checked: ${(err as Error).message}`)
    return answers
  }
  const kept = [...answers]
  let left = 0
  asked.forEach(({ i, doubted }, n) => {
    const unspoken = new Set(doubted.filter((d, k) => voice[n][k] < d.noVoiceBelow).map((d) => d.segment))
    left += unspoken.size
    kept[i] = { ...answers[i], segments: answers[i].segments.filter((s) => !unspoken.has(s)) }
  })
  if (left > 0) console.log(`[invoke] Left out ${left} line${left === 1 ? '' : 's'} written where nobody was speaking (a breath, a click or noise).`)
  return kept
}
