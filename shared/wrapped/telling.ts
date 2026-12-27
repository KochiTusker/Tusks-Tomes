// Tomes' own words for the cards, in each tone and for each kind of joke a
// group likes. They are templates: every {placeholder} is filled in by tell.ts
// from what the card shows, and a line may claim nothing the card doesn't.

import type { HumourIdea, HumourLevel } from '../contracts/humourTaste.js'
import type { CardKind, HeroTitle, MadeHumour } from '../contracts/madeWrapped.js'
import { touches } from './tone.js'

/** Several take turns, where a story has more cards of the kind. */
type Said = string | readonly string[]
/** One left out has the words of the tone before it. Cheeky is fit for the
 *  family, unless the family has its own. */
type ByTone = Said | { family?: Said; cheeky: Said; dark?: Said; filthy?: Said }
type Telling = { kicker: ByTone; headline: ByTone; under?: ByTone }
export type OwnTelling = { kicker: string; headline: string; under: string }

/** Shown large is what was said; under it who said it, and what to make of them. */
const LINE = '{line}'
const TELLING: Record<CardKind, Telling> = {
  open: {
    kicker: 'Campaign Wrapped',
    headline: '{what}',
    under: { family: 'Nobody told you to stop, so here we are.', cheeky: 'Somebody should have stopped you.', dark: 'Nobody has been charged, so we’re calling it a success.', filthy: 'Look at what you did. Look at the state of it.' },
  },
  guess: {
    kicker: 'Have a guess',
    headline: { cheeky: 'What did this table say in the most sessions?', dark: 'What did this table say in the most sessions, in front of witnesses?', filthy: 'What the hell did this table say in the most sessions?' },
  },
  scene: {
    kicker: {
      family: ['One for the retelling', 'This was a real conversation', 'Read it out in the voices'],
      cheeky: ['Everybody here thought this was fine', 'You said this with your whole chest', 'Grown adults, this was', 'Do the bloody voices'],
      dark: ['Nothing was learned from this', 'A perfectly reasonable first idea', 'This was plan A', 'Read it out slowly, for the lawyer'],
      filthy: ['Stupid, but so bloody confident', 'One for the pub', 'Somebody said this out loud', 'Not in front of the children'],
    },
    headline: LINE,
    under: {
      cheeky: ['{who}, a professional adventurer', '{who}, saving the world', '{who}, the hero of this story', '{who}, doing their best, sadly'],
      dark: ['{who}, learning nothing', '{who}, handling it professionally', '{who}, showing great restraint', '{who}, open to feedback'],
      filthy: '{who}',
    },
  },
  laugh: {
    kicker: {
      family: ['The whole table laughed', 'This one got a laugh too', 'Giggles, on the record'],
      cheeky: ['The whole table laughed', 'Don’t encourage them', 'You laughed, so you’re to blame as well', 'The world needed heroes and got this'],
      dark: ['The gods saw this and shrugged', 'You laughed, so you’re an accessory', 'The whole table laughed, and nobody rang for help', 'Everybody is fine with this, apparently'],
      filthy: ['The peak of civilisation, this shit', 'The whole table pissed itself', 'This one finished them off', 'They fucking lost it'],
    },
    headline: LINE,
    under: {
      cheeky: ['{who}, far too pleased about it', '{who}, unfortunately', '{who}, and it will only get worse', '{who}, somebody’s child'],
      dark: ['{who}, not seeing the problem', '{who}, technically within the rules', '{who}, would do it again for less', '{who}, sleeping just fine'],
      filthy: '{who}',
    },
  },
  jest: {
    kicker: {
      family: ['You had to be there', 'Try explaining this one', 'Still funny'],
      cheeky: ['And not one of you thought to stop', 'You absolute clowns', 'Try explaining this one', 'What is wrong with you?'],
      dark: ['A whole universe out there, and you did this', 'There was probably a better way', 'For the insurance claim', 'Nobody asked for this'],
      filthy: ['A whole universe out there, and we got this bollocks', 'You had to be there', 'Do not explain this to your mum', 'Try telling this one to a priest'],
    },
    headline: '{what}',
    under: {
      cheeky: ['Heroes, apparently.', 'We have questions.', 'The bards will be leaving this bit out.', 'The moral of the story could not be found.'],
      dark: ['And that is why we have laws.', 'In fairness, nobody said not to.', 'The paperwork will say accident.', 'No refunds.'],
      filthy: '',
    },
  },
  quote: {
    kicker: {
      family: ['Word for word', 'They said what they said', 'On the record'],
      cheeky: ['Word for bloody word', 'Out loud, in front of people', 'No, you can’t take it back', 'Somebody’s mother is so proud'],
      dark: ['A normal thing for a normal person to say', 'For the record, and possibly the trial', 'No further questions', 'Carve this on something'],
      filthy: ['Frame it and hang it in the bog', 'Word for bloody word', 'No taking that back', 'They actually fucking said it'],
    },
    headline: LINE,
    under: {
      cheeky: ['{who}, ladies and gentlemen', '{who}, of sound mind, allegedly', '{who}, unsupervised', '{who}, thinking out loud again'],
      dark: ['{who}, meaning every word', '{who}, being very reasonable about it', '{who}, your friend, allegedly', '{who}, who has a point, legally'],
      filthy: '{who}',
    },
  },
  joke: {
    kicker: {
      family: ['The joke everybody knows', 'Say it with me', 'Oh good, this again'],
      cheeky: ['The joke that will not die', 'Let it go, for the love of God', 'Oh good, this crap again'],
      dark: ['Say it again and lose a finger', 'Put it out of our misery', 'You’ve been warned about this one'],
      filthy: ['The joke that will not piss off', 'Oh for fuck’s sake, again', 'Flogging it, still'],
    },
    headline: '{what}, {count}',
    under: '{sessions}. The record is {record}, in {recordIn}.',
  },
  own: { kicker: { cheeky: 'Somebody was keeping count', dark: 'Somebody kept the receipts', filthy: 'Yes, somebody bloody counted' }, headline: '{what}: {count}' },
  crime: {
    kicker: { family: 'The naughty list', cheeky: 'The charge sheet', dark: 'Just the ones we can prove', filthy: 'Guilty as sin' },
    headline: '{count}',
    under: { family: 'And these are the good guys.', cheeky: 'And you call yourselves the good guys. Cheeky sods.', dark: 'To be fair, asking nicely takes ages.', filthy: 'And not one single shit was given.' },
  },
  last_words: {
    kicker: 'Two lines',
    headline: { cheeky: 'Famous last words', dark: 'Famous last words', filthy: 'Famous last fucking words' },
    under: { family: 'Nailed it.', cheeky: 'Smug never lasts long.', dark: 'Other than that, it went very well.', filthy: 'Well, shit.' },
  },
  romance: {
    kicker: { cheeky: 'Oh, behave', dark: 'Applications received', filthy: 'Down bad' },
    headline: '{count}. {worked}.',
    under: { cheeky: 'Somebody fetch a cold bucket of water.', dark: 'Still easier than talking about feelings.', filthy: 'Horny is not a saving throw.' },
  },
  argument: {
    kicker: { family: 'A difference of opinion', cheeky: 'Handbags', dark: 'Somebody’s losing a hand over this', filthy: 'Oh, piss off' },
    headline: LINE,
    under: { cheeky: '{who}, not taking questions', dark: '{who}, keeping it civil', filthy: '{who}' },
  },
  kill: {
    kicker: { cheeky: 'Best kill', dark: 'Employee of the month', filthy: 'Best bloody kill' },
    headline: 'Settle it now',
    under: { cheeky: 'Loudest shout wins. Sore losers buy the snacks.', dark: 'Marks for technique. None for remorse.', filthy: 'Loudest bastard wins.' },
  },
  best_turn: {
    kicker: { family: 'Best turn', cheeky: 'Biggest show-off', dark: 'A bit much', filthy: 'Best bloody turn' },
    headline: 'Settle it now',
    under: { cheeky: 'Loudest shout wins. Sore losers buy the snacks.', dark: 'A firm word would also have worked.', filthy: 'Loudest bastard wins.' },
  },
  adopted: {
    kicker: { family: 'Can we keep it?', cheeky: 'Put that down, you don’t know where it’s been', dark: 'It’s not kidnapping if you feed it', filthy: 'Put that down, it’s filthy' },
    headline: LINE,
    under: { cheeky: '{who}, now a parent', dark: '{who}, responsible pet owner', filthy: '{who}' },
  },
  swearing: {
    kicker: { family: 'Mind your language', cheeky: 'The swear jar', filthy: 'The fucking swear jar' },
    headline: '{count}',
    under: { family: 'The most: {top}.', cheeky: 'Mouths like a blocked drain, the lot of you. The most: {top}.', dark: 'From now on it’s a finger a word. The most: {top}.', filthy: 'Pride of place goes to {top}. Drinks are on the jar.' },
  },
  misname: {
    kicker: { family: 'Nearly their name', cheeky: 'That is not their bloody name', dark: 'They’ll have the name we give them', filthy: 'Whatever the hell they’re called' },
    headline: LINE,
    under: { cheeky: '{who}, good with people', dark: '{who}, not great with staff', filthy: '{who}' },
  },
  damage: {
    kicker: { family: 'Bonk', cheeky: 'Violence, itemised', dark: 'Services rendered', filthy: 'Absolute bloody carnage' },
    headline: '{count}',
    under: { family: 'Somebody owes somebody an apology. The most: {top}.', cheeky: 'Have you tried talking? The most: {top}.', dark: 'We regret any inconvenience. The most: {top}.', filthy: 'The most: {top}. Christ.' },
  },
  odd_line: {
    kicker: { family: 'Sorry, what?', cheeky: 'What are you on about?', dark: 'We’ll pretend you didn’t say that', filthy: 'What the hell does that mean?' },
    headline: LINE,
    under: { cheeky: '{who}, lost in the wrong century', dark: '{who}, nobody asked', filthy: '{who}' },
  },
  naturals: {
    kicker: { family: 'When the dice behaved', cheeky: 'Disgusting luck', dark: 'Suspicious, but we’ve got no proof', filthy: 'Jammy sods' },
    headline: '{count}',
    under: { cheeky: 'The most: {top}.', dark: 'Check the sleeves. The most: {top}.', filthy: 'The most: {top}.' },
  },
  quoted: {
    kicker: { family: 'Most quoted', cheeky: 'Cannot be stopped', dark: 'Do not put on the witness stand', filthy: 'Most quoted, God help us' },
    headline: '{top}',
    under: 'Kept word for word: {topCount}.',
  },
  then: { kicker: 'Then and now', headline: { family: 'How far {who} came', cheeky: 'What happened to you, {who}?', dark: 'What we did to {who}', filthy: 'What the hell happened to {who}' } },
  attendance: {
    kicker: { cheeky: 'Who turned up', dark: 'Who came back' },
    headline: { family: 'The dice waited for nobody', cheeky: 'Nothing better to do, the lot of you', dark: 'Leaving was never really an option', filthy: 'The dice waited for no bugger' },
    under: 'There the most: {top}.',
  },
  heroes: {
    kicker: 'Your card',
    headline: 'Which one is yours?',
    under: { family: 'No swapping.', cheeky: 'Everyone gets a title. Complaints go in the bin.', dark: 'Take yours and nobody gets hurt.', filthy: 'Everyone gets a title. Nobody gets a refund.' },
  },
  gm_year: { kicker: 'Your time behind the screen', headline: '{count}', under: 'The longest ran {what}.' },
  gm_promises: { kicker: 'Worth picking up next time', headline: '{count}, out loud', under: 'A suggestion, not a certainty.' },
}

