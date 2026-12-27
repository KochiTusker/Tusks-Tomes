import { EventEmitter } from 'node:events'
import { describe, it, expect, vi } from 'vitest'

const spawnMock = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ spawn: spawnMock }))

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { anyFileExists, cliFailureReply, createStatusCache, ensureSandboxDir, probeCliVersion, runCli, stopCli, stopEveryCli, stripEnvKeys, type CliChild } from './cliSubscription.js'

describe('stripEnvKeys', () => {
  it('removes the named variables whatever their case and keeps the rest', () => {
    const out = stripEnvKeys({ openai_api_key: 'a', OPENAI_BASE_URL: 'b', PATH: 'p', Keep: 'k' }, ['OPENAI_API_KEY', 'OPENAI_BASE_URL'])
    expect(out).toEqual({ PATH: 'p', Keep: 'k' })
  })
})

describe('createStatusCache', () => {
  it('serves a cached value until it expires or is forced', async () => {
    vi.useFakeTimers()
    try {
      const cached = createStatusCache<number>(5000)
      let n = 0
      const compute = async () => ++n
      expect(await cached(false, compute)).toBe(1)
      expect(await cached(false, compute)).toBe(1)
      expect(await cached(true, compute)).toBe(2)
      vi.advanceTimersByTime(5001)
      expect(await cached(false, compute)).toBe(3)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('anyFileExists and ensureSandboxDir', () => {
  it('finds an existing file among missing ones, and creates the sandbox', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cli-'))
    const file = path.join(root, 'creds.json')
    await fs.writeFile(file, '{}')
    expect(await anyFileExists([path.join(root, 'none'), file])).toBe(true)
    expect(await anyFileExists([path.join(root, 'none')])).toBe(false)
    const dir = path.join(root, 'box')
    expect(await ensureSandboxDir(dir)).toBe(dir)
    expect(await ensureSandboxDir(file)).toBeUndefined()
    await fs.rm(root, { recursive: true, force: true })
  })
})

function onPlatform(platform: NodeJS.Platform): () => void {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!
  Object.defineProperty(process, 'platform', { value: platform })
  return () => Object.defineProperty(process, 'platform', original)
}

describe('stopCli', () => {
  const child = () => ({ pid: 4242, kill: vi.fn() }) as unknown as CliChild

  it('ends the whole tree on Windows, where a shell sits in front of the CLI', () => {
    const restore = onPlatform('win32')
    try {
      const killer = new EventEmitter()
      spawnMock.mockReturnValueOnce(killer)
      const cli = child()
      stopCli(cli)
      expect(spawnMock).toHaveBeenLastCalledWith('taskkill', ['/F', '/T', '/PID', '4242'], { stdio: 'ignore' })
      expect(cli.kill).not.toHaveBeenCalled()
      killer.emit('close', 0)
      expect(cli.kill).not.toHaveBeenCalled()
    } finally {
      restore()
    }
  })

  it.each([
    ['is missing', (k: EventEmitter) => void k.emit('error', new Error('spawn taskkill ENOENT'))],
    ['fails', (k: EventEmitter) => void k.emit('close', 0xc0000142)],
    ['cannot be started', null],
  ])('ends at least the process in front when taskkill %s', (_when, happen) => {
    const restore = onPlatform('win32')
    try {
      const killer = new EventEmitter()
      spawnMock.mockImplementationOnce(() => {
        if (!happen) throw new Error('spawn EPERM')
        return killer
      })
      const cli = child()
      stopCli(cli)
      happen?.(killer)
      expect(cli.kill).toHaveBeenCalledOnce()
    } finally {
      restore()
    }
  })

  it('ends the CLI itself elsewhere, or its whole group when it leads one', () => {
    const restore = onPlatform('linux')
    const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
    try {
      const plain = child()
      stopCli(plain)
      expect(plain.kill).toHaveBeenCalledOnce()
      expect(kill).not.toHaveBeenCalled()
      const leader = child()
      stopCli(leader, { ownGroup: true })
      expect(kill).toHaveBeenCalledWith(-4242, 'SIGTERM')
      expect(leader.kill).not.toHaveBeenCalled()
    } finally {
      kill.mockRestore()
      restore()
    }
  })
})

describe('runCli', () => {
  it('fails cleanly when the computer has no file handles left for the pipes', async () => {
    // What Node hands back on EMFILE: a child with no streams, then 'error'.
    spawnMock.mockImplementationOnce(() => {
      const child = new EventEmitter()
      setImmediate(() => child.emit('error', Object.assign(new Error('spawn claude EMFILE'), { code: 'EMFILE' })))
      return child
    })
    const onGone = vi.fn()
    await expect(
      runCli({
        command: 'claude', args: [], label: 'Claude Code', env: {}, prompt: 'chunk one', notFound: 'Not found.',
        sandboxDir: path.join(os.tmpdir(), 'tusks-tomes-claude-sandbox'), onGone, read: () => 'reply',
      }),
    ).rejects.toMatchObject({ kind: 'could_not_start', message: 'Claude Code CLI error: spawn claude EMFILE' })
    expect(onGone).toHaveBeenCalledOnce()
  })
})

describe('a call the server makes for itself', () => {
  /** A CLI that never answers, and goes only when it is ended outright. */
  const deaf = () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: Object.assign(new EventEmitter(), { write: vi.fn(), end: vi.fn() }),
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn((signal?: string) => {
        if (signal === 'SIGKILL') child.emit('close', null, 'SIGKILL')
      }),
    })
    return child
  }
  const call = {
    command: 'claude', args: [], label: 'Claude Code', env: {}, sandboxDir: path.join(os.tmpdir(), 'cli-own-call'),
    prompt: 'x', notFound: '', read: () => 'reply',
  }

  it('gives up on a CLI that never answers, and leaves nothing running or behind', async () => {
    const restore = onPlatform('linux')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const child = deaf()
      spawnMock.mockReset().mockReturnValue(child)
      const onGone = vi.fn()
      const failed = runCli({ ...call, timeoutMs: 1_800_000, quiet: true, onGone }).catch((e) => e)
      await vi.waitFor(() => expect(spawnMock).toHaveBeenCalled())
      await vi.advanceTimersByTimeAsync(1_799_000)
      expect(child.kill).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1_000)
      const err = await failed
      expect(err).toMatchObject({ kind: 'timed_out', message: expect.stringContaining('did not answer within 30 minutes') })
      expect(cliFailureReply(err)).toEqual({ status: 504, body: { error: err.message } })
      expect(child.kill).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(child.kill).toHaveBeenLastCalledWith('SIGKILL')
      expect(onGone).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
      restore()
    }
  })

  it('has no time limit unless one is given', async () => {
    const restore = onPlatform('linux')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const child = deaf()
      spawnMock.mockReset().mockReturnValue(child)
      const reply = runCli({ ...call, quiet: true })
      await vi.waitFor(() => expect(spawnMock).toHaveBeenCalled())
      await vi.advanceTimersByTimeAsync(24 * 3_600_000)
      child.emit('close', 0, null)
      expect(await reply).toBe('reply')
    } finally {
      vi.useRealTimers()
      restore()
    }
  })

  it('is stopped with the server, and one that has ended is left alone', async () => {
    const restore = onPlatform('linux')
    try {
      const [ended, going] = [deaf(), deaf()]
      spawnMock.mockReset().mockReturnValueOnce(ended).mockReturnValueOnce(going)
      const first = runCli({ ...call, quiet: true })
      await vi.waitFor(() => expect(spawnMock).toHaveBeenCalledTimes(1))
      const second = runCli({ ...call, quiet: true })
      await vi.waitFor(() => expect(spawnMock).toHaveBeenCalledTimes(2))
      ended.emit('close', 0, null)
      await first
      const stopped = stopEveryCli()
      expect(ended.kill).not.toHaveBeenCalled()
      expect(going.kill).toHaveBeenCalledOnce()
      going.emit('close', 0, null)
      await Promise.all([second, stopped])
    } finally {
      restore()
    }
  })
})

describe('probeCliVersion', () => {
  function failWith(err: Error) {
    spawnMock.mockImplementationOnce(() => {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: vi.fn() })
      setImmediate(() => child.emit('error', err))
      return child
    })
  }

  it('reads a spawn ENOENT as the command not being installed on Linux and macOS', async () => {
    const restore = onPlatform('linux')
    try {
      failWith(Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }))
      expect(await probeCliVersion('claude', () => null)).toEqual({ kind: 'absent' })
    } finally {
      restore()
    }
  })

  it('keeps a spawn ENOENT as could-not-check on Windows, where it means the shell did not start', async () => {
    const restore = onPlatform('win32')
    try {
      failWith(Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }))
      expect(await probeCliVersion('claude', () => null)).toEqual({ kind: 'unknown', reason: 'spawn claude ENOENT' })
    } finally {
      restore()
    }
  })

  it('keeps any other spawn failure as could-not-check', async () => {
    failWith(Object.assign(new Error('spawn claude EACCES'), { code: 'EACCES' }))
    expect(await probeCliVersion('claude', () => null)).toEqual({
      kind: 'unknown',
      reason: 'spawn claude EACCES',
    })
  })
})
