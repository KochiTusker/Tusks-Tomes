// A folder the user left out is never read again until they say so, whatever is
// done to the notes in between. The whole app on a throw-away computer, through
// the routes the page uses. Three ways round this were found in one night
// (23 Dec 2026), each fixed by itself at first: a new way of changing the notes
// belongs in WAYS, not in a test of its own.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createSandbox, httpRequest, listen, type Sandbox } from '../../../testing/golden/harness.js'
import { cardShown, type FoldersToChoose } from '../../../../shared/contracts/folderChoices.js'

const PORT = 5173
const NOTES: Record<string, string> = {
  'Index.md': 'Start here.\n',
  'People/PC-Alpha.md': 'A traveller.\n',
  'Places/Place-Alpha.md': 'A town.\n',
  'Places/Place-Beta.md': 'A village.\n',
  'Places/Hidden/Vault-Beta.md': 'Nobody knows.\n',
  'Secrets/Vault-Gamma.md': 'Nobody at all.\n',
}
const LEFT_OUT = ['Places/Hidden', 'Secrets']
/** What makes them an Obsidian vault, whose own index names a note without
 *  saying where it is. */
const VAULT = {
  '.obsidian/app.json': '{}',
  '_system/entity-index.json': JSON.stringify([{ name: 'Place-Alpha' }, { name: 'Vault-Gamma', aliases: ['Nobody-Gamma'] }]),
}
let isVault: boolean

let sandbox: Sandbox
let close: () => Promise<void>
let port: number
let notes: string

async function api(method: string, url: string, body?: object) {
  const res = await httpRequest({ port, method, path: url, hostHeader: `127.0.0.1:${PORT}`, json: body })
  return { status: res.status, body: res.json as any }
}

async function boot(): Promise<void> {
  vi.resetModules()
  const { createApiApp } = await import('../../../index.js')
  const { loadAddons } = await import('../../../addons/loader.js')
  const app = createApiApp({ host: '127.0.0.1', port: PORT, lanWritesEnabled: false, bootId: 'folders' })
  await loadAddons(app)
  ;({ port, close } = await listen(app))
}

const restart = async () => {
  await close()
  await boot()
}

async function put(root: string, files: Record<string, string>): Promise<string> {
  for (const [rel, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true })
    await fs.writeFile(path.join(root, rel), text)
  }
  return root
}
const under = (name: string) => path.join(sandbox.root, name)
const choose = async (folder: string) => expect((await api('PUT', '/api/input-folder', { path: folder, replace: true })).status).toBe(200)
const configFile = async (name: string) => path.join((await import('../../../platform/appData.js')).configDir(), name)
const mount = (folder: string, label: string) => Object.assign(process.env, { TUSKS_INPUT_DIR: folder, TUSKS_INPUT_DIR_LABEL: label })
const campaign = async (name: string) => (await api('POST', '/api/campaigns', { name, home: 'own' })).body.id as string
const open = async (id: string | null) => expect((await api('PUT', '/api/campaigns/open', { id })).status).toBe(200)
/** As the page does: with what its card showed, which may be from a while ago. */
const leaveOut = async (skip = LEFT_OUT, card?: FoldersToChoose) =>
  expect((await api('POST', '/api/input-folder/folders', { skip, read: [], ...cardShown(card ?? (await folders())) })).status).toBe(200)

/** The browser reads the folder and sends Tomes a copy. */
async function sendCopy(name: string, files = NOTES): Promise<void> {
  const listed = Object.entries(files).map(([rel, text]) => ({ path: rel, size: text.length, modifiedMs: 1000 }))
  const { uploadId } = (await api('POST', '/api/input-folder/copy/plan', { name, isObsidianVault: isVault, files: listed })).body
  await api('POST', '/api/input-folder/copy/files', { uploadId, files: Object.entries(files).map(([rel, text]) => ({ path: rel, text, modifiedMs: 1000 })) })
  expect((await api('POST', '/api/input-folder/copy/finish', { uploadId, dropMissing: true })).status).toBe(200)
}

async function job(route: string, body: object = {}) {
  expect((await api('POST', `/api/backup${route}`, body)).status).toBe(202)
  return vi.waitFor(async () => {
    const { body: status } = await api('GET', '/api/backup/status')
    expect(status.running).toBeNull()
    return status
  }, 10_000)
}

