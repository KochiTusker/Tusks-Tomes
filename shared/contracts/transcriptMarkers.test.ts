import { expect, it } from 'vitest'
import { transcriptToRead } from './transcriptMarkers.js'

it('a transcript is read without its marks, and with every line where it was', () => {
  const marked = '[PC-Alpha] Run! [loud] [table laughed]\n\n  [PC-Beta] Since  when? [Table Laughed]\n[PC-Alpha] [laughs] Fine.'
  expect(transcriptToRead(marked)).toBe('[PC-Alpha] Run!\n\n  [PC-Beta] Since  when?\n[PC-Alpha] [laughs] Fine.')
})