const TITLES: Record<HeroTitle, ByTone> = {
  hitter: { family: 'The Walking Catastrophe', cheeky: 'The Bloody Menace', dark: 'Didn’t Try Talking First', filthy: 'The Absolute Bloody Unit' },
  medic: { family: 'The Plaster Dispenser', cheeky: 'Saver of Sorry Backsides', dark: 'Fixes What You Break', filthy: 'Saver of Sorry Arses' },
  lucky: { family: 'Suspiciously Lucky', cheeky: 'The Lucky Bugger', dark: 'Got Away With It Again', filthy: 'The Jammy Sod' },
  quotable: { family: 'Never Knowingly Quiet', cheeky: 'The Gob', dark: 'Should Not Have Said That', filthy: 'The Mouth' },
  joke: { family: 'Keeper of the Joke', cheeky: 'Flogger of Dead Horses', dark: 'Has Been Warned', filthy: 'Will Not Bloody Let It Go' },
  there: { family: 'Part of the Furniture', cheeky: 'Has No Other Plans', dark: 'Cannot Find the Exit', filthy: 'Part of the Bloody Furniture' },
  // Several heroes can have this one, each their own.
  horse: {
    family: ['Up to No Good', 'The Dark Horse', 'Looks Innocent, Isn’t', 'Plotting, Quietly'],
    cheeky: ['Trouble, Probably', 'Chaos in Sensible Boots', 'Did It, Whatever It Was', 'Not as Innocent as That Face'],
    dark: ['Suspiciously Polite', 'Useful as Bait', 'Next in the Will', 'Denies Everything'],
    filthy: ['Up to Something', 'Sneaky Little Bastard', 'Dodgy as Hell', 'Knows What They Bloody Did'],
  },
}