/** Back up, then bring it back on a computer that has nothing yet. */
async function toNewComputer(): Promise<void> {
  expect((await job('/run')).outcome?.problem).toBeUndefined()
  await close()
  for (const dir of [sandbox.paths.home, sandbox.paths.roaming, sandbox.paths.local]) {
    await fs.rename(dir, `${dir}-old`)
    await fs.mkdir(dir)
  }
  await boot()
  const [{ place, record }] = (await api('GET', '/api/backup/points')).body.points
  const { token } = (await job('/preview', { place, record })).outcome.preview
  expect((await job('/restore', { place, record, token })).outcome?.problem).toBeUndefined()
}

/** Everything the AI could be given of the notes: the text, the names, and the
 *  shape a vault map is asked for with. */
async function given(): Promise<string> {
  const { body: at } = await api('GET', '/api/campaigns/open')
  const its = at.open ? `?campaign=${at.open.id}` : ''
  const answers = await Promise.all(['/api/lore/documents', '/api/lore/index', '/api/lore/cards'].map((url) => api('GET', url + its)))
  return JSON.stringify(answers.map((answer) => answer.body))
}
const folders = async () => (await api('GET', '/api/input-folder/folders')).body as FoldersToChoose

type Way = {
  name: string
  go: () => Promise<void>
  asks?: NonNullable<FoldersToChoose['unsure']>['because']
  /** False when there is no Input folder to ask about. */
  answers?: false
}

