// The cards as a video to share: its shape, the user's own song, and what came
// of it.

import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/platform/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/platform/ui/dialog'
import { Progress } from '@/platform/ui/progress'
import type { MadeWrapped } from '@shared/contracts/madeWrapped'
import { SMALL_VIDEO_BYTES, type VideoShape, type WrappedVideo } from '@shared/contracts/wrappedVideo'
import type { Told } from '@shared/wrapped/tell'
import { useBackCloses } from '../hooks/useBackCloses'
import { useVideos, type Making } from '../hooks/useVideos'
import { videoUrl } from '../lib/campaignWrappedClient'
import { lengthOf, minutesAndSeconds, shotsOf } from '../lib/film'
import { plural } from '../lib/words'

const SHAPES: { id: VideoShape; label: string; name: string }[] = [
  { id: 'wide', label: 'Wide, for a TV or a computer', name: 'wide' },
  { id: 'tall', label: 'Tall, for a phone', name: 'phone' },
]

export function MakeVideo({ made, story, close }: { made: MadeWrapped; story: readonly Told[]; close: () => void }) {
  const { ready, making, failed, make, stop } = useVideos(made.id)
  const [shape, setShape] = useState<VideoShape>('wide')
  const [music, setMusic] = useState<'own' | 'none'>('own')
  const [song, setSong] = useState<File | null>(null)
  const [from, setFrom] = useState(0)
  const [badSong, setBadSong] = useState(false)
  const shots = useMemo(() => shotsOf(story, made.campaign), [story, made.campaign])
  const drawing = making?.step === 'drawing'
  const leave = useBackCloses(close)
  const missing = music === 'own' && (!song || badSong)
  return (
    <Dialog open onOpenChange={(open) => !open && leave()}>
      {/* Closing it stops the drawing, so a stray key or a click beside it doesn't. */}
      <DialogContent data-make-video onEscapeKeyDown={(e) => drawing && e.preventDefault()} onInteractOutside={(e) => drawing && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Make a video</DialogTitle>
          <DialogDescription>
            The {plural(story.length, 'card')} your players see, as a video of about {minutesAndSeconds(lengthOf(shots))}.{shots.length > story.length && ' Each hero gets a card of their own in it.'} It is made on this computer and costs nothing.
          </DialogDescription>
        </DialogHeader>
        {making && <UnderWay making={making} stop={stop} />}
        {failed && <p role="alert" className="text-sm text-destructive">No video was made: {failed}</p>}
        {ready.map((v) => <Ready key={v.id} video={v} made={made} />)}
        {/* Only hidden meanwhile, so that the song stays chosen for the next one. */}
        <form className="space-y-5" hidden={!!making} onSubmit={(e) => { e.preventDefault(); void make(shape, music === 'own' && song ? { file: song, from } : null) }}>
          {ready.length > 0 && <p className="border-t border-border pt-4 font-medium">Make another</p>}
          <Choice title="Shape" options={SHAPES} chosen={shape} choose={setShape} />
          <div className="space-y-3">
            <Choice title="Music" options={[{ id: 'own', label: 'Your own song' }, { id: 'none', label: 'No music' }]} chosen={music} choose={setMusic} />
            {music === 'own' && <OwnSong quiet={!!making} song={song} from={from} bad={badSong} setFrom={setFrom} setBad={setBadSong} pick={(file) => { setSong(file); setFrom(0); setBadSong(false) }} />}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={missing} type="submit">Make the video</Button>
            <p className="min-w-52 flex-1 text-sm text-muted-foreground">{missing ? 'Choose a song first, or No music.' : 'It takes a few minutes.'}</p>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Choice<T extends string>({ title, options, chosen, choose }: { title: string; options: readonly { id: T; label: string }[]; chosen: T; choose: (id: T) => void }) {
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">{title}</legend>
      {options.map(({ id, label }) => (
        <label key={id} className="flex min-h-9 cursor-pointer items-center gap-3 text-sm desk:min-h-11">
          <input type="radio" name={`video-${title}`} checked={chosen === id} onChange={() => choose(id)} />
          {label}
        </label>
      ))}
    </fieldset>
  )
}

function OwnSong({ quiet, song, from, bad, pick, setFrom, setBad }: { quiet: boolean; song: File | null; from: number; bad: boolean; pick: (file: File | null) => void; setFrom: (at: number) => void; setBad: (bad: boolean) => void }) {
  const player = useRef<HTMLAudioElement>(null)
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!song) return
    const made = URL.createObjectURL(song)
    setUrl(made)
    return () => {
      URL.revokeObjectURL(made)
      setUrl(undefined)
    }
  }, [song])
  useEffect(() => {
    if (quiet) player.current?.pause()
  }, [quiet])
  return (
    <div className="space-y-3 pl-8 text-sm">
      <label className="block space-y-1">
        <span className="block">An MP3 from this computer</span>
        {/* What was chosen stays chosen when the window that asks is closed. */}
        <input type="file" accept="audio/*,.mp3" className="block w-full text-sm file:mr-3 file:min-h-9 file:cursor-pointer file:rounded-md file:border file:border-border file:bg-background file:px-3 file:text-foreground" onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
      </label>
      {song && !bad && url && (
        <>
          <audio ref={player} controls src={url} className="w-full" aria-label={`Listen to ${song.name}`} onError={() => setBad(true)} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" variant="outline" onClick={() => setFrom(Math.floor(player.current?.currentTime ?? 0))}>Start the song here</Button>
            <span role="status">In the video it starts at {minutesAndSeconds(from)}.</span>
          </div>
        </>
      )}
      {bad && <p role="alert" className="text-destructive">This browser can&apos;t play that file. Choose an MP3.</p>}
      <p className="text-muted-foreground">It fades out at the end, and starts again if it is shorter than the video. If you post the video where anyone can see it, make sure you may use the song.</p>
    </div>
  )
}

