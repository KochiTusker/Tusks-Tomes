import { describe, expect, it } from 'vitest'
import { joinHostPath } from './hostPath'

describe('joinHostPath', () => {
  it('uses backslashes when the host base contains backslashes', () => {
    expect(joinHostPath('D:\\Tomes\\data\\diagnose', 'latest.md')).toBe('D:\\Tomes\\data\\diagnose\\latest.md')
    expect(joinHostPath('D:\\Tomes\\data\\diagnose\\', 'blocked-chunks', 'phase2.txt')).toBe(
      'D:\\Tomes\\data\\diagnose\\blocked-chunks\\phase2.txt',
    )
  })

  it('uses forward slashes for POSIX and relative host bases', () => {
    expect(joinHostPath('/srv/tomes/data/diagnose/', 'latest.md')).toBe(
      '/srv/tomes/data/diagnose/latest.md',
    )
    expect(joinHostPath('./data/diagnose', 'blocked-chunks', 'phase2.txt')).toBe(
      './data/diagnose/blocked-chunks/phase2.txt',
    )
    expect(joinHostPath('data/diagnose', 'latest.md')).toBe('data/diagnose/latest.md')
  })
})
