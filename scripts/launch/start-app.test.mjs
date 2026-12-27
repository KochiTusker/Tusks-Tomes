import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { BUILD_OUTPUTS, BUILD_STAMP, buildNeeded } from './start-app.mjs'

let root

function write(rel, at) {
  const full = path.join(root, rel)
  mkdirSync(path.dirname(full), { recursive: true })
  writeFileSync(full, 'x')
  if (at !== undefined) utimesSync(full, at, at)
}

/** A checkout with a source file and a complete build, the build newer. */
function builtCheckout() {
  write('src/main.tsx', 1000)
  write('package-lock.json', 1000)
  for (const out of BUILD_OUTPUTS) write(out, 2000)
  write(BUILD_STAMP, 2000)
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'tt-start-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('buildNeeded', () => {
  it('builds a fresh checkout', async () => {
    write('src/main.tsx', 1000)
    expect(await buildNeeded(root)).toMatch(/missing/)
  })

  it('skips the build when nothing changed since it was made', async () => {
    builtCheckout()
    expect(await buildNeeded(root)).toBeNull()
  })

  it('rebuilds after a pull changes the code', async () => {
    builtCheckout()
    write('server/features/x/y.ts', 3000)
    expect(await buildNeeded(root)).toMatch(/changed/)
  })

  it('rebuilds after the lockfile or an .env file changes', async () => {
    builtCheckout()
    write('package-lock.json', 3000)
    expect(await buildNeeded(root)).toMatch(/changed/)
    builtCheckout()
    write('.env.local', 3000)
    expect(await buildNeeded(root)).toMatch(/changed/)
  })

  it('rebuilds when a newer version was unpacked over it with older file dates', async () => {
    builtCheckout()
    writeFileSync(path.join(root, 'package.json'), '{"version":"9.1.0"}')
    utimesSync(path.join(root, 'package.json'), 1000, 1000)
    expect(await buildNeeded(root)).toMatch(/another version/)
    writeFileSync(path.join(root, BUILD_STAMP), '9.1.0\n')
    expect(await buildNeeded(root)).toBeNull()
  })

  it('rebuilds a build that never finished', async () => {
    builtCheckout()
    rmSync(path.join(root, BUILD_STAMP))
    expect(await buildNeeded(root)).toMatch(/no record/)
  })

  it('ignores node_modules and dot-folders inside the inputs', async () => {
    builtCheckout()
    write('src/node_modules/pkg/index.js', 3000)
    write('src/.cache/file', 3000)
    expect(await buildNeeded(root)).toBeNull()
  })
})
