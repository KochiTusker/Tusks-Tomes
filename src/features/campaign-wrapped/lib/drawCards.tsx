// Draws the cards of a video in the user's own browser: each is put on a stage
// of the video's size behind the page, and its animations are stepped by hand,
// one picture for each frame. The server gets pictures only.

import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { VIDEO_FPS, type VideoShape } from '@shared/contracts/wrappedVideo'
import { CardFace } from '../components/CardFace'
import { RoughEdges } from '../components/RoughEdges'
import { stylesFor } from './cardStyles'
import type { Shot } from './film'

/** How large the card is laid out, and how many dots of the video each of its
 *  own is: 1920 by 1080, and 1080 by 1920. */
const STAGE: Record<VideoShape, { width: number; height: number; dots: number }> = {
  wide: { width: 1280, height: 720, dots: 1.5 },
  tall: { width: 432, height: 768, dots: 2.5 },
}
/** Everything has moved in by then. */
const MOVING = 1.3
const QUALITY = 0.93
/** A card with too much on it is laid out larger, so all of it is smaller. */
const ROOM = [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7]
const SVG = 'http://www.w3.org/2000/svg'
const nothing = () => {}
/** What a picture may not hold, and a transcript can: control characters, and
 *  half of an emoji where a line was cut. */
const UNFIT = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu

const spills = (e: Element) => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1

function pictureOf(xml: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('your browser could not draw a card'))
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml.replace(UNFIT, ''))}`
  })
}

const asJpeg = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('your browser could not save a picture'))), 'image/jpeg', QUALITY))

/** Draws each shot and hands its pictures over before it draws the next. */
export async function drawCards(shots: readonly Shot[], shape: VideoShape, signal: AbortSignal, sendCard: (at: number, pictures: Blob) => Promise<void>): Promise<void> {
  const { width, height, dots } = STAGE[shape]
  const stage = document.createElement('div')
  stage.className = 'wrapped-film'
  stage.inert = true
  stage.setAttribute('aria-hidden', 'true')
  // Around it, not on it: what is on it is in the pictures too.
  const unseen = document.createElement('div')
  unseen.className = 'wrapped-unseen'
  unseen.append(stage)
  document.body.append(unseen)
  const root = createRoot(stage)
  const canvas = document.createElement('canvas')
  canvas.width = width * dots
  canvas.height = height * dots
  const pen = canvas.getContext('2d')!
  try {
    for (const [i, { told, at, picked }] of shots.entries()) {
      signal.throwIfAborted()
      // Its first picture is what a chat shows of the video, so that has words.
      stage.toggleAttribute('data-first', i === 0)
      flushSync(() => root.render(<><RoughEdges /><CardFace key={i} told={told} at={at} picked={picked} pick={nothing} /></>))
      const card = stage.querySelector('.wrapped-card')!
      await document.fonts.ready
      let room = 1
      for (room of ROOM) {
        Object.assign(stage.style, { width: `${width * room}px`, height: `${height * room}px` })
        if (![card, ...card.querySelectorAll('.wrapped-sheet')].some(spills)) break
      }
      const css = (await stylesFor(stage)).replaceAll(']]>', '')
      const moving = [...card.querySelectorAll<HTMLElement | SVGElement>('*')].flatMap((e) => {
        const { animationName, animationDelay } = getComputedStyle(e)
        return animationName === 'none' ? [] : [{ e, delay: parseFloat(animationDelay) || 0 }]
      })
      // By a style, not by the picture's own scale, which Safari leaves out.
      const enlarged = `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${width * room}px;height:${height * room}px;transform:scale(${dots / room});transform-origin:0 0">`
      const pictures: Blob[] = []
      for (let frame = 0; frame <= MOVING * VIDEO_FPS; frame++) {
        signal.throwIfAborted()
        for (const { e, delay } of moving) Object.assign(e.style, { animationDelay: `${delay - frame / VIDEO_FPS}s`, animationPlayState: 'paused' })
        const inside = new XMLSerializer().serializeToString(stage)
        const xml = `<svg xmlns="${SVG}" width="${canvas.width}" height="${canvas.height}"><style><![CDATA[${css}]]></style><foreignObject width="100%" height="100%">${enlarged}${inside}</div></foreignObject></svg>`
        pen.drawImage(await pictureOf(xml), 0, 0, canvas.width, canvas.height)
        pictures.push(await asJpeg(canvas))
      }
      await sendCard(i, new Blob(pictures))
    }
  } finally {
    root.unmount()
    unseen.remove()
  }
}
