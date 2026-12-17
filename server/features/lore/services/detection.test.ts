import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import {
  LORE_MARKER_FILENAME,
  LORE_MARKER_VERSION,
  chooseLoreFolder,
  clearChosenLoreFolder,
  detectLore,
  previewLoreChoice,
} from './detection'
import { loreLocationFile, readChosenLorePath } from '../../../platform/loreRoot'

// The chosen lore location is stored in the config directory. Point that at
// a temp dir so a test never reads or writes the developer's own choice.
const cfg = vi.hoisted(() => ({ dir: '' }))
vi.mock('../../../platform/appData.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../platform/appData')>()
  return { ...actual, configDir: () => cfg.dir }
})

// Tests build a fresh temp parent containing a fake repo root and
// (optionally) an older install's lore folder beside it. `repoRoot` anchors
// that one-time adoption at the temp tree, never the real checkout.

let WORK: string
let REPO: string

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'lore-test-'))
  REPO = path.join(WORK, 'Tusks-Tomes')
  await fs.mkdir(REPO, { recursive: true })
  cfg.dir = path.join(WORK, 'config')
  await fs.mkdir(cfg.dir, { recursive: true })
  // Mute console.warn / console.error during tests since detectLore /
  // createLoreFolder don't log, but be defensive in case future helpers do.
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
  delete process.env.TUSKS_LORE_DIR
  vi.restoreAllMocks()
  await fs.rm(WORK, { recursive: true, force: true })
})

describe('detectLore', () => {
  it('returns found=false with helpful notes when nothing is detected', async () => {
    const status = await detectLore({ repoRoot: REPO })
    expect(status.found).toBe(false)
    expect(status.source).toBe('none')
    expect(status.notes?.length).toBeGreaterThan(0)
  })

  it('finds a folder pointed at by TUSKS_LORE_DIR when it has a valid marker', async () => {
    const target = path.join(WORK, 'custom-lore')
    await fs.mkdir(path.join(target, 'Sessions'), { recursive: true })
    await fs.writeFile(
      path.join(target, LORE_MARKER_FILENAME),
      JSON.stringify({ version: LORE_MARKER_VERSION, createdAt: new Date().toISOString() }),
    )
    process.env.TUSKS_LORE_DIR = target

    const status = await detectLore({ repoRoot: REPO })
    expect(status.found).toBe(true)
    expect(status.source).toBe('env')
    expect(status.loreRoot).toBe(target)
    expect(status.sessionsDir).toBe(path.join(target, 'Sessions'))
  })

  // Before: an env folder without the marker was passed over, and the user
  // had to press "Create Tusk's Lore". After: naming the folder is the
  // choice (the Docker image's mount), so Tomes sets it up, adding only its
  // own files.
  it('sets up a folder TUSKS_LORE_DIR names when it has no marker yet', async () => {
    const target = path.join(WORK, 'mounted lore')
    await fs.mkdir(target, { recursive: true })
    await fs.writeFile(path.join(target, 'World.md'), '# World')
    process.env.TUSKS_LORE_DIR = target

    const status = await detectLore({ repoRoot: REPO })
    expect(status).toMatchObject({ found: true, source: 'env', loreRoot: target })
    expect(JSON.parse(await fs.readFile(path.join(target, LORE_MARKER_FILENAME), 'utf8')).version).toBe(
      LORE_MARKER_VERSION,
    )
    await expect(fs.access(path.join(target, 'Sessions'))).resolves.toBeUndefined()
    expect(await fs.readFile(path.join(target, 'World.md'), 'utf8')).toBe('# World')
  })

  it('reports a TUSKS_LORE_DIR folder it cannot set up, rather than failing', async () => {
    const target = path.join(WORK, 'read-only mount')
    await fs.mkdir(target, { recursive: true })
    // A file where Sessions/ must go makes setting the folder up fail, as a
    // read-only or foreign-owned mount does.
    await fs.writeFile(path.join(target, 'Sessions'), 'not a folder')
    process.env.TUSKS_LORE_DIR = target

    const status = await detectLore({ repoRoot: REPO })
    expect(status).toMatchObject({ found: false, source: 'none' })
    expect(status.notes?.some((n) => n.includes("can't write there"))).toBe(true)
  })

  it('never creates a folder TUSKS_LORE_DIR names that does not exist', async () => {
    const target = path.join(WORK, 'missing')
    process.env.TUSKS_LORE_DIR = target

    const status = await detectLore({ repoRoot: REPO })
    expect(status.found).toBe(false)
    expect(status.notes?.some((n) => n.includes("doesn't exist"))).toBe(true)
    await expect(fs.access(target)).rejects.toThrow()
  })

  it('counts existing .docx files in Sessions/ recursively', async () => {
    const target = path.join(WORK, 'lore-with-sessions')
    const campaignDir = path.join(target, 'Sessions', 'Krome')
    await fs.mkdir(campaignDir, { recursive: true })
    await fs.writeFile(
      path.join(target, LORE_MARKER_FILENAME),
      JSON.stringify({ version: LORE_MARKER_VERSION, createdAt: new Date().toISOString() }),
    )
    await fs.writeFile(path.join(campaignDir, 'Session-01-full.docx'), 'pretend docx')
    await fs.writeFile(path.join(campaignDir, 'Session-02-condensed.docx'), 'pretend docx')
    await fs.writeFile(path.join(campaignDir, 'notes.txt'), 'should be ignored')
    process.env.TUSKS_LORE_DIR = target

    const status = await detectLore({ repoRoot: REPO })
    expect(status.found).toBe(true)
    expect(status.sessionsCount).toBe(2)
  })
})

