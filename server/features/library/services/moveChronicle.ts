// Moving a saved session to another campaign: the record is filed there, and
// the readable files made from it are copied there. The Word files and the
// transcript stay where they were, because the user may have edited them or
// keep them open. Its Obsidian note goes along, unless it was edited.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { findCampaign } from '../../../platform/campaigns.js'
import { foldersOf } from '../../../platform/campaignFolders.js'
import { readyToShare } from '../../../../shared/engine/pipeline/readyToShare.js'
import { campaignKey } from '../../../../shared/contracts/savedLedgers.js'
import type { Campaign, MoveSessionReply } from '../../../../shared/contracts/campaigns.js'
import { renderChronicleDocx, type ChronicleDocxArgs } from './docxRenderer.js'
import { saveSessionNote } from './sessionNotes.js'
import { inTurn, readAllChronicles, saveTranscriptFile, writeChronicle, type SavedChronicle } from './savedChronicles.js'
import { sessionOnDisk } from '../../../platform/validators.js'
import { holdsSame, writeBeside } from './writeBeside.js'

/** `Session-07-2026-12-10-full.docx`, with ` (2)` and so on after the mode. */
const WORD_FILE = /^Session-(\d+(?:\.\d+)?)-(\d{4}-\d{2}-\d{2})-(full|condensed)(?: \(\d+\))?\.docx$/

const render = (rec: SavedChronicle, mode: ChronicleDocxArgs['mode'], savedOn: string, playerNames: boolean) =>
  renderChronicleDocx({
    campaign: rec.campaign,
    sessionNumber: rec.sessionNumber,
    ...readyToShare(
      {
        chronicle: rec.chronicle,
        extras: (rec.extras as ChronicleDocxArgs['extras']) ?? null,
        condensed: (rec.condensed as ChronicleDocxArgs['condensed']) ?? null,
      },
      { playerNames, transcript: rec.groundedTranscript },
    ),
    mode,
    savedOn,
  })

/** Whether the file has the players' names in, when it is one Tomes made from
 *  this session and nobody touched. Null for any other file. */
async function namesInOwnFile(bytes: Buffer, rec: SavedChronicle, mode: ChronicleDocxArgs['mode'], savedOn: string): Promise<boolean | null> {
  for (const playerNames of [false, true]) {
    if (holdsSame(bytes, await render(rec, mode, savedOn, playerNames))) return playerNames
  }
  return null
}

/** A file in `dir` that already says what `content` does, as after a session is
 *  moved away and back. It is left as it is, not written again. */
async function sameWordFile(dir: string, name: string, content: Buffer): Promise<string | null> {
  for (const entry of await fs.readdir(dir).catch(() => [] as string[])) {
    if (!WORD_FILE.test(entry) || !entry.startsWith(name)) continue
    if (holdsSame(await fs.readFile(path.join(dir, entry)), content)) return path.join(dir, entry)
  }
  return null
}

/** Copy the session's Word files. One Tomes made and nobody touched is made
 *  afresh with the new campaign's name in its title; an edited one is copied
 *  as it is. With `sharedNumber`, another session has or had the same number
 *  there, so a file that isn't this session's own text is left out and named. */
async function copyWordFiles(from: string, to: string, before: SavedChronicle, after: SavedChronicle, sharedNumber: boolean) {
  const copied: string[] = []
  const notCopied: string[] = []
  for (const name of await fs.readdir(from).catch(() => [] as string[])) {
    const [, number, savedOn, mode] = WORD_FILE.exec(name) ?? []
    if (!number || Number(number) !== before.sessionNumber) continue
    const source = path.join(from, name)
    try {
      const bytes = await fs.readFile(source)
      const kind = mode as ChronicleDocxArgs['mode']
      const playerNames = await namesInOwnFile(bytes, before, kind, savedOn)
      if (playerNames === null && sharedNumber) {
        notCopied.push(source)
        continue
      }
      const content = playerNames === null ? bytes : await render(after, kind, savedOn, playerNames)
      const target = `Session-${sessionOnDisk(after.sessionNumber)}-${savedOn}-${mode}`
      const already = await sameWordFile(to, target, content)
      if (already) {
        copied.push(already)
        continue
      }
      const { absPath } = await writeBeside(path.join(to, `${target}.docx`), content)
      if (!(await fs.readFile(absPath)).equals(content)) throw new Error('not copied whole')
      copied.push(absPath)
    } catch {
      notCopied.push(source)
    }
  }
  return { copied, notCopied }
}

