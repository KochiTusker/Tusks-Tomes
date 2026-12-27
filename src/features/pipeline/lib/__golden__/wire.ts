// Server parity: does the pipeline put the same bytes on the wire when it
// runs on the server (plain Node, no DOM) as it does in the browser?
//
// The goldens answer a narrower question. They fake both SDKs, so they pin
// what the providers ask the SDK for, never what the SDK then sends, and
// they run under jsdom only. This harness keeps the REAL @google/genai and
// openai SDKs and fakes one layer lower, at `fetch`: every request the run
// makes (the cloud APIs and the app's own /api routes) is recorded with its
// method, URL, headers and body, and answered by the same stand-in brain the
// goldens use, so the run takes the same path.
//
// Two test files drive it, one per runtime, and both compare against the
// same committed recording in ./wire/:
//   - serverParity.browser.test.ts: jsdom, with the `web` build of
//     @google/genai the browser bundle ships;
//   - serverParity.node.test.ts: Vitest's node environment, with the `node`
//     build a server import resolves, and an in-memory localStorage (the
//     only browser global the engine needed to run).
// If both pass, the two runtimes sent byte-identical requests. Headers in
// which an SDK describes its own runtime (user agent, OS, platform) are kept
// out of the shared recording and pinned per runtime in each file instead,
// because they are meant to differ and say nothing about the request.
//
// Decision 0009 (engineering/decisions/0009-runs-survive-closing-the-browser.md)
// step 0. Placeholder tokens only.

import { createHash } from 'node:crypto'
import { vi } from 'vitest'
import {
  ALIAS_INDEX_FIXTURE,
  GLOSSARY_FIXTURE,
  PERSONA_FIXTURE,
  SPEAKERS_FIXTURE,
  buildGoldenTranscript,
  createWorld,
  defaultFixtures,
  getRec,
  runFullRun,
  sha,
  standInReply,
  type RunConfig,
  type WorldOptions,
} from './harness'

/** Headers in which an SDK names the runtime it runs on. They differ between
 *  a browser and a server by design; providers read none of them. */
export const RUNTIME_HEADERS = new Set([
  'user-agent',
  'x-goog-api-client',
  'x-stainless-arch',
  'x-stainless-os',
  'x-stainless-runtime',
  'x-stainless-runtime-version',
])

export interface WireCall {
  n: number
  method: string
  url: string
  headers: Record<string, string>
  body: string | null
}

export interface WireRecording {
  calls: WireCall[]
  /** Every value seen for each runtime header, per host. */
  runtimeHeaders: Record<string, Record<string, string[]>>
}

const GEMINI_HOST = 'https://generativelanguage.googleapis.com/'
const OPENROUTER_HOST = 'https://openrouter.ai/'

function realJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

