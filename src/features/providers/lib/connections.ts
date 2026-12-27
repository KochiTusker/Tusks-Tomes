// Connection probes — one shape for "is this thing reachable, and if not,
// what does the user do about it?".
//
// Every probe answers with the same four fields so one row component can
// render all of them. Probes only wrap detection that already exists
// (the CLI status endpoints, the local-runner detector, the whisper.cpp
// status route); none of them invents a new source of truth.

import type { CliStatus } from './useCliStatus'
import { apiJson } from '@shared/engine/platform/apiClient'
import { detectLocalBackends } from './localLLM'

export type ConnectionState =
  /** Present and usable right now. */
  | 'connected'
  /** Present but needs one more step (e.g. installed, not signed in). */
  | 'attention'
  /** This install cannot run it, whatever the user does. */
  | 'unavailable'
  /** Not found — the row shows how to get it. */
  | 'absent'
  /** The check itself could not run. Distinct from 'absent' on purpose:
   *  claiming a working CLI is missing is worse than admitting we could
   *  not look, and it sent a real user hunting for a problem that was
   *  never on their machine. */
  | 'unknown'

export type ConnectionProbeResult = {
  state: ConnectionState
  /** One line of live detail: version, count, path — the specific truth. */
  detail: string
  /** Shown when state !== 'connected': the next step, as an instruction. */
  remedy?: string
}

function getJson<T>(url: string): Promise<T> {
  return apiJson<T>(url, { errorMode: 'json' })
}

/** Claude Code and Codex answer the same way: signed in, or press Sign in. */
async function probeCli(api: string, tool: string, install: string): Promise<ConnectionProbeResult> {
  const s = await getJson<CliStatus>(`${api}/status`)
  if (s.probeFailed) {
    return {
      state: 'unknown',
      detail: `Could not check for ${tool} — ${s.probeFailed}.`,
      remedy: 'This says nothing about whether it is installed. Try the refresh arrow.',
    }
  }
  const signIn = `Open this row and press Sign in to ${tool}.`
  if (!s.installed && s.installsOnSignIn) return { state: 'attention', detail: 'Not signed in.', remedy: signIn }
  if (!s.installed) {
    return {
      state: 'absent',
      detail: `${tool} was not found on this computer.`,
      remedy: `${install}, then open this row and press Sign in.`,
    }
  }
  const version = s.version ?? 'installed'
  if (!s.authenticated) return { state: 'attention', detail: `${version}, not signed in.`, remedy: signIn }
  return { state: 'connected', detail: `${version}, signed in.` }
}

export const probeClaudeCode = () => probeCli('/api/claude-code', 'Claude Code', 'Install it from docs.claude.com')
export const probeCodex = () => probeCli('/api/codex', 'Codex', 'Install it (npm install -g @openai/codex)')

export async function probeLocalRunners(): Promise<ConnectionProbeResult> {
  const backends = await detectLocalBackends()
  const up = backends.filter((b) => b.reachable)
  if (up.length === 0) {
    return {
      state: 'absent',
      detail: 'No runner answered on the usual ports.',
      remedy: 'Start Ollama, LM Studio or Unsloth Studio, then check again.',
    }
  }
  const names = up.map((b) => b.name).join(', ')
  const models = up.reduce((n, b) => n + (b.models?.length ?? 0), 0)
  return {
    state: 'connected',
    detail: `${names} — ${models} model${models === 1 ? '' : 's'} available.`,
  }
}

type WhisperCppStatus = {
  configured: boolean
  binaryOk?: boolean
  modelOk?: boolean
  summary?: string
  unavailable?: boolean
}

export async function probeWhisperCpp(): Promise<ConnectionProbeResult> {
  const s = await getJson<WhisperCppStatus>('/api/whisper-cpp/status')
  if (s.unavailable) {
    return { state: 'unavailable', detail: s.summary ?? 'This install cannot run it.' }
  }
  if (!s.configured) {
    return {
      state: 'absent',
      detail: 'Not set up — no binary or model paths saved yet.',
      remedy: 'Point the panel at your whisper.cpp build and a model file.',
    }
  }
  if (s.binaryOk === false || s.modelOk === false) {
    return {
      state: 'attention',
      detail: s.summary ?? 'A saved path no longer resolves.',
      remedy: 'Fix the binary or model path below.',
    }
  }
  return { state: 'connected', detail: s.summary ?? 'Binary and model verified.' }
}