type Style = Partial<Record<CardKind, { kicker?: Said; under?: string; headline?: never }>>
const PUNS: Style = {
  open: { under: 'That is how we roll, and you cannot stop us.' },
  scene: { kicker: ['Making a scene', 'All the world’s a stage, and this fell off it'] },
  quote: { kicker: ['Quote of arms', 'Pun and punishment'] },
  laugh: { kicker: 'A groan counts as a laugh' },
  jest: { kicker: ['Groan now, beat the rush', 'Nobody is sorry for this one'] },
  joke: { kicker: ['This one has legs', 'Aged like a fine cheese'] },
  crime: { kicker: 'Steal of the century', under: 'Crime does pay, but the hours are criminal.' },
  last_words: { under: 'Tomb it may concern.' },
  romance: { under: 'Love is a roll of the dice.' },
  argument: { kicker: 'Point taken, and taken, and taken' },
  kill: { under: 'You all slayed. We are dying here.' },
  best_turn: { under: 'One good turn deserves another.' },
  adopted: { kicker: 'A pet project' },
  swearing: { under: 'Cursed, the lot of you. The most: {top}.' },
  misname: { kicker: 'The name game' },
  damage: { under: 'A smashing effort. The most: {top}.' },
  naturals: { under: 'That is how they roll. The most: {top}.' },
  heroes: { under: 'Everyone is entitled to one.' },
}
const DRY: Style = {
  open: { under: 'Thousands of years of storytelling led to this.' },
  scene: { kicker: ['Heroes, hard at work', 'It went about as well as it sounds'] },
  quote: { kicker: ['Shakespeare is worried', 'Lovely. Thank you for that'] },
  joke: { kicker: ['Still going. Doctors are baffled', 'Nobody has stopped it'] },
  crime: { under: 'All of it legal, as long as nobody asks.' },
  last_words: { under: 'Confidence is free, and it shows.' },
  romance: { kicker: 'Smooth' },
  argument: { kicker: 'A healthy debate' },
  kill: { under: 'Do spare a thought for the cleaners.' },
  best_turn: { under: 'Please form an orderly queue.' },
  adopted: { kicker: 'Nobody asked if it wanted to come' },
  misname: { kicker: 'Close enough' },
  damage: { under: '{top} would call it self-defence.' },
  naturals: { under: 'Skill, no doubt. The most: {top}.' },
}
const DAFT: Style = {
  open: { under: 'There was a plan. It was last seen running.' },
  scene: { kicker: ['It made sense at the time', 'Behold, a plan'] },
  jest: { kicker: 'Nobody was thinking, and it shows' },
  crime: { under: 'All part of the plan.' },
  last_words: { under: 'This was not in the plan.' },
  romance: { under: 'It is all in the eyebrows.' },
  kill: { under: 'Extra marks for falling over.' },
  adopted: { kicker: 'It lives with us now' },
  damage: { under: 'Somebody take the sharp things away from {top}.' },
  odd_line: { kicker: 'Sorry, what?' },
}
const OFFICE: Style = {
  open: { under: 'Please find the minutes attached.' },
  scene: { kicker: ['Any other business', 'This could have been a letter'] },
  quote: { kicker: ['Minuted', 'Per my last message'] },
  joke: { kicker: 'Standing agenda item' },
  crime: { under: 'HR would like a quick word.' },
  last_words: { under: 'Lessons will be learned.' },
  romance: { under: 'All workplace relationships must be declared.' },
  argument: { kicker: 'Let’s take this offline' },
  kill: { under: 'Nominations close at the end of the meeting.' },
  best_turn: { under: 'Nominations close at the end of the meeting.' },
  adopted: { kicker: 'New starter' },
  misname: { kicker: 'Sorry, I’m terrible with names' },
  damage: { under: 'Top performer this quarter: {top}.' },
  odd_line: { kicker: 'Wrong meeting' },
  naturals: { under: 'Exceeds expectations: {top}.' },
  heroes: { under: 'Please update your job title.' },
}
const GALLOWS: Style = {
  open: { under: 'The coffins are measured. There is a group discount.' },
  scene: { kicker: ['Somebody tell the widow', 'We will laugh about this at the funeral'] },
  quote: { kicker: ['Put it on the headstone', 'To be read at the funeral, by somebody brave'] },
  crime: { under: 'The gallows are booked until spring.' },
  last_words: { under: 'The widow would like it in writing.' },
  romance: { under: 'Until death do us part, which could be Thursday.' },
  kill: { under: 'The deceased could not be reached.' },
  adopted: { kicker: 'Dig a small hole, just in case' },
  damage: { under: 'The undertaker sends {top} a card every year.' },
}
const GROSS: Style = {
  open: { under: 'Wash your hands afterwards.' },
  jest: { kicker: 'Somebody mop that up' },
  romance: { under: 'Nobody even washed first.' },
  kill: { under: 'Not while anybody is eating.' },
  adopted: { kicker: 'You don’t know where it’s been' },
  damage: { under: 'It will not come out of the carpet. The most: {top}.' },
}
const POP: Style = { odd_line: { kicker: 'Wrong universe' }, scene: { kicker: 'Previously, on your campaign' } }

