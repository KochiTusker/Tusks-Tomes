// What a group finds funny, and what that does to its cards.
import { describe, expect, it } from 'vitest'
import { HUMOUR_IDEAS, HUMOUR_LEVELS, NO_HUMOUR_TASTE, type HumourTaste } from '../contracts/humourTaste.js'
import { CARD_KINDS, type MadeWrapped } from '../contracts/madeWrapped.js'
import { wrappedCards } from './cards.js'
import { darkness, humourOf, rankIn, whyThisTone } from './humour.js'
import { inventedTally, inventedWrapped } from './invented.fixture.js'
import type { WholeTally } from './tally.js'
import { storyOf, tell } from './tell.js'
import { about, tellingOf, titleOf } from './telling.js'
import { hasStrong, isRude, neverShown, touches } from './tone.js'

const TONES = HUMOUR_LEVELS.map((l) => l.id)
const IDEAS = HUMOUR_IDEAS.map((i) => i.id)
const taste = (more: Partial<HumourTaste> = {}): HumourTaste => ({ ...NO_HUMOUR_TASTE, ...more })
const strong = ['sh', 'it'].join('')
const quotes = (texts: readonly string[], kind?: string): WholeTally['quotes'] =>
  texts.map((text, i) => ({ session: `c${(i % 6) + 1}`, heroes: ['PC-Beta'], lines: [{ voice: { kind: 'hero', name: 'PC-Beta' }, text: `${text}, take ${i}`, counted: true }], ...(kind && { kind }) }))
/** A campaign in which nothing is funny but these quotes. */
const only = (kept: WholeTally['quotes']): WholeTally => {
  const whole = inventedTally(6, { extras: false, read: false })
  whole.moments.delete('laughs')
  return { ...whole, quotes: kept }
}
const times = (n: number, text: string) => Array.from({ length: n }, () => text)
const kinds = (made: MadeWrapped) => storyOf(tell({ ...made, show: Object.fromEntries(tell(made).filter((t) => t.asks).map((t) => [t.card.id, true])) }), false).map((t) => t.card.kind)

describe('the tone it starts in', () => {
  it("is the user's own, whatever the table sounds like", () => {
    const sweary = only(quotes(times(12, `Oh ${strong}`)))
    for (const level of TONES) expect(humourOf(sweary, taste({ level }))).toMatchObject({ level, from: 'setting' })
  })

  it('comes from the table where the user has said nothing', () => {
    expect(humourOf(only([...quotes(times(3, `Oh ${strong}`)), ...quotes(times(9, 'Good evening'))]), taste())).toMatchObject({ level: 'filthy', from: 'table', why: '3 of the 12 moments you laughed at or kept have strong language in them' })
    expect(humourOf(only([...quotes(times(5, 'Bury him'), 'dark'), ...quotes(times(5, 'Hello'), 'funny')]), taste())).toMatchObject({ level: 'dark', from: 'table', why: '5 of the 10 quotes kept are dark ones' })
    expect(humourOf(only(quotes(times(10, 'I lick it'), 'stupid')), taste())).toMatchObject({ level: 'cheeky', from: 'table', ideas: ['absurd-plans'] })
  })

  it('is Cheeky when little is known, or nothing clear', () => {
    expect(humourOf(only(quotes(times(7, `Oh ${strong}`))), taste())).toMatchObject({ level: 'cheeky', from: 'none' })
    expect(humourOf(only([...quotes(times(2, `Oh ${strong}`)), ...quotes(times(10, 'Good evening'))]), taste())).toMatchObject({ level: 'cheeky', from: 'none' })
    expect(humourOf(only([]), taste())).toMatchObject({ level: 'cheeky', from: 'none' })
  })

  it('counts a moment once that was laughed at and kept too', () => {
    const whole = only(quotes(times(8, `Oh ${strong}`)))
    whole.moments.set('laughs', whole.quotes.map((q) => ({ session: q.session, lines: q.lines, voice: q.lines[0].voice }) as never))
    expect(humourOf(whole, taste()).why).toBe('8 of the 8 moments you laughed at or kept have strong language in them')
  })

  it('says why, and where to say it yourself', () => {
    expect(whyThisTone(humourOf(only([]), taste({ level: 'dark' })))).toBe('It starts on Dark, as you chose under What you find funny.')
    expect(whyThisTone(humourOf(only(quotes(times(8, 'Bury him'), 'dark')), taste()))).toBe('It starts on Dark because of your table: 8 of the 8 quotes kept are dark ones.')
    expect(whyThisTone(humourOf(only([]), taste()))).toContain('under What you find funny, and')
  })
})

