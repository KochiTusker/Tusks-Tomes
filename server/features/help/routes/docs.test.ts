import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { readGuides } from './docs'
import { ADDON_REGISTRY } from '../../../addons/registry'
import { FEATURE_ROUTES } from '../../../addons/featureRoutes'

let ROOT: string

beforeAll(async () => {
  ROOT = await fs.mkdtemp(path.join(tmpdir(), 'guides-'))
  await fs.mkdir(path.join(ROOT, 'docs', 'extras'), { recursive: true })
  await fs.writeFile(
    path.join(ROOT, 'docs', 'extras', 'audio-transcription.md'),
    '# Audio transcription\n\n<sub>Last edited 2 January 2026. Last checked for Tomes 2.10.0</sub>\n\nWords.\n',
  )
  await fs.writeFile(path.join(ROOT, 'docs', 'plain.md'), 'no heading')
  await fs.writeFile(path.join(ROOT, 'docs', 'unlisted.md'), '# Not in the list')
  await fs.writeFile(
    path.join(ROOT, 'docs', 'guides.json'),
    JSON.stringify({
      groups: [
        { title: 'Extras', about: 'More', guides: [{ path: 'docs/extras/audio-transcription.md', about: 'Set it up.', words: 'whisper' }] },
        { title: 'Other', about: 'Rest', last: true, guides: [{ path: 'docs/plain.md', about: 'Plain.' }] },
      ],
      developers: [{ path: 'docs/left-out-of-a-release.md', about: 'Gone.' }],
    }),
  )
})

afterAll(async () => {
  await fs.rm(ROOT, { recursive: true, force: true })
})

describe('readGuides', () => {
  it('gives each listed guide its words, title, day and version, in its group', async () => {
    const { groups } = await readGuides(ROOT)
    expect(groups.map(({ title, last }) => [title, last])).toEqual([['Extras', undefined], ['Other', true]])
    expect(groups[0].guides).toEqual([
      {
        path: 'docs/extras/audio-transcription.md',
        slug: 'docs-extras-audio-transcription',
        about: 'Set it up.',
        words: 'whisper',
        title: 'Audio transcription',
        edited: '2 January 2026',
        checked: 'Tomes 2.10.0',
        content: expect.stringContaining('Words.'),
      },
    ])
    expect(groups[1].guides[0]).toMatchObject({ title: 'plain', edited: undefined, checked: undefined })
  })

  it('serves nothing that is not listed, and carries on without a page a release leaves out', async () => {
    const read = await readGuides(ROOT)
    expect(JSON.stringify(read)).not.toContain('Not in the list')
    expect(read.developers).toEqual([])
  })
})

// Slugs come from the file path, so a guide that moves would leave the "Read
// docs" button on a module's row opening the list instead.
it('every "Read docs" button names a guide there is', async () => {
  const { groups, developers } = await readGuides()
  const slugs = [...groups.flatMap((group) => group.guides), ...developers].map(({ slug }) => slug)
  const declared = [...ADDON_REGISTRY, ...FEATURE_ROUTES].flatMap(({ docSlug }) => docSlug ?? [])
  expect(declared.length).toBeGreaterThan(0)
  expect(declared.filter((slug) => !slugs.includes(slug))).toEqual([])
})
