// The guides Help shows. docs/guides.json lists them, by what a person is
// trying to do; the documentation site and docs/README.md follow the same
// list. Pages for developers are served too, because guides link to them, but
// belong to no group, so Help neither lists nor searches them. The mirror of
// this in Tusk's Vault is server/features/help/routes/docs.ts.
//
// A guide is only ever read by a path from that list. Nothing from a request
// is joined to a path on disk.

import express, { type Router } from 'express'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { repoRoot } from '../../../platform/repoRoot.js'
import { faultReply } from '../../../platform/diskFault.js'

interface ListedGuide {
  path: string
  about: string
  words?: string
}

interface GuideList {
  groups: Array<{ title: string; about: string; last?: boolean; guides: ListedGuide[] }>
  developers: ListedGuide[]
}

/** A guide and all of its text, which Help searches in the browser. */
export interface GuideEntry extends ListedGuide {
  slug: string
  title: string
  /** From the line under its title, which scripts/guides.mjs dates. */
  edited?: string
  checked?: string
  content: string
}

/** docs/settings/configuration.md is "docs-settings-configuration". */
const slugOf = (file: string) =>
  file.replace(/\.md$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

async function readGuide(root: string, listed: ListedGuide): Promise<GuideEntry | null> {
  try {
    const content = await fs.readFile(path.join(root, listed.path), 'utf8')
    const stamp = content.match(/^<sub>Last .*<\/sub>\r?$/m)?.[0] ?? ''
    return {
      ...listed,
      slug: slugOf(listed.path),
      title: content.match(/^#\s+(.+?)\s*$/m)?.[1] ?? path.basename(listed.path, '.md'),
      edited: stamp.match(/Last edited ([^.<]+)/)?.[1],
      checked: stamp.match(/Last checked for (.+?)<\/sub>/)?.[1],
      content,
    }
  } catch {
    // A release leaves some developer pages out.
    return null
  }
}

export async function readGuides(root: string = repoRoot()) {
  const list = JSON.parse(await fs.readFile(path.join(root, 'docs', 'guides.json'), 'utf8')) as GuideList
  const read = async (guides: ListedGuide[]) =>
    (await Promise.all(guides.map((guide) => readGuide(root, guide)))).filter((guide) => guide !== null)
  const groups = await Promise.all(list.groups.map(async (group) => ({ ...group, guides: await read(group.guides) })))
  return { groups, developers: await read(list.developers) }
}

export function docsRouter(): Router {
  const router = express.Router()
  router.get('/', async (_req, res) => {
    try {
      res.json(await readGuides())
    } catch (err) {
      res.status(500).json(faultReply(err))
    }
  })
  return router
}
