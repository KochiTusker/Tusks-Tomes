// The videos of one Wrapped: the one being made, and those that are ready. This
// page draws the cards, so it must stay open until they are drawn; joining them
// goes on without it.

import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_VIDEO_CARDS, type VideoShape, type WrappedVideo } from '@shared/contracts/wrappedVideo'
import { storyOf, tell } from '@shared/wrapped/tell'
import { deleteVideo, getMade, getVideo, joinVideo, listVideos, sendCard, sendSong, startVideo } from '../lib/campaignWrappedClient'
import { shotsOf } from '../lib/film'

export type Song = { file: File; from: number }
export type Making = { step: 'drawing'; drawn: number; of: number } | { step: 'joining'; joined: number }
export type Videos = {
  ready: WrappedVideo[]
  making: Making | null
  failed: string | null
  make: (shape: VideoShape, song: Song | null) => Promise<void>
  stop: () => void
}

const LOOK_EVERY_MS = 1000
/** Looks in a row that may go wrong: the joining goes on without this page. */
const MISSED_LOOKS = 5
const COULD_NOT_JOIN = 'Tomes could not join the cards. There may be no room left on the disk.'

export function useVideos(made: string): Videos {
  const [ready, setReady] = useState<WrappedVideo[]>([])
  const [making, setMaking] = useState<Making | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const work = useRef<{ stop: AbortController; id: string | null } | null>(null)

  const joinedOf = useCallback(async (id: string, signal: AbortSignal) => {
    for (let missed = 0; ;) {
      const now = await getVideo(id).catch((err: unknown) => {
        if (++missed > MISSED_LOOKS) throw err
        return null
      })
      if (signal.aborted) return
      if (now?.state === 'failed') throw new Error(COULD_NOT_JOIN)
      if (now?.state === 'ready') return setReady((all) => [...all.filter((v) => v.shape !== now.shape), now])
      if (now) {
        missed = 0
        setMaking({ step: 'joining', joined: now.joined })
      }
      await new Promise((r) => setTimeout(r, LOOK_EVERY_MS))
    }
  }, [])

  /** One piece of work, whose end nobody hears of once it is stopped. */
  const run = useCallback(async (what: (signal: AbortSignal) => Promise<void>) => {
    const mine = { stop: new AbortController(), id: null }
    work.current = mine
    const { signal } = mine.stop
    try {
      await what(signal)
    } catch (err) {
      if (!signal.aborted) setFailed((err as Error).message)
    }
    if (work.current !== mine) return
    work.current = null
    setMaking(null)
  }, [])

  // Those made before, and one that is still being joined.
  useEffect(() => {
    void run(async (signal) => {
      const all = await listVideos(made)
      if (signal.aborted) return
      setReady(all.filter((v) => v.state === 'ready'))
      const joining = all.find((v) => v.state === 'joining')
      if (joining) await joinedOf(joining.id, signal)
      else if (all.some((v) => v.state === 'failed')) throw new Error(COULD_NOT_JOIN)
    })
    const leave = () => {
      const now = work.current
      now?.stop.abort()
      // Without this page it would never get its other cards.
      if (now?.id) void deleteVideo(now.id)
      work.current = null
      // The browser may show this page again as it was left.
      setMaking(null)
    }
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [made, run, joinedOf])

  const stopping = useRef<Promise<unknown>>(Promise.resolve())

  const make = async (shape: VideoShape, song: Song | null) => {
    work.current?.stop.abort()
    setFailed(null)
    setMaking({ step: 'drawing', drawn: 0, of: 0 })
    await run(async (signal) => {
      const { drawCards } = await import('../lib/drawCards')
      await stopping.current
      const { id } = await startVideo(made, shape)
      if (signal.aborted) return void deleteVideo(id)
      work.current!.id = id
      try {
        // Another window may have changed it since this page read it. A change
        // from here on ends the video.
        const now = await getMade(made)
        const shots = shotsOf(storyOf(tell(now), false), now.campaign)
        if (!shots.length) throw new Error('There is no card left in it.')
        if (shots.length > MAX_VIDEO_CARDS) throw new Error(`It would have ${shots.length} cards, and ${MAX_VIDEO_CARDS} is the most. Untick some.`)
        if (song) await sendSong(id, song.from, song.file, signal)
        setMaking({ step: 'drawing', drawn: 0, of: shots.length })
        await drawCards(shots, shape, signal, async (n, pictures) => {
          await sendCard(id, n, shots[n].seconds, pictures, signal)
          setMaking({ step: 'drawing', drawn: n + 1, of: shots.length })
        })
        await joinVideo(id)
      } catch (err) {
        void deleteVideo(id)
        throw err
      }
      // From here on it goes on without the page.
      if (work.current) work.current.id = null
      await joinedOf(id, signal)
    })
  }

  const stop = () => {
    work.current?.stop.abort()
    stopping.current = listVideos(made).then((all) => Promise.all(all.filter((v) => v.state === 'drawing' || v.state === 'joining').map((v) => deleteVideo(v.id)))).catch(() => {})
    work.current = null
    setMaking(null)
  }

  return { ready, making, failed, make, stop }
}
