// /api/campaign-wrapped/videos: videos of the Wrappeds the user made. They are
// kept until the next one or a restart; the user saves theirs. Host-only.
//
//   GET    ?made=…               the ones there are of a Wrapped
//   POST   { made, shape }       starts one, in place of any under way
//   PUT    /:id/cards/:n?seconds=…   one card: JPEGs, one after the other
//   PUT    /:id/song?from=…      the user's song, and the second it starts at
//   POST   /:id/join             makes the video of them
//   GET    /:id                  how far it is
//   GET    /:id/file             the video
//   DELETE /:id                  stops it, or throws it away

import express, { type Router } from 'express'
import { MAX_CARD_SECONDS, MAX_VIDEO_CARDS, VIDEO_SHAPES } from '../../../../shared/contracts/wrappedVideo.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { isValidChronicleId } from '../../../platform/validators.js'
import { orRefused } from '../services/orRefused.js'
import { isObject } from '../services/campaignSessions.js'
import { addCard, addSong, deleteVideo, joinVideo, listVideos, startVideo, toShow, videoFile, videoOf } from '../services/wrappedVideo.js'

export function videosRouter(): Router {
  const router = express.Router()
  const jsonParser = express.json({ limit: '1kb' })
  const tag = (what: string) => `api/campaign-wrapped/videos ${what}`

  router.get('/', asyncRoute(tag('GET'), async ({ query: { made } }, res) => {
    if (typeof made === 'string' && isValidChronicleId(made)) await orRefused(res, async () => ({ videos: await listVideos(made) }))
    else res.status(400).json({ error: 'not a Wrapped' })
  }))

  router.post('/', jsonParser, asyncRoute(tag('POST'), async ({ body }, res) => {
    const { made, shape } = isObject(body) ? body : {}
    const known = VIDEO_SHAPES.find((s) => s === shape)
    if (known && typeof made === 'string' && isValidChronicleId(made)) await orRefused(res, () => startVideo(made, known))
    else res.status(400).json({ error: 'a Wrapped and a shape are required' })
  }))

  router.put('/:id/cards/:n', asyncRoute(tag('PUT card'), async (req, res) => {
    const [n, seconds] = [Number(req.params.n), Number(req.query.seconds)]
    if (Number.isInteger(n) && n >= 0 && n < MAX_VIDEO_CARDS && seconds > 0 && seconds <= MAX_CARD_SECONDS) await orRefused(res, async () => { await addCard(String(req.params.id), n, seconds, req); return { ok: true } })
    else res.status(400).json({ error: 'not a card of a video' })
  }))

  router.put('/:id/song', asyncRoute(tag('PUT song'), async (req, res) => {
    const from = Number(req.query.from)
    if (from >= 0 && from < 86_400) await orRefused(res, async () => { await addSong(String(req.params.id), from, req); return { ok: true } })
    else res.status(400).json({ error: 'not a place in a song' })
  }))

  router.post('/:id/join', asyncRoute(tag('POST join'), async (req, res) => {
    await orRefused(res, () => joinVideo(String(req.params.id)))
  }))

  router.get('/:id', asyncRoute(tag('GET one'), async (req, res) => {
    await orRefused(res, async () => toShow(await videoOf(String(req.params.id))))
  }))

  router.get('/:id/file', asyncRoute(tag('GET file'), async (req, res) => {
    const video = await videoOf(String(req.params.id)).catch(() => null)
    if (video?.state !== 'ready') res.status(404).json({ error: 'This video is gone. Make it again.' })
    // Its folder's name is ours, and Express refuses one with a dot by default.
    else res.set('Cache-Control', 'no-store').type('mp4').sendFile(videoFile(video), { dotfiles: 'allow', cacheControl: false })
  }))

  router.delete('/:id', asyncRoute(tag('DELETE'), async (req, res) => {
    await deleteVideo(String(req.params.id))
    res.json({ ok: true })
  }))

  return router
}
