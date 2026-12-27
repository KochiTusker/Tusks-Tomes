import { describe, expect, it } from 'vitest'
import { minutesInCaptions, withoutCueTimes } from './captions'

describe('caption times', () => {
  it('gives the length up to the last word, of either kind of caption file', () => {
    expect(minutesInCaptions('0:00:01.000,0:00:04.000\nOne\n\n3:19:40.000,3:20:10.000\nTwo')).toBe(200)
    expect(minutesInCaptions('1\n01:29:58,000 --> 01:30:00,500\nOne')).toBe(90)
  })

  it('knows no length for words alone', () => {
    expect(minutesInCaptions('We met at 1:30:00, or so.')).toBeUndefined()
  })

  it('leaves the words', () => {
    expect(withoutCueTimes('0:00:01.000,0:00:04.000\r\nOne\nTwo')).toBe('One\nTwo')
  })
})
