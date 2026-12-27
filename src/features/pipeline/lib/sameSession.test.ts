import { describe, expect, it } from 'vitest'
import { isSameSession } from './sameSession'

const line = (who: string) => `${who}: ${'We go on along the road. '.repeat(8)}`

describe('isSameSession', () => {
  it('is, after a correction anywhere in it', () => {
    const text = line('PC-Alpha') + line('PC-Beta')
    expect(isSameSession(text, `Notes. ${text}`)).toBe(true)
    expect(isSameSession(text, text.replace('PC-Beta', 'PC-Gamma'))).toBe(true)
    expect(isSameSession(text, `${text} The end.`)).toBe(true)
  })

  it('is, when the file it came from was made on Windows', () => {
    const file = `${line('PC-Alpha')}\r\n${line('PC-Beta')}`
    expect(isSameSession(file, file.replace('\r\n', '\n').replace('PC-Beta', 'PC-Gamma'))).toBe(true)
  })

  it('is not, for another session that opens and closes with the same words', () => {
    const evening = (words: string) => `${line('Export')}${words.repeat(60)}${line('DM')}`
    expect(isSameSession(evening('We reach Place-Alpha. '), evening('The gates are shut. '))).toBe(false)
  })

  it('is not, once it is cleared, replaced, or was never there', () => {
    expect(isSameSession(line('PC-Alpha'), '')).toBe(false)
    expect(isSameSession(line('PC-Alpha'), 'DM: Another evening.')).toBe(false)
    expect(isSameSession('', line('PC-Alpha'))).toBe(false)
  })
})