function UnderWay({ making, stop }: { making: Making; stop: () => void }) {
  const drawing = making.step === 'drawing'
  const share = drawing ? (making.of ? making.drawn / making.of : 0) : making.joined
  const said = drawing ? (making.of ? `Drawing card ${Math.min(making.drawn + 1, making.of)} of ${making.of}` : 'Getting ready') : `Putting it together, ${Math.round(100 * share)}%`
  return (
    <div className="space-y-3">
      <p className="font-medium">{said}</p>
      {/* Each step once, not every card and second of it. */}
      <p role="status" className="sr-only">{drawing ? 'Drawing the cards' : 'Putting it together'}</p>
      <Progress value={100 * share} aria-label={drawing ? 'Cards drawn' : 'Put together'} />
      <p className="text-sm text-muted-foreground">
        {drawing ? 'Keep this page open and in front until the cards are drawn. Closing this window stops it.' : 'You can close this now. The video will be here when you come back.'}
      </p>
      <Button autoFocus variant="outline" onClick={stop}>Stop</Button>
    </div>
  )
}

function Ready({ video: { id, shape, seconds, bytes }, made }: { video: WrappedVideo; made: MadeWrapped }) {
  const { name } = SHAPES.find((s) => s.id === shape)!
  const file = `${made.campaign || 'Campaign Wrapped'}, ${made.covers} (${name}).mp4`.replace(/[\\/:*?"<>|]/g, '-')
  return (
    <section className="space-y-3" aria-label={`Your ${name} video`}>
      <p className="font-medium">Your {name} video is ready</p>
      {/* No captions: all there is to hear is the user's song. */}
      <video controls playsInline preload="metadata" src={videoUrl(id)} className="mx-auto max-h-[45vh] max-w-full rounded-md" />
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild><a href={videoUrl(id)} download={file}>Save the video</a></Button>
        <p className="min-w-52 flex-1 text-sm text-muted-foreground">
          {minutesAndSeconds(seconds)} long, {(bytes / 1e6).toFixed(1)} MB. {bytes > SMALL_VIDEO_BYTES && 'That is too large to send on a free Discord account. '}
          Save it to keep it: Tomes holds on to it only until you change the cards, make another one like it or restart.
        </p>
      </div>
    </section>
  )
}