const WAYS: Way[] = [
  { name: 'reading the same folder again', go: async () => void (await api('POST', '/api/input-folder/refresh', { replace: true })) },
  {
    name: 'reading it again with notes added, and with most of them gone',
    go: async () => {
      await put(notes, { 'Secrets/Deep/Vault-Delta.md': 'Hush.\n', 'People/New.md': 'New.\n' })
      await api('POST', '/api/input-folder/refresh', { replace: true })
      for (const gone of ['Index.md', 'People', 'Places/Place-Beta.md']) await fs.rm(path.join(notes, gone), { recursive: true })
      await api('POST', '/api/input-folder/refresh', { replace: true })
    },
  },
  {
    name: 'the left-out folder going away and coming back',
    go: async () => {
      await fs.rename(path.join(notes, 'Secrets'), under('away'))
      await api('POST', '/api/input-folder/refresh', { replace: true })
      await leaveOut(['Places/Hidden'])
      await fs.rename(under('away'), path.join(notes, 'Secrets'))
      await api('POST', '/api/input-folder/refresh', { replace: true })
    },
  },
  { name: 'restarting Tomes', go: restart },
  {
    name: 'another folder, and back',
    go: async () => {
      await choose(await put(under('other'), { 'Other.md': 'Others.\n' }))
      await choose(notes)
    },
  },
  {
    name: 'no folder, and back',
    go: async () => {
      await api('PUT', '/api/input-folder', { path: '' })
      await restart()
      await choose(notes)
    },
  },
  {
    name: 'the folder moving, or having another name',
    go: async () => {
      await fs.rename(notes, under('moved'))
      await choose(under('moved'))
    },
  },
  {
    name: 'the folder above it',
    go: async () => {
      await put(under('all/Campaign'), NOTES)
      await choose(under('all'))
    },
  },
  {
    name: 'a folder inside it',
    go: async () => choose(path.join(notes, 'Places')),
  },
  {
    name: 'other notes with a folder of the same name',
    asks: 'left-out-elsewhere',
    go: async () => choose(await put(under('other'), { 'Other.md': 'Others.\n', 'Deep/secrets/Vault-Gamma.md': 'Nobody at all.\n' })),
  },
  { name: 'a copy the browser sends', go: () => sendCopy('notes') },
  {
    name: 'a copy, another copy, and back to the folder in place',
    go: async () => {
      await sendCopy('notes')
      await sendCopy('Other', { 'Other.md': 'Others.\n' })
      await choose(notes)
    },
  },
  {
    name: 'a copy after no folder at all',
    asks: 'left-out-elsewhere',
    go: async () => {
      await api('PUT', '/api/input-folder', { path: '' })
      await sendCopy('notes')
    },
  },
  {
    name: 'starting Tomes with the folder mounted, then with another in its place',
    asks: 'left-out-elsewhere',
    go: async () => {
      mount(notes, 'D:/One')
      await restart()
      await choose(notes)
      await leaveOut()
      mount(notes, 'D:/Two')
      await restart()
    },
  },
  {
    name: 'keeping campaigns apart',
    go: async () => open(await campaign('Campaign-Alpha')).then(() => choose(notes)),
    asks: 'left-out-elsewhere',
  },
  {
    name: 'another campaign, and back',
    go: async () => {
      const [alpha, beta] = [await campaign('Campaign-Alpha'), await campaign('Campaign-Beta')]
      await open(alpha)
      await choose(notes)
      await leaveOut()
      await choose(await put(under('other'), { 'Other.md': 'Others.\n' }))
      await choose(notes)
      await open(beta)
      await open(alpha)
      await restart()
    },
  },
  {
    name: 'the same folder for a second campaign',
    asks: 'left-out-elsewhere',
    go: async () => {
      await open(await campaign('Campaign-Alpha'))
      await choose(notes)
      await leaveOut()
      await open(await campaign('Campaign-Beta'))
      await choose(notes)
    },
  },
  {
    name: 'a backup brought back on a new computer, with the notes in the same place',
    go: async () => {
      await toNewComputer()
      await choose(notes)
    },
  },
  {
    name: 'a backup brought back on a new computer, with the notes somewhere else',
    asks: 'left-out-elsewhere',
    go: async () => {
      await toNewComputer()
      await fs.rename(notes, under('elsewhere'))
      await choose(under('elsewhere'))
    },
  },
  {
    name: 'a damaged setting for the folder in use',
    go: async () => {
      await fs.writeFile(await configFile('input-folder.json'), '{ "path":')
      await restart()
      await choose(notes)
    },
  },
  {
    name: 'a damaged record of what was left out',
    asks: 'record-lost',
    go: async () => {
      await fs.writeFile(await configFile('folder-choices.json'), '{ "choices": [{')
      await restart()
    },
  },
  {
    name: 'being left out for a campaign, then campaigns no longer being kept apart',
    asks: 'left-out-elsewhere',
    go: async () => {
      await leaveOut(['Places/Hidden'])
      await open(await campaign('Campaign-Alpha'))
      await choose(notes)
      await leaveOut()
      await open(null)
    },
  },
  {
    name: 'being left out for another campaign on the same notes, with this page open',
    asks: 'left-out-elsewhere',
    go: async () => {
      await leaveOut([])
      const [alpha, beta] = [await campaign('Campaign-Alpha'), await campaign('Campaign-Beta')]
      await open(beta)
      await choose(notes)
      await leaveOut([])
      const card = await folders()
      await open(alpha)
      await choose(notes)
      await leaveOut()
      await open(beta)
      await leaveOut([], card)
    },
  },
  {
    name: 'being left out of a browser copy for a campaign, then the folder itself without one',
    asks: 'left-out-elsewhere',
    go: async () => {
      await leaveOut(['Places/Hidden'])
      await open(await campaign('Campaign-Alpha'))
      await sendCopy('notes')
      await leaveOut()
      await open(null)
    },
  },
  {
    name: 'a copy of the notes that leaves it out, coming from one where it is ticked',
    asks: undefined,
    go: async () => {
      await choose(await put(under('copy'), NOTES))
      await leaveOut()
      await choose(notes)
      await leaveOut([])
      await choose(under('copy'))
    },
  },
  {
    name: 'being ticked on a page opened while the folder was away',
    go: async () => {
      await fs.rename(path.join(notes, 'Secrets'), under('away'))
      const card = await folders()
      await fs.rename(under('away'), path.join(notes, 'Secrets'))
      await leaveOut(['Places/Hidden'], card)
    },
  },
  {
    name: 'being chosen itself',
    asks: 'left-out-itself',
    go: async () => choose(path.join(notes, 'Secrets')),
  },
  {
    name: 'a folder inside it being left out later, for another campaign',
    asks: 'left-out-elsewhere',
    go: async () => {
      await put(notes, { 'Places/Deep/Note.md': 'Fine.\n' })
      await leaveOut(['Secrets'])
      const [alpha, beta] = [await campaign('Campaign-Alpha'), await campaign('Campaign-Beta')]
      await open(alpha)
      await choose(notes)
      await leaveOut(['Places', 'Secrets'])
      await open(beta)
      await choose(notes)
      await leaveOut(['Secrets'])
      await open(alpha)
      await leaveOut(['Places/Hidden', 'Places/Deep', 'Secrets'])
      await open(beta)
    },
  },
  {
    name: 'an index entry that calls its note something else',
    go: async () => {
      if (isVault) await put(notes, { '_system/entity-index.json': JSON.stringify([{ name: 'Place-Alpha' }, { name: 'Gamma the Grim', aliases: ['Nobody-Gamma'] }]) })
    },
  },
  {
    name: 'notes in the Output folder, which is read when there is no Input folder',
    answers: false,
    go: async () => {
      process.env.TUSKS_LORE_DIR = await put(under('out'), { 'Place-Alpha.md': 'x\n' })
      await restart()
      await choose(await put(under('out/notes'), NOTES))
      await leaveOut()
      await api('PUT', '/api/input-folder', { path: '' })
    },
  },
  {
    name: 'notes in the Output folder, known to Tomes under another path',
    answers: false,
    go: async () => {
      // As in Docker: two mounts, one inside the other on the computer.
      process.env.TUSKS_LORE_DIR = await put(under('out'), { 'Place-Alpha.md': 'x\n' })
      await put(under('out/notes'), NOTES)
      mount(notes, 'D:/Out/notes')
      await restart()
      await choose(notes)
      await leaveOut()
      await api('PUT', '/api/input-folder', { path: '' })
    },
  },
  {
    name: 'both damaged, with the notes in the Output folder',
    answers: false,
    go: async () => {
      process.env.TUSKS_LORE_DIR = await put(under('out'), { 'Place-Alpha.md': 'x\n' })
      await restart()
      await open(await campaign('Campaign-Alpha'))
      await choose(await put(under('out/notes'), NOTES))
      await leaveOut()
      await open(null)
      await fs.writeFile(await configFile('folder-choices.json'), '{ "choices": [{')
      await fs.writeFile(await configFile('input-folder.json'), '{ "path":')
    },
  },
  {
    name: 'waiting for an answer, then the notes moving',
    asks: 'left-out-elsewhere',
    go: async () => {
      await leaveOut([])
      await open(await campaign('Campaign-Beta'))
      await choose(notes)
      await leaveOut()
      await open(null)
      await fs.rename(notes, under('moved'))
      await choose(under('moved'))
    },
  },
  {
    name: 'being left out of a browser copy of the folder above',
    asks: 'left-out-elsewhere',
    go: async () => {
      await leaveOut([])
      await open(await campaign('Campaign-Alpha'))
      await sendCopy('all', Object.fromEntries(Object.entries(NOTES).map(([rel, text]) => ['Campaign/' + rel, text])))
      await leaveOut(['Campaign/Places/Hidden', 'Campaign/Secrets'])
      await open(null)
    },
  },
  {
    name: 'a folder called Sessions left out, with the notes in the Output folder under another path',
    answers: false,
    go: async () => {
      const files = { ...NOTES, 'Sessions/Vault-Delta.md': 'Hush.\n' }
      process.env.TUSKS_LORE_DIR = await put(under('out'), { 'Place-Alpha.md': 'x\n' })
      await put(notes, files)
      await put(under('out/notes'), files)
      mount(notes, 'D:/Out/notes')
      await restart()
      await choose(notes)
      await leaveOut([...LEFT_OUT, 'Sessions'])
      await api('PUT', '/api/input-folder', { path: '' })
    },
  },
  {
    name: 'being left out for one of two campaigns, then the notes moving',
    asks: 'left-out-elsewhere',
    go: async () => {
      const [alpha, beta] = [await campaign('Campaign-Alpha'), await campaign('Campaign-Beta')]
      await open(beta)
      await choose(notes)
      await leaveOut([])
      await open(alpha)
      await choose(notes)
      await leaveOut()
      await fs.rename(notes, under('moved'))
      await open(beta)
      await choose(under('moved'))
    },
  },
  {
    name: 'a damaged record, put right for another folder only',
    asks: 'record-lost',
    go: async () => {
      await fs.writeFile(await configFile('folder-choices.json'), '{ "choices": 7 }')
      await choose(await put(under('other'), { 'Other/Other.md': 'Others.\n' }))
      await leaveOut([])
      await choose(notes)
    },
  },
]