const STYLE: Partial<Record<HumourIdea, Style>> = {
  'dad-jokes': PUNS, wordplay: PUNS, 'dry-wit': DRY, 'absurd-plans': DAFT, slapstick: DAFT, 'office-humour': OFFICE, 'gallows-humour': GALLOWS, 'gross-out': GROSS, 'pop-culture': POP,
}
/** Ideas for grown-ups, whatever else is ticked. */
const NOT_FAMILY: readonly HumourIdea[] = ['gallows-humour', 'gross-out']

const many = (said: Said): readonly string[] => (typeof said === 'string' ? [said] : said)

function inTheTone(said: ByTone | undefined, tone: HumourLevel): readonly string[] {
  if (said === undefined) return ['']
  if (typeof said === 'string' || !('cheeky' in said)) return many(said)
  const { cheeky, family = cheeky, dark = cheeky, filthy = dark } = said
  return many({ family, cheeky, dark, filthy }[tone])
}

/** For a card whose every other line is about something they never joke about. */
const PLAIN = 'One for this table'
const mayBeSaid = (said: readonly string[], never: readonly string[]) => said.filter((one) => !touches(one.replace(/\{\w+\}/g, ''), never))

/** Tomes' words for the nth card of a kind. A kind of joke they like goes before
 *  the plain ones, and with several liked they take turns over the cards. In
 *  Dark and Filthy a clean kind goes first on every other kind of card alone, or
 *  it would water them down. */