describe('an older install whose lore folder sits beside it', () => {
  async function sibling(name = 'Tusks-Lore'): Promise<string> {
    const dir = path.join(WORK, name)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(
      path.join(dir, LORE_MARKER_FILENAME),
      JSON.stringify({ version: LORE_MARKER_VERSION, createdAt: '' }),
    )
    return dir
  }

  it('keeps its folder: adopted once as the chosen one', async () => {
    const dir = await sibling()
    expect(await detectLore({ repoRoot: REPO })).toMatchObject({ found: true, loreRoot: dir, source: 'chosen' })
    expect(await readChosenLorePath()).toBe(dir)
  })

  it('adopts the lower-case spelling too', async () => {
    const dir = await sibling('tusks-lore')
    expect(await detectLore({ repoRoot: REPO })).toMatchObject({ loreRoot: dir, source: 'chosen' })
  })

  it('never adopts it behind a TUSKS_LORE_DIR that names a missing folder', async () => {
    await sibling()
    process.env.TUSKS_LORE_DIR = path.join(WORK, 'missing')
    expect(await detectLore({ repoRoot: REPO })).toMatchObject({ found: false, source: 'none' })
    await expect(fs.access(loreLocationFile())).rejects.toThrow()
  })

  it('never adopts a folder named like one that has no marker', async () => {
    await fs.mkdir(path.join(WORK, 'Tusks-Lore'), { recursive: true })
    expect(await detectLore({ repoRoot: REPO })).toMatchObject({ found: false, source: 'none' })
    await expect(fs.access(loreLocationFile())).rejects.toThrow()
  })

  it('never adopts it once a choice has been made, or forgotten', async () => {
    await sibling()
    const drive = path.join(WORK, 'Drive')
    await fs.mkdir(drive, { recursive: true })
    expect((await chooseLoreFolder(drive)).ok).toBe(true)
    expect(await detectLore({ repoRoot: REPO })).toMatchObject({ loreRoot: drive, source: 'chosen' })

    await clearChosenLoreFolder()
    expect(await detectLore({ repoRoot: REPO })).toMatchObject({ found: false, source: 'none' })
  })
})