describe.each([['notes', false], ['an Obsidian vault', true]])('a folder left out of %s', (_what, vault) => {
  beforeEach(async () => {
    isVault = vault
    sandbox = await createSandbox('tt-folders-')
    vi.stubGlobal('fetch', async () => {
      throw new Error('network disabled')
    })
    await boot()
    await api('GET', '/api/lore/status')
    notes = await put(under('notes'), { ...NOTES, ...(vault ? VAULT : {}) })
    await choose(notes)
    expect(await given()).toContain('Vault-Gamma')
    await leaveOut()
    expect(await given()).toContain('Place-Alpha')
  }, 60_000)

  afterEach(async () => {
    await close()
    for (const name of ['TUSKS_INPUT_DIR', 'TUSKS_INPUT_DIR_LABEL', 'TUSKS_LORE_DIR']) delete process.env[name]
    vi.unstubAllGlobals()
    await sandbox.restore()
  })

  it.each(WAYS)('stays out after $name', async ({ go, asks, answers }) => {
    await go()
    expect(await given()).not.toMatch(/Vault-(Beta|Gamma|Delta)|Nobody|Hush/)
    if (answers === false) expect(await given()).toContain('Place-Alpha')
    expect((await folders()).unsure?.because).toBe(asks)
  }, 60_000)

  it('is read, or stays out, as the user answers, and is not asked about again', async () => {
    await choose(await put(under('other'), { 'Other.md': 'Others.\n', 'Deep/Secrets/Vault-Gamma.md': 'Nobody at all.\n' }))
    expect((await folders()).unsure).toEqual({ because: 'left-out-elsewhere', folders: ['Deep/Secrets'] })
    await leaveOut(['Deep/Secrets'])
    expect((await folders()).unsure).toBeUndefined()
    expect(await given()).not.toContain('Vault-Gamma')
    await leaveOut([])
    expect((await folders()).unsure).toBeUndefined()
    expect(await given()).toContain('Vault-Gamma')
    await restart()
    expect(await given()).toContain('Vault-Gamma')
  }, 60_000)

  it('is no reason to ask about notes that have no such folder', async () => {
    await choose(await put(under('other'), { 'Towns/Other.md': 'Others.\n' }))
    expect((await folders()).unsure).toBeUndefined()
    expect(await given()).toContain('Others.')
  }, 60_000)

  it('keeps the answers of two campaigns on the same notes apart, and asks each once', async () => {
    const [alpha, beta] = [await campaign('Campaign-Alpha'), await campaign('Campaign-Beta')]
    const said = async (id: string, skip: string[]) => {
      await open(id)
      await choose(notes)
      await leaveOut(skip)
    }
    await leaveOut([])
    await said(alpha, ['Places/Hidden'])
    await said(beta, ['Secrets'])
    await open(alpha)
    expect((await folders()).unsure).toEqual({ because: 'left-out-elsewhere', folders: ['Secrets'] })
    await leaveOut(['Places/Hidden'])
    for (const [id, out, read] of [[beta, 'Vault-Gamma', 'Vault-Beta'], [alpha, 'Vault-Beta', 'Vault-Gamma'], [beta, 'Vault-Gamma', 'Vault-Beta']]) {
      await open(id)
      expect((await folders()).unsure).toBeUndefined()
      expect(await given()).toContain(read)
      expect(await given()).not.toContain(out)
    }
  }, 60_000)

  it('can be read after all when it was chosen itself', async () => {
    await choose(path.join(notes, 'Secrets'))
    await leaveOut([])
    expect((await folders()).unsure).toBeUndefined()
    expect(await given()).toContain('Vault-Gamma')
    await choose(notes)
    expect(await given()).not.toContain('Vault-Gamma')
  }, 60_000)
})