/** Gemini's REST answers, from the stand-in. Mirrors FakeGoogleGenAI. */
function geminiAnswer(url: string, method: string, body: any, cache: Map<string, string>): Response {
  const path = url.slice(GEMINI_HOST.length).split('?')[0]
  if (method === 'POST' && /\/cachedContents$/.test(path)) {
    const rec = getRec()
    const name = `cachedContents/golden-${++rec.cacheCounter}`
    const text = (body?.contents ?? []).flatMap((c: any) => c.parts ?? []).map((p: any) => p.text ?? '').join('')
    cache.set(name, text)
    return realJson({ name, model: body?.model })
  }
  if (method === 'DELETE' && /\/cachedContents\//.test(path)) return realJson({})
  const gen = /\/models\/([^:]+):generateContent$/.exec(path)
  if (method === 'POST' && gen) {
    const prefix = body?.cachedContent ? cache.get(body.cachedContent) ?? '' : ''
    const user = (body?.contents ?? []).flatMap((c: any) => c.parts ?? []).map((p: any) => p.text ?? '').join('')
    const system = (body?.systemInstruction?.parts ?? []).map((p: any) => p.text ?? '').join('')
    const { text } = standInReply('gemini', gen[1], system, prefix, user)
    const promptTokenCount = Math.ceil((prefix.length + user.length) / 4)
    const candidatesTokenCount = Math.ceil(text.length / 4)
    return realJson({
      candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', index: 0 }],
      usageMetadata: {
        promptTokenCount,
        candidatesTokenCount,
        totalTokenCount: promptTokenCount + candidatesTokenCount,
        ...(prefix ? { cachedContentTokenCount: Math.ceil(prefix.length / 4) } : {}),
      },
    })
  }
  return realJson({ error: { code: 404, message: `wire: unhandled ${method} ${path}`, status: 'NOT_FOUND' } }, 404)
}

/** OpenRouter's chat completions answer, from the stand-in. Mirrors FakeOpenAI. */
function openrouterAnswer(body: any): Response {
  const messages: any[] = body?.messages ?? []
  const sys = messages.find((m) => m.role === 'system')
  const sysText: string = !sys
    ? ''
    : typeof sys.content === 'string'
      ? sys.content
      : (sys.content as any[]).map((c) => c.text).join('\n')
  const userMsg = [...messages].reverse().find((m) => m.role === 'user')
  const user = typeof userMsg?.content === 'string' ? userMsg.content : ''
  const { ctx, text } = standInReply('openrouter', String(body?.model), sysText, '', user)
  const prompt = Math.ceil(ctx.full.length / 4)
  const completion = Math.ceil(text.length / 4)
  return realJson({
    id: 'gen-wire',
    object: 'chat.completion',
    model: body?.model,
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: {
      prompt_tokens: prompt,
      completion_tokens: completion,
      total_tokens: prompt + completion,
      cost: Number(((prompt + completion) / 1_000_000).toFixed(6)),
    },
  })
}

async function bodyText(input: unknown, init?: RequestInit): Promise<string | null> {
  if (init?.body !== undefined && init?.body !== null) {
    return typeof init.body === 'string' ? init.body : await new Response(init.body as BodyInit).text()
  }
  if (input instanceof Request) return (await input.clone().text()) || null
  return null
}

/** A Gemini cache is labelled with the time it was made. The fake clock runs on
 *  while a busy machine loads modules, so the label is put back to its start. */
function withStartTime(body: string): string {
  return body.replace(/("displayName":"tusks-tomes:2030-01-01T00:)\d\d:\d\d"/, '$100:00"')
}

/** Wrap the world's /api router: record every request, answer the two
 *  cloud hosts here and hand everything else to the router. */
function wireFetch(inner: typeof fetch, out: WireRecording): typeof fetch {
  const cache = new Map<string, string>()
  return (async (input: unknown, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const raw = new Headers(
      (init?.headers as HeadersInit | undefined) ?? (input instanceof Request ? input.headers : undefined),
    )
    const body = await bodyText(input, init)
    const host = url.startsWith(GEMINI_HOST) ? 'gemini' : url.startsWith(OPENROUTER_HOST) ? 'openrouter' : 'app'
    const headers: Record<string, string> = {}
    raw.forEach((v, k) => {
      if (RUNTIME_HEADERS.has(k)) {
        const seen = ((out.runtimeHeaders[host] ??= {})[k] ??= [])
        if (!seen.includes(v)) seen.push(v)
      } else {
        headers[k] = v
      }
    })
    out.calls.push({ n: out.calls.length + 1, method, url, headers, body: body && withStartTime(body) })

    const parsed = body && /^[[{]/.test(body) ? JSON.parse(body) : undefined
    if (host === 'gemini') return geminiAnswer(url, method, parsed, cache)
    if (host === 'openrouter') return openrouterAnswer(parsed)
    return inner(input as RequestInfo, init)
  }) as typeof fetch
}

const TRANSCRIPT = buildGoldenTranscript()

/** The golden full-run scenarios, unchanged, one per connection. */
export const WIRE_SCENARIOS: Record<string, { world: () => WorldOptions; run: Omit<RunConfig, 'transcript'> }> = {
  'gemini-paid': {
    world: () => {
      const base = defaultFixtures()
      return {
        fixtures: {
          glossary: GLOSSARY_FIXTURE,
          speakers: SPEAKERS_FIXTURE,
          personas: PERSONA_FIXTURE,
          aliasIndex: ALIAS_INDEX_FIXTURE,
          settings: {
            ...base.settings,
            disableThinkingOnGrounding: true,
            phase1AliasHints: true,
            reassembleQuotes: true,
            retrieveVaultKb: true,
            perPhaseThinking: { phase1: false, phase2: false, phase4: true, phase6: true },
            devTestMode: { enabled: true, maxChars: 24000 },
          },
        },
      }
    },
    run: { provider: 'gemini', geminiTier: 'paid' },
  },
  openrouter: {
    world: () => ({ fixtures: { glossary: GLOSSARY_FIXTURE, speakers: SPEAKERS_FIXTURE } }),
    run: { provider: 'openrouter' },
  },
  'claude-code': {
    world: () => ({ fixtures: { glossary: GLOSSARY_FIXTURE, speakers: SPEAKERS_FIXTURE } }),
    run: { provider: 'claudeCode' },
  },
  codex: {
    world: () => ({ fixtures: { glossary: GLOSSARY_FIXTURE } }),
    run: { provider: 'codex' },
  },
  'local-and-gemini': {
    world: () => {
      const base = defaultFixtures()
      return {
        fixtures: {
          glossary: GLOSSARY_FIXTURE,
          routing: {
            ...base.routing,
            perPhase: {
              phase1: { target: 'local', modelId: 'local-model-alpha', baseUrl: 'http://localhost:11434' },
              phase2: { target: 'local', modelId: 'local-model-beta', baseUrl: 'http://localhost:1234' },
            },
          },
        },
      }
    },
    run: { provider: 'gemini', geminiTier: 'paid' },
  },
}

/** Run one scenario through the real SDKs and return what crossed the wire,
 *  plus fingerprints of what the run produced. `runAll` is what drives the
 *  phases: the goldens' own driver, or the real run sequence. */
export async function runWireScenario(name: string, runAll: typeof runFullRun = runFullRun): Promise<{
  recording: WireRecording
  outputs: Record<string, string>
}> {
  const scenario = WIRE_SCENARIOS[name]
  const world = await createWorld(scenario.world())
  const recording: WireRecording = { calls: [], runtimeHeaders: {} }
  vi.stubGlobal('fetch', wireFetch(globalThis.fetch, recording))
  const run = await runAll(world, { ...scenario.run, transcript: TRANSCRIPT } as RunConfig)
  const outputs = {
    grounded: sha(run.grounded),
    questions: sha(JSON.stringify(run.questions)),
    chronicle: sha(run.chronicle),
    polished: sha(run.polished),
    extras: sha(JSON.stringify(run.extras)),
    condensed: sha(JSON.stringify(run.condensed)),
    events: sha(JSON.stringify(run.events)),
  }
  return { recording, outputs }
}

/** The runtime headers with the machine taken out: versions become <v> and
 *  OS and CPU names <os> and <arch>, so the per-runtime snapshot holds on
 *  any machine and Node release while still showing which build ran
 *  (`gl-node/web` against `gl-node/<v>`, `browser:` against `node`). */
export function runtimeHeaderShape(rec: WireRecording): Record<string, Record<string, string[]>> {
  const out: Record<string, Record<string, string[]>> = {}
  for (const [host, headers] of Object.entries(rec.runtimeHeaders)) {
    for (const [name, values] of Object.entries(headers)) {
      const shaped = values.map((v) =>
        name === 'x-stainless-os' ? '<os>' : name === 'x-stainless-arch' ? '<arch>' : v.replace(/v?\d+(\.\d+)+/g, '<v>'),
      )
      ;(out[host] ??= {})[name] = [...new Set(shaped)]
    }
  }
  return out
}

/** The shared recording both runtimes must match, byte for byte. A body is
 *  kept as its length, its SHA-256 and its first line: enough to prove two
 *  runtimes sent the same bytes and to see which request moved, without
 *  committing every prompt a second time (the pipeline goldens hold them in
 *  full). */
export function sharedRecording(result: Awaited<ReturnType<typeof runWireScenario>>): string {
  const calls = result.recording.calls.map((c) => ({
    ...c,
    body:
      c.body === null
        ? null
        : { bytes: Buffer.byteLength(c.body), sha256: createHash('sha256').update(c.body).digest('hex'), start: c.body.slice(0, 120) },
  }))
  return `${JSON.stringify({ outputs: result.outputs, calls }, null, 2)}\n`
}