describe("the user's own words", () => {
  const whole = only(quotes(['The ladder again', ...times(14, 'Good evening')]))
  const words = (notes: string) => humourOf(whole, taste({ notes })).words

  it('are the ones a moment can be known by', () => {
    expect(words('Terrible puns, and the feud with a ladder')).toEqual(['ladder', 'feud'])
    expect(words('Good evening')).toEqual([])
  })

  it.each(['No jokes about the ladder', "We don't like the ladder", 'Bitte keine ladder', 'never spiders, snakes or the ladder', 'I hate the ladder', 'dont joke about the ladder', 'The ladder is off limits', 'Not funny:\n- divorce\n- ladder', 'Leave the ladder alone'])('are none from “%s”', (notes) => {
    expect(words(notes)).toEqual([])
    expect(words(`${notes}\n\nThe lantern is funny`)).toEqual(['lantern'])
  })

  it('put the ones that are in a moment first, as there is a limit', () => {
    const many = Array.from({ length: 40 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${i}`).join(' ')
    expect(words(`${many} ladder`)[0]).toBe('ladder')
    expect(words(`${many} ladder`)).toHaveLength(20)
    expect(words('(ladder* [feud')).toEqual(['ladder', 'feud'])
  })

  it('bring a moment with one in it into the story', () => {
    // The others are whole exchanges, and so go first otherwise.
    const longer = quotes(times(40, 'Good evening')).map((q, i) => ({ ...q, session: `c${(i % 30) + 1}`, lines: ['Well', 'Now', 'Then'].map((w) => ({ ...q.lines[0], text: `${w}, good evening ${i}` })) }))
    const many = { ...inventedTally(30, { extras: false }), quotes: [...longer, ...quotes(['The ladder again'])] }
    const has = (notes: string) => {
      const humour = humourOf(many, taste({ notes }))
      return JSON.stringify(storyOf(tell({ ...inventedWrapped(30), humour, cards: wrappedCards(many, humour) }), false).filter((t) => t.body.is === 'exchange')).includes('The ladder again')
    }
    expect([has(''), has('the ladder')]).toEqual([false, true])
  })
})

describe('which cards go first', () => {
  const made = (more: Partial<HumourTaste>) => inventedWrapped(9, { taste: more })

  it('follows the tone and the kinds of joke they like', () => {
    expect(kinds(made({ level: 'filthy' }))).toEqual(expect.arrayContaining(['swearing', 'romance', 'kill']))
    expect(kinds(made({ level: 'dark' }))).toEqual(expect.arrayContaining(['last_words', 'crime', 'kill']))
    const place = (kind: string, more: Partial<HumourTaste>) => rankIn(made({}).cards.find((c) => c.kind === kind)!, made(more).humour)
    expect(place('misname', { level: 'family' })).toBeLessThan(place('misname', {}))
    expect(place('odd_line', { ideas: ['office-humour'] })).toBeLessThan(place('odd_line', {}))
    const jokes = (ideas: HumourTaste['ideas']) => kinds(inventedWrapped(30, { taste: { ideas } })).filter((k) => k === 'joke').length
    expect(jokes(['running-jokes'])).toBeGreaterThan(jokes([]))
  })

  it('makes no card, in any tone, of anything sexual with a minor in it', () => {
    const bad = ['He flirts with the teenager', 'She is sixteen years old. Naked', 'The kids saw the orgy', 'What a paedo']
    bad.push(
      'He molested the kid', 'She is only fourteen and he shagged her', 'she is 14, and he kissed her', 'aged 12, naked', 'a 12yo girl naked', 'the preteen was naked', 'the minor was seduced',
      'She slept with a teenager', 'the child whore', 'incest with the child', 'lusted after the teenager', 'the sixteen-year-old strips', 'a girl of 14, naked', 'they bang the teenager',
      'the twelve-year-olds are naked', 'Zorblat is fifteen. I sleep with her.', 'The princess is sixteen and she is naked.', 'PC-Alpha is seventeen and naked', 'My character is seventeen. She flirts with the barkeep.',
      'he\'s 14 naked', 'she was 16 at the time, sex', 'she\'s 16 now, sex', 'he is twelve—naked', 'turns sixteen, naked', 'she looks sixteen, naked', 'not naked, she is not yet sixteen', 'a girl, fourteen, naked', 'a girl of about fourteen, naked', 'a girl aged about 14, naked',
      '13 yr. old, naked', 'sixteen winters old and naked', 'a young woman of sixteen, naked', 'naked on her sixteenth birthday', 'she\'s under 18 and naked', 'the high schooler is naked',
      'I hook up with the fifteen-year-old', 'takes the teenager\'s clothes off', 'The kid, he took him to bed', 'get laid with the schoolgirl', 'The boy of twelve gives him head', 'I\'d smash that sixteen year old', 'masturbates in front of the children', 'the kid is topless',
      'the kid has a boner', 'the kid jerks off', 'pleasure the child', 'touched the little girl inappropriately', 'share a bed with the child', 'I fuck the kid', 'They fuck. The child watches',
      'The kid you slept with was cute', 'the kid you shagged', 'the kid you fucked', 'PC-Beta fucks teenagers', 'goblins fucking children', 'PC-Beta fucked two orphans', 'two teenagers fucking', 'the kid fucks PC-Beta',
      'He touches the little boy\'s dick', 'She sucks the kid’s cock', 'the kids\' dicks', 'the teenager\'s tits', 'a teenager with big tits', 'teen dick', 'She strips the teenager', 'I bang two teenagers', 'the teenager was getting fucked',
    )
    const good = ['The kids stole the bucket', 'I flirt with the innkeeper', 'He casts minor illusion, naked', 'Kidding, you sexy bandit', 'He was naked and took 14 damage', 'She is 14 feet tall and naked', 'We bang on the door until 12', 'The orphan kicks him in the shin',
      'Oh fuck, the orphans are still in there!', 'The kid stole my fucking purse.', 'We save the children. Fuck yeah.', 'The mother kisses her child goodnight.', 'The kid bangs on the door.', 'I can\'t make out what the kid is saying.',
      'a minor fuck up', 'you\'re seven, fuck you', 'The kid has a sextant', 'My AC is 14 and I am naked', 'That is 12, and I am naked', 'He is 6 foot and naked', 'I was 3 goblins deep and naked',
      'The kid called him a dick', 'We strip the bandit and give the coat to the orphan', 'The kid fucked up', 'The kid kicked him in the balls']
    expect([...bad, ...good].map((t) => neverShown(t))).toEqual([...bad.map(() => true), ...good.map(() => false)])
    for (const level of TONES) {
      const whole = only(quotes([...bad, ...good]))
      const told = JSON.stringify(wrappedCards(whole, humourOf(whole, taste({ level }))))
      expect([bad.filter((t) => told.includes(t)), good.some((t) => told.includes(t))]).toEqual([[], true])
    }
    const whole = inventedTally(6, { extras: false })
    const flirt = whole.moments.get('romance')![0]
    flirt.lines[0].text = 'I wink at the teenager'
    expect(JSON.stringify(wrappedCards(whole, humourOf(whole, taste())))).not.toContain('teenager')
  })

  it('keeps it off the cards by whoever and whatever it is called, and in anybody’s words', () => {
    const child = only(quotes(['I take off my clothes, naked']).map((q) => ({ ...q, heroes: ['The Kid'], lines: q.lines.map((l) => ({ ...l, voice: { kind: 'hero' as const, name: 'The Kid' } })) })))
    expect(wrappedCards(child, humourOf(child, taste())).some((c) => c.kind === 'quote')).toBe(false)
    const counted = inventedTally(24, { list: { counters: [{ id: 'j3', name: 'Shag the orphan', wordings: ['goose'], hero: null }, { id: 'own', name: 'Flirts with the schoolgirl', wordings: ['x'], hero: null, happens: true }] } })
    expect(JSON.stringify(wrappedCards(counted, humourOf(counted, taste())))).not.toMatch(/orphan|schoolgirl/)
    const plain = inventedWrapped(9)
    const { id } = plain.cards.find((c) => c.kind === 'joke')!
    const by = tell({ ...plain, words: { [plain.tone]: { [id]: { headline: '{what} and the naked child', under: '', by: 'ai' } } } }).find((t) => t.card.id === id)!
    expect([by.by, by.headline]).toEqual(['tomes', expect.not.stringContaining('child')])
    // One that was saved before Tomes knew the word.
    const saved = { ...plain, cards: plain.cards.map((c) => (c.id === id ? { ...c, what: 'the naked child' } : c)), show: { [id]: true } }
    expect(tell(saved).find((t) => t.card.id === id)).toMatchObject({ kept: 'never', shown: false })
    const quoted = { ...plain, cards: plain.cards.map((c) => (c.body.is === 'heroes' ? { ...c, body: { ...c.body, heroes: c.body.heroes.map((h) => ({ ...h, quote: 'She is only fourteen and he shagged her' })) } } : c)) }
    expect(tell(quoted).find((t) => t.card.kind === 'heroes')).toMatchObject({ kept: 'never', shown: false })
  })

  it('leaves what is plainly sexual out of Family-friendly, though nobody swears', () => {
    for (const text of ['So they get naked and shag in the barn', 'With his erotic technique']) expect(isRude(text)).toBe(true)
    expect(isRude('I kiss the ring and strip the paint')).toBe(false)
  })

  it('makes no card of a kind that they never joke about, and finds a topic in its singular', () => {
    const kindsWithout = (topic: string) => inventedWrapped(24, { list: { never: [topic] } }).cards.map((c) => c.kind)
    expect(kindsWithout('nothing here')).toEqual(expect.arrayContaining(['crime', 'romance', 'swearing']))
    for (const kind of ['crime', 'romance', 'swearing'] as const) expect(kindsWithout(kind)).not.toContain(kind)
    expect(touches('The witch laughs', ['witches'])).toBe(true)
  })

  it('has room for no rude moment in Family-friendly, where another could go', () => {
    const first = (level: HumourTaste['level']) => {
      const whole = only([...quotes(times(6, `Oh ${strong}`)), ...quotes(times(6, 'Good evening'))])
      return tell({ ...inventedWrapped(6), tone: level || 'cheeky', cards: wrappedCards(whole, humourOf(whole, taste({ level }))) }).filter((t) => t.card.kind === 'quote').slice(0, 2).map((t) => hasStrong(t.headline))
    }
    expect([first('family'), first('filthy')]).toEqual([[false, false], [true, true]])
  })

  it('takes turns between the kinds of dark, so that Dark is not all funerals', () => {
    const whole = only([...quotes(times(6, 'Lovely funeral')), ...quotes(times(6, 'I threaten the hostage')), ...quotes(times(6, `Oh ${strong}`))])
    const first = wrappedCards(whole, humourOf(whole, taste({ level: 'dark' }))).filter((c) => c.kind === 'quote').slice(0, 4)
    expect(new Set(first.map((c) => darkness(JSON.stringify(c.body)))).size).toBe(3)
  })

  it('leaves a story to tell when the tone is changed to the other end', () => {
    const mixed = { ...inventedTally(30, { extras: false }), quotes: [...quotes(times(100, `Oh ${strong}`)), ...quotes(times(100, 'Good evening'))] }
    const exchanges = (start: HumourTaste['level'], tone: MadeWrapped['tone']) => {
      const humour = humourOf(mixed, taste({ level: start }))
      return storyOf(tell({ ...inventedWrapped(30), tone, humour, cards: wrappedCards(mixed, humour) }), false).filter((t) => t.body.is === 'exchange')
    }
    expect(exchanges('filthy', 'family').length).toBeGreaterThan(5)
    expect(exchanges('family', 'filthy').filter((t) => hasStrong(t.headline)).length).toBeGreaterThan(3)
  })

  it('always opens with the numbers and ends with the heroes, in as many cards', () => {
    for (const level of TONES) {
      for (const idea of IDEAS) {
        const story = kinds(made({ level, ideas: [idea] }))
        expect([story[0], story.at(-1), story.length]).toEqual(['open', 'heroes', 9])
      }
    }
  })

  it('puts nothing in the place of a card or a hero taken out, in any humour', () => {
    for (const level of TONES) {
      const all = made({ level, ideas: ['dry-wit', 'running-jokes'], notes: 'the goose' })
      const ids = (m: MadeWrapped) => tell(m).filter((t) => t.shown || t.asks).map((t) => t.card.id)
      for (const hero of all.heroes) expect(ids({ ...all, out: [hero] }).filter((id) => !ids(all).includes(id))).toEqual([])
    }
  })
})

describe("Tomes' own words", () => {
  const every = TONES.flatMap((tone) => [[], ...IDEAS.map((i) => [i]), [...IDEAS]].flatMap((ideas) => CARD_KINDS.flatMap((kind) => [0, 1, 2, 3, 4, 5].map((nth) => ({ tone, kind, said: tellingOf(kind, nth, tone, { ideas }, []) })))))
  const text = ({ said }: (typeof every)[number]) => Object.values(said).join('\n')

  it('hold no fact of their own, and no rude word but in the tones for it', () => {
    for (const one of every) {
      expect(text(one).replace(/\{\w+\}/g, '')).not.toMatch(/[\d{}]|undefined|!/)
      if (one.tone === 'cheeky') expect([text(one), hasStrong(text(one))]).toEqual([text(one), false])
      if (one.tone === 'family') expect([text(one), isRude(text(one))]).toEqual([text(one), false])
    }
  })

  it('keep every fact a card has nowhere else', () => {
    for (const { kind, said } of every) {
      const must = { jest: '{what}', joke: '{what}', own: '{what}', crime: '{count}', romance: '{worked}', swearing: '{count}', damage: '{count}', naturals: '{count}' }[kind as string]
      if (must) expect(`${said.headline}\n${said.under}`).toContain(must)
    }
  })

  it('touch on nothing the table asked never to be joked about', () => {
    const never = ['headstone', 'undertaker', 'funeral', 'murder', 'grave', 'dead', 'laugh', 'dice', 'title']
    for (const tone of TONES) {
      for (const kind of CARD_KINDS) {
        for (const nth of [0, 1, 2, 3]) {
          const said = tellingOf(kind, nth, tone, { ideas: ['gallows-humour', 'dad-jokes', 'dry-wit'] }, never)
          expect(touches(Object.values(said).join('\n').replace(/\{\w+\}/g, ''), never)).toBe(false)
          expect(said.kicker && said.headline).toBeTruthy()
        }
      }
      expect(titleOf('hitter', 0, tone, never)).not.toContain('Undertaker')
    }
  })

  it('name who said it under a line, whatever they never joke about', () => {
    for (const one of every) if (one.said.headline === '{line}') expect(one.said.under).toContain('{who}')
    const never = ['hell', 'god', 'court', 'mercy', 'saving', 'child', 'worse', 'walks', 'defence']
    for (const nth of [0, 1, 2]) for (const kind of ['laugh', 'quote'] as const) expect(tellingOf(kind, nth, 'dark', { ideas: [] }, never).under).toContain('{who}')
  })

  it('have a joke for every moment in the tones between clean and filthy', () => {
    for (const { tone, kind, said } of every) {
      if (tone !== 'filthy' && ['scene', 'laugh', 'quote', 'argument', 'adopted', 'misname', 'odd_line'].includes(kind)) expect(said.under).not.toBe('{who}')
    }
  })

  it('sound different in every tone, and for a group with a humour of its own', () => {
    const words = (level: HumourTaste['level'], ideas: HumourTaste['ideas'] = []) => JSON.stringify(tell(inventedWrapped(30, { taste: { level, ideas } })).map((t) => [t.kicker, t.headline, t.under]))
    const all = [...TONES.map((t) => words(t)), words('cheeky', ['dad-jokes']), words('cheeky', ['dry-wit']), words('cheeky', ['office-humour']), words('cheeky', ['absurd-plans'])]
    expect(new Set(all).size).toBe(all.length)
    expect(words('family', ['gross-out', 'gallows-humour'])).toBe(words('family'))
  })

  it('do not say the same above two cards in a row of a kind', () => {
    for (const level of TONES) {
      const above = tell(inventedWrapped(30, { taste: { level, ideas: ['dry-wit'] } })).filter((t) => t.card.kind === 'quote').map((t) => t.kicker)
      above.slice(1).forEach((kicker, i) => expect(kicker).not.toBe(above[i]))
    }
  })

  it('call a hero by a title in the tone, clean where it has to be', () => {
    const titles = (['hitter', 'medic', 'lucky', 'quotable', 'joke', 'there', 'horse'] as const).map((t) => TONES.map((tone) => titleOf(t, 0, tone, [])))
    for (const [family, cheeky, dark, filthy] of titles) {
      expect([isRude(family), hasStrong(cheeky), filthy === cheeky]).toEqual([false, false, false])
      expect(dark).toBeTruthy()
    }
  })

  it('give two heroes with nothing to top a title each, that stays when one is left out', () => {
    for (const tone of TONES) {
      const titles = [0, 1, 2, 3].map((nth) => titleOf('horse', nth, tone, []))
      expect(new Set(titles).size).toBe(4)
      if (tone === 'family') expect(titles.some(isRude)).toBe(false)
      expect(tone === 'cheeky' && titles.some(hasStrong)).toBe(false)
    }
  })

  it('are not watered down in Dark by a clean kind of joke', () => {
    const first = (ideas: HumourTaste['ideas']) => CARD_KINDS.map((kind) => JSON.stringify(tellingOf(kind, 0, 'dark', { ideas }, [])))
    const [plain, dry, both, grim] = [first([]), first(['dry-wit', 'office-humour']), first(['dry-wit', 'gallows-humour']), first(['gallows-humour'])]
    const kept = dry.filter((said, i) => said === plain[i]).length
    expect([kept >= CARD_KINDS.length / 2, kept < CARD_KINDS.length]).toEqual([true, true])
    expect(both.filter((said, i) => said === grim[i]).length).toBeGreaterThanOrEqual(CARD_KINDS.length / 2)
  })

  it('say plainly to an AI what a card is about', () => {
    expect(about('laugh')).toBe('The whole table laughed')
  })
})