it('is asked for by every file that goes through the notes', async () => {
  // Each takes what to leave out from resolveInputSource or choosableFolders. A
  // new one belongs on this list once it does too.
  const known = [
    'routes/inputFolder.ts', // the vault map: choosableFolders
    'routes/lore.ts',
    'services/aliasIndex.ts', // from its callers; its own snapshot only stands in when nothing is left out
    'services/documents.ts',
    'services/loreCards.ts',
    'services/obsidian/vaultAdapter.ts',
    'services/obsidian/vaultKb.ts',
    'services/obsidian/vaultStructure.ts',
    'services/source/folderTree.ts', // names of folders only, for the card
    'services/source/inputStatus.ts',
    'services/vaultNotes.ts',
  ]
  const server = path.resolve(import.meta.dirname, '../../..')
  const readers = /\b(?:walkVaultNotes|walkFiles|readEntityIndex|listLoreDocuments|readLoreFolder|readAndBuildAliasIndex|buildObsidianAliasIndex|buildObsidianKbConcat|listObsidianDocuments|scanVaultStructure)\(/
  const found: string[] = []
  for (const file of await fs.readdir(server, { recursive: true })) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue
    if (readers.test(await fs.readFile(path.join(server, file), 'utf8'))) found.push(file.split(path.sep).join('/'))
  }
  expect(found.sort()).toEqual(known.map((file) => `features/lore/${file}`))
})
