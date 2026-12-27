// @vitest-environment jsdom

// The coffee and feedback pills float at the bottom-right and together stand
// about 125px tall, so the page must end with at least that much room or they
// sit on top of whatever control is last on the right (the Folders card's
// Refresh at a 1024x768 window). jsdom does no layout, so this pins the room
// the page leaves: the main area's bottom padding.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installScenario, mountApp } from '@/platform/__ui_golden__/harness'

vi.mock('sonner', async () => (await import('@/platform/__ui_golden__/sonnerMock')).sonnerMock)

let unmount: (() => void) | null = null
afterEach(() => {
  unmount?.()
  unmount = null
  vi.restoreAllMocks()
})

describe('App layout', () => {
  it('leaves room under the content for the floating buttons', async () => {
    const app = await mountApp(installScenario({ audio: false, populated: false }))
    unmount = app.unmount
    const main = document.querySelector('main')
    expect(main).not.toBeNull()
    // Tailwind spacing 36 = 9rem = 144px, above the pills' ~124px top edge.
    expect(main!.className).toMatch(/\bpb-(3[2-9]|[4-9]\d)\b/)
    expect(document.querySelector('a[aria-label="Share feedback"]')).not.toBeNull()
  })
})
