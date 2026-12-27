// What the user's whisper.cpp build can do: the saved paths and a probe of the
// binary and model. The routes are in routes/whisperCpp.ts, which explains why
// Tomes bridges to a build the user installed instead of shipping one.

import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { configDir, readJson } from '../../../../platform/appData.js'
import { parseBackends, type WhisperCppBackends } from './whisperCppFormat.js'

export type WhisperCppConfig = {
  /** Absolute path to the whisper-cli / main executable. */
  binaryPath: string
  /** Absolute path to a GGML/GGUF model file. */
  modelPath: string
}

export type WhisperCppStatus = {
  configured: boolean
  binaryPath: string | null
  modelPath: string | null
  /** Did the binary run and report a version? */
  binaryOk: boolean
  version: string | null
  /** Does the model file exist and look plausible? */
  modelOk: boolean
  modelSizeMb: number | null
  backends: WhisperCppBackends | null
  /** Plain-language summary for the UI. */
  summary: string
  error?: string
}

export function whisperCppConfigPath(): string {
  return path.join(configDir(), 'whisper-cpp.json')
}

export async function readWhisperCppConfig(): Promise<WhisperCppConfig> {
  const cfg = await readJson<Partial<WhisperCppConfig>>(whisperCppConfigPath(), {})
  return {
    binaryPath: typeof cfg.binaryPath === 'string' ? cfg.binaryPath : '',
    modelPath: typeof cfg.modelPath === 'string' ? cfg.modelPath : '',
  }
}

/** Model files smaller than this are almost certainly a Git-LFS pointer or a
 *  truncated download rather than real weights — the tiny model is ~75 MB. */
const MIN_MODEL_BYTES = 20 * 1024 * 1024

/**
 * Run the binary to learn its version and, crucially, which backends it was
 * compiled with.
 *
 * whisper.cpp prints its `system_info:` line to stderr on a normal run. There
 * is no dedicated "print capabilities" flag, so we invoke `--help`, which is
 * cheap, touches no audio, and on current builds still emits the banner. If it
 * doesn't, we fall back to reporting "unknown" rather than guessing.
 */
function probeBinary(binaryPath: string): Promise<{ ok: boolean; version: string | null; systeminfo: string; error?: string }> {
  return new Promise((resolve) => {
    let child
    try {
      // shell:false and an absolute path: the binary location is user-supplied
      // config, so it must never be concatenated into a shell string.
      child = spawn(binaryPath, ['--help'], {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        // Neutral cwd — same rule as the Codex/Claude Code providers. A
        // transcription binary has no business resolving relative paths
        // against the project tree.
        cwd: os.tmpdir(),
      })
    } catch (err) {
      return resolve({ ok: false, version: null, systeminfo: '', error: (err as Error).message })
    }
    let out = ''
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
      resolve({ ok: false, version: null, systeminfo: '', error: 'timed out after 8s' })
    }, 8_000)
    child.stdout?.on('data', (b: Buffer) => (out += b.toString('utf8')))
    child.stderr?.on('data', (b: Buffer) => (out += b.toString('utf8')))
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, version: null, systeminfo: '', error: err.message })
    })
    child.on('close', () => {
      clearTimeout(timer)
      const systeminfo = out.split(/\r?\n/).find((l) => /system_info|WHISPER\s*:/i.test(l)) ?? ''
      const version = out.match(/whisper\.cpp[^\n]*?v?(\d+\.\d+\.\d+)/i)?.[1] ?? null
      // `--help` exits non-zero on some builds; presence of usage text is the
      // real signal that we ran a whisper.cpp binary.
      const looksRight = /whisper/i.test(out) && /usage|--model|-m\b/i.test(out)
      resolve({ ok: looksRight, version, systeminfo })
    })
  })
}

function summarise(s: Omit<WhisperCppStatus, 'summary'>): string {
  if (!s.configured) return 'Not set up yet — point this at your whisper.cpp binary and a model file.'
  if (!s.binaryOk) return `That binary didn't run. ${s.error ?? 'Check the path is correct and the file is executable.'}`
  if (!s.modelOk) return 'The binary works, but the model file is missing or too small to be real weights.'
  const b = s.backends
  if (!b) return 'Ready. Could not determine which backends this build has.'
  if (b.cpuOnly) {
    return (
      'Ready, but this is a CPU-only build — it will not use your graphics card. ' +
      'Official whisper.cpp releases are built without a GPU backend; you need one ' +
      'compiled with Vulkan (or CUDA/Metal) for acceleration.'
    )
  }
  const active = [
    b.vulkan && 'Vulkan',
    b.cuda && 'CUDA',
    b.metal && 'Metal',
    b.coreml && 'CoreML',
    b.openvino && 'OpenVINO',
  ].filter(Boolean)
  return `Ready, with GPU acceleration via ${active.join(' + ')}.`
}

export async function whisperCppStatus(): Promise<WhisperCppStatus> {
  const cfg = await readWhisperCppConfig()
  const configured = Boolean(cfg.binaryPath && cfg.modelPath)
  const base: Omit<WhisperCppStatus, 'summary'> = {
    configured,
    binaryPath: cfg.binaryPath || null,
    modelPath: cfg.modelPath || null,
    binaryOk: false,
    version: null,
    modelOk: false,
    modelSizeMb: null,
    backends: null,
  }
  if (!configured) return { ...base, summary: summarise(base) }

  const probe = await probeBinary(cfg.binaryPath)
  base.binaryOk = probe.ok
  base.version = probe.version
  base.backends = probe.ok ? parseBackends(probe.systeminfo) : null
  if (probe.error) base.error = probe.error

  try {
    const stat = await fs.stat(cfg.modelPath)
    base.modelSizeMb = Math.round(stat.size / (1024 * 1024))
    base.modelOk = stat.isFile() && stat.size >= MIN_MODEL_BYTES
  } catch {
    base.modelOk = false
  }

  return { ...base, summary: summarise(base) }
}
