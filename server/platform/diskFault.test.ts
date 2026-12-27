import { promises as fs } from 'node:fs'
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { faultReply } from './diskFault.js'

const faultOf = (work: Promise<unknown>) => work.then(() => null, (err: unknown) => err)

describe('faultReply', () => {
  it('says what the disk did in plain words, and never the path', async () => {
    const missing = await faultOf(fs.readFile(path.join(os.tmpdir(), 'not-there', 'x.json')))
    expect(faultReply(missing)).toEqual({ error: expect.stringMatching(/^A file or folder Tomes needs is not there\./), code: 'ENOENT' })
    const readOnly = Object.assign(new Error("EROFS: read-only file system, open '/data/x'"), { code: 'EROFS', path: '/data/x' })
    expect(faultReply(readOnly).error).not.toMatch(/EROFS|\/data/)
  })

  it('knows a full disk, which names no file', () => {
    const full = Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', syscall: 'write' })
    expect(faultReply(full).error).toBe('The disk is full. Free some space, then try again.')
  })

  it('leaves every other message alone, also of a program that would not start', async () => {
    expect(faultReply(new Error('boom'))).toEqual({ error: 'boom' })
    const noProgram = await new Promise((resolve) => spawn('/no/such/program').on('error', resolve))
    expect(faultReply(noProgram).error).toContain('spawn')
  })
})
