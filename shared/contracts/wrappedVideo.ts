// A video of a made Wrapped. The page draws the cards and the server joins the
// pictures and the song; what both must agree on is here.

export const VIDEO_SHAPES = ['wide', 'tall'] as const
export type VideoShape = (typeof VIDEO_SHAPES)[number]

/** Every card arrives as JPEGs one after the other, this many a second. */
export const VIDEO_FPS = 30
/** Longer than any Wrapped has, with a card for each hero. */
export const MAX_VIDEO_CARDS = 80
export const MAX_CARD_SECONDS = 20
/** Discord's free limit is 20 MB, so a video aims to stay under this. */
export const SMALL_VIDEO_BYTES = 19_000_000

export type WrappedVideo = {
  id: string
  shape: VideoShape
  /** `drawing`: the page still sends its cards. */
  state: 'drawing' | 'joining' | 'ready' | 'failed'
  /** How much of it is joined, 0 to 1. */
  joined: number
  /** Once it is ready. */
  bytes: number
  seconds: number
}