export type MovedSession = {
  reply: MoveSessionReply
  /** Set when it moved: the session as it was, as it is, and whether another
   *  session of its old number stays behind. */
  moved?: { before: SavedChronicle; after: SavedChronicle; numberStays: boolean }
}

/** File a session under `target`. Null when there is no such session. When
 *  the campaign has a session of that number already nothing changes, unless
 *  `keepBoth` or another number is given. */
export async function moveChronicle(
  id: string,
  target: Campaign,
  { sessionNumber, keepBoth = false }: { sessionNumber?: number; keepBoth?: boolean } = {},
): Promise<MovedSession | null> {
  const filed = await inTurn(() => file(id, target, sessionNumber, keepBoth))
  if (!filed || filed.reply) return filed
  const { before, after, from, to, numberStays, numberUsed } = filed
  const words =
    from.sessionsDir && to.sessionsDir && from.sessionsDir !== to.sessionsDir
      ? await copyWordFiles(from.sessionsDir, to.sessionsDir, before, after, numberUsed)
      : { copied: [], notCopied: [] }
  const transcript = await saveTranscriptFile(after)
  void saveSessionNote(after, before)
  return {
    reply: { ok: true, copied: [...words.copied, ...(transcript ? [transcript] : [])], notCopied: words.notCopied },
    moved: { before, after, numberStays },
  }
}

/** File the record under `target`; the readable files follow. */
async function file(id: string, target: Campaign, sessionNumber: number | undefined, keepBoth: boolean) {
  const all = await readAllChronicles()
  const before = all.find((c) => c.id === id)
  if (!before) return null
  const source = await findCampaign(before)
  const number = sessionNumber ?? before.sessionNumber
  if (source?.id === target.id && number === before.sessionNumber) return { reply: { ok: true, copied: [], notCopied: [] } as MoveSessionReply }

  const others = all.filter((c) => c.id !== id)
  const isIn = (campaign: Campaign | null, c: SavedChronicle) =>
    campaign ? c.campaignId === campaign.id || (!c.campaignId && campaignKey(c.campaign ?? '') === campaignKey(campaign.name)) : !c.campaign?.trim()
  if (!keepBoth && others.some((c) => c.sessionNumber === number && isIn(target, c))) {
    return { reply: { ok: false, reason: 'number-taken', sessionNumber: number } as MoveSessionReply }
  }

  const to = await foldersOf(target)
  if (!to.reachable) throw new Error(`Nothing was moved: Tomes can't reach the folder of ${target.name}.`)
  const from = await foldersOf(source, before.campaign)
  const old = { campaign: before.campaign, sessionNumber: before.sessionNumber }
  const after = await writeChronicle({
    ...before,
    campaign: target.name,
    campaignId: target.id,
    sessionNumber: number,
    movedFrom: [...(before.movedFrom ?? []), old],
  })
  const numberStays = others.some((c) => c.sessionNumber === before.sessionNumber && isIn(source, c))
  // One of that number that moved away may have left its Word files there.
  const numberUsed =
    numberStays ||
    others.some((c) => c.movedFrom?.some((f) => f.sessionNumber === old.sessionNumber && campaignKey(f.campaign) === campaignKey(old.campaign)))
  return { before, after, from, to, numberStays, numberUsed }
}