export function tellingOf(kind: CardKind, nth: number, tone: HumourLevel, { ideas }: Pick<MadeHumour, 'ideas'>, never: readonly string[]): OwnTelling {
  const bold = tone === 'dark' || tone === 'filthy'
  const stylesOf = (grownUp: boolean) => [...new Set(ideas.filter((i) => NOT_FAMILY.includes(i) === grownUp).flatMap((i) => STYLE[i] ?? []))]
  const [first, after] = bold ? [stylesOf(true), stylesOf(false)] : [[...stylesOf(false), ...(tone === 'family' ? [] : stylesOf(true))], []]
  const { kicker, headline, under } = TELLING[kind]
  const place = Object.keys(TELLING).indexOf(kind)
  const one = (part: keyof OwnTelling, said: ByTone | undefined, otherwise: string) => {
    const [theirs, clean] = [first, after].map((styles) => mayBeSaid(styles.flatMap((s) => many(s[kind]?.[part] ?? [])), never))
    const plain = [inTheTone(said, tone), inTheTone(said, 'cheeky'), [otherwise]].map((lines) => mayBeSaid(lines, never)).find((lines) => lines.length) ?? ['']
    const from = theirs.length ? place % theirs.length : 0
    const all = [...theirs.slice(from), ...theirs.slice(0, from), ...(theirs.length || place % 2 ? [...plain, ...clean] : [...clean, ...plain])]
    return all[nth % all.length]
  }
  return {
    kicker: one('kicker', kicker, PLAIN),
    headline: one('headline', headline, PLAIN),
    // Whoever said it stays named, whatever they never joke about.
    under: one('under', under, headline === LINE ? '{who}' : ''),
  }
}

/** The title of the nth hero who has it. */
export function titleOf(title: HeroTitle, nth: number, tone: HumourLevel, never: readonly string[]): string {
  const said = [tone, 'cheeky' as const].map((t) => mayBeSaid(inTheTone(TITLES[title], t), never)).find((all) => all.length) ?? ['One of the heroes']
  return said[nth % said.length]
}

/** The subject of a whole kind of card, for a table that never jokes about it. */
const SUBJECT: Partial<Record<CardKind, string>> = {
  crime: 'crimes, stealing, theft, robbery', romance: 'romance, flirting, love', swearing: 'swearing, swear words, cursing', kill: 'kills, killing, death, gore, blood',
  last_words: 'last words, death, dying', argument: 'arguments, fights, falling out', damage: 'damage, violence', adopted: 'pets, animals, adoption',
}
export const tellsOf = (kind: CardKind): string => SUBJECT[kind] ?? ''

/** What a card is about, plainly. */
export const about = (kind: CardKind): string => inTheTone(TELLING[kind].kicker, 'cheeky')[0]
