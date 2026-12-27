import { describe, expect, it } from 'vitest'
import { copiesIn, holdsAll, mergeCopies } from './copies'

const HEAD = 'session,id,note'
const file = (...rows: string[]) => [HEAD, ...rows].join('\r\n')
const one = (...rows: string[]) => copiesIn(file(...rows))![0]

describe('copies of a session', () => {
  it('splits a file by session and gives each exactly its own rows', () => {
    const copies = copiesIn(file('s-1,a,', 's-2,x,"one, two"', 's-1,b,'))!
    expect(copies.map((c) => [c.session, c.ids])).toEqual([['s-1', ['a', 'b']], ['s-2', ['x']]])
    expect(copies[1].csv).toBe(file('s-2,x,"one, two"'))
  })

  it('refuses a file whose rows cannot be told apart', () => {
    expect(copiesIn('a,b\r\n1,2')).toBeNull()
    expect(copiesIn(HEAD)).toBeNull()
    expect(copiesIn(file('s-1,,'))).toBeNull()
    expect(copiesIn(file(',a,'))).toBeNull()
  })

  it('takes the longer copy, whichever comes first', () => {
    const [short, long] = [one('s-1,a,', 's-1,b,'), one('s-1,a,', 's-1,b,', 's-1,c,')]
    expect(mergeCopies(short, long)).toBe(long)
    expect(mergeCopies(long, short)).toBe(long)
  })

  it('takes the newer of two copies with the same rows, so a mark made afterwards arrives', () => {
    const marked = one('s-1,a,test')
    expect(mergeCopies(one('s-1,a,'), marked)).toBe(marked)
  })

  it('keeps every row when each copy has one the other lacks, also when a column was added', () => {
    const newer = copiesIn(['session,id,extra,note', 's-1,a,,', 's-1,c,1,'].join('\r\n'))![0]
    const both = mergeCopies(one('s-1,a,', 's-1,b,kept'), newer)
    expect(both.ids).toEqual(['a', 'c', 'b'])
    expect(both.csv.split('\r\n')).toEqual(['session,id,extra,note', 's-1,a,,', 's-1,c,1,', 's-1,b,,kept'])
  })

  it('does not count one hit twice when two GM screens named it differently, nor keep a gap that was explained', () => {
    const head = 'session,id,seconds,event,target,total,hp_before,hp_after'
    const copy = (...rows: string[]) => copiesIn([head, ...rows].join('\r\n'))![0]
    const kept = copy('s-1,a,10,damage,Ogre-One,5,20,15', 's-1,g,30,gap,Ogre-One,7,15,8', 's-1,only,50,damage,Ogre-One,5,20,15')
    const next = copy('s-1,b,12,damage,Ogre-One,5,20,15', 's-1,c,29,damage,Ogre-One,7,15,8')
    expect(mergeCopies(kept, next).ids).toEqual(['b', 'c', 'only'])
  })

  it('knows when a copy brings nothing new', () => {
    const whole = file('s-1,a,', 's-1,b,"x, y"')
    expect(holdsAll(whole, file('s-1,b,"x, y"'))).toBe(true)
    expect(holdsAll(whole, file('s-1,b,changed'))).toBe(false)
    const named = 'session,id,note,campaign,campaign_id\r\ns-1,b,"x, y",Harbour Run,c1'
    expect(holdsAll(whole, named)).toBe(true)
    expect(holdsAll(whole, named.replace('x, y', 'x, z'))).toBe(false)
  })
})