describe('choosing the lore folder', () => {
  async function markLore(dir: string): Promise<void> {
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(
      path.join(dir, LORE_MARKER_FILENAME),
      JSON.stringify({ version: LORE_MARKER_VERSION, createdAt: '' }),
    )
  }

  it('uses a folder that already is a lore folder', async () => {
    const lore = path.join(WORK, 'Drive', 'Campaign Lore')
    await markLore(lore)
    expect(await previewLoreChoice(lore)).toEqual({ ok: true, action: 'use', target: lore })
  })

  // Before: picking a plain folder made a Tusks-Lore folder inside it, and
  // picking the parent of one used the child. After: the folder picked is
  // the folder, whatever its name.
  it('sets up the folder picked itself, whatever it is called', async () => {
    const drivePath = path.join(WORK, 'Drive', 'Campaign Lore')
    await fs.mkdir(drivePath, { recursive: true })
    expect(await previewLoreChoice(drivePath)).toEqual({ ok: true, action: 'create', target: drivePath })
  })

  it('does not reach into a Tusks-Lore folder inside the one picked', async () => {
    const drivePath = path.join(WORK, 'Drive')
    await markLore(path.join(drivePath, 'Tusks-Lore'))
    expect(await previewLoreChoice(drivePath)).toEqual({ ok: true, action: 'create', target: drivePath })
  })

  it('refuses a relative path, a missing folder and a file', async () => {
    const file = path.join(WORK, 'note.txt')
    await fs.writeFile(file, 'x')
    for (const bad of ['', 'relative/folder', path.join(WORK, 'missing'), file, 42]) {
      const preview = await previewLoreChoice(bad)
      expect(preview.ok).toBe(false)
    }
  })

  it('sets up, remembers and leaves what was already in the folder alone', async () => {
    const drivePath = path.join(WORK, 'Drive')
    await fs.mkdir(path.join(drivePath, 'Notes'), { recursive: true })
    await fs.writeFile(path.join(drivePath, 'Notes', 'Kings.md'), '# Kings')

    const chosen = await chooseLoreFolder(drivePath)
    expect(chosen).toMatchObject({ ok: true, action: 'create' })
    await expect(fs.access(path.join(drivePath, LORE_MARKER_FILENAME))).resolves.toBeUndefined()
    await expect(fs.access(path.join(drivePath, 'Sessions'))).resolves.toBeUndefined()
    await expect(fs.access(path.join(drivePath, 'Tusks-Lore'))).rejects.toThrow()
    expect(await fs.readFile(path.join(drivePath, 'Notes', 'Kings.md'), 'utf8')).toBe('# Kings')

    const status = await detectLore({ repoRoot: REPO })
    expect(status).toMatchObject({ found: true, loreRoot: drivePath, source: 'chosen' })
    expect(status.transcriptsDir).toBe(path.join(drivePath, 'Transcripts'))

    // A second choice of the same folder uses it, and keeps its marker.
    const marker = await fs.readFile(path.join(drivePath, LORE_MARKER_FILENAME), 'utf8')
    expect(await chooseLoreFolder(drivePath)).toMatchObject({ ok: true, action: 'use' })
    expect(await fs.readFile(path.join(drivePath, LORE_MARKER_FILENAME), 'utf8')).toBe(marker)
  })

  it('does not fall back to an older install\'s folder when the chosen one is unreachable', async () => {
    await markLore(path.join(WORK, 'Tusks-Lore'))
    const drivePath = path.join(WORK, 'Drive')
    await fs.mkdir(drivePath, { recursive: true })
    expect((await chooseLoreFolder(drivePath)).ok).toBe(true)
    await fs.rm(path.join(WORK, 'Drive'), { recursive: true, force: true })
    expect(await detectLore({ repoRoot: REPO })).toMatchObject({ found: false, source: 'none' })
  })

  it('says why a chosen folder that has gone away was passed over', async () => {
    const drivePath = path.join(WORK, 'Drive')
    await fs.mkdir(drivePath, { recursive: true })
    expect((await chooseLoreFolder(drivePath)).ok).toBe(true)
    await fs.rm(path.join(WORK, 'Drive'), { recursive: true, force: true })

    const status = await detectLore({ repoRoot: REPO })
    expect(status.found).toBe(false)
    expect(status.notes?.some((n) => n.includes("can't be reached"))).toBe(true)
  })
})
