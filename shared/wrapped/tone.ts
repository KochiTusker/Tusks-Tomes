// What a tone lets through. It decides how a card is worded and which are
// shown, never what happened or how many times.

import type { HumourLevel } from '../contracts/humourTaste.js'
import { neverShown as neverWritten } from '../lib/neverShown.js'

const STRONG = /(?<![\p{L}])(\p{L}*fuck\p{L}*|(?:mother|bull|horse|dog|bat|ape|chicken|dip|dumb)?(?:shit|cunt|wank|twat|bollock|bastard|bitch|arsehole|asshole|dickhead|cocksuck)\p{L}*)/giu
const MILD = /(?<![\p{L}])(?:(?:god)?dam(?:n|ned|nit|mit)|bloody|bugger(?:ed|ing|s)?|crap(?:py|s)?|piss(?:ed|ing|es)?|(?:dumb|jack|bad|smart)?(?:arse|ass)(?:es|s)?|tits?|titties|boobs?|pricks?|dicks?|cocks?|puss(?:y|ies)|penis(?:es)?|vaginas?|sluts?|whores?|sex(?:y|ual)?|horny|org(?:y|ies|asms?)|porn)(?![\p{L}])/iu

const EXPLICIT = /(?<![\p{L}])(?:sex(?:y|ier|iest|ed|ing|ts|ting|ual\p{L}*)?|naked|topless|nudes?|nudity|arous\p{L}+|erotic\p{L}*|orgasm\p{L}*|porn\p{L}*|shag(?:s|ged|ging)?|grop(?:e|es|ed|ing)|rap(?:e|es|ed|ing|ists?)|molest\p{L}*|incest\p{L}*|cum(?:s|ming)?|breasts?|nipples?|genitals?|erections?|(?:blow|hand)\s?jobs?|lap\s?dances?|prostitut\p{L}*|brothels?|masturbat\p{L}*|boners?|jerk(?:s|ed|ing)?\s+(?:him|her|them)?(?:self|selves)?\s*off)(?![\p{L}])/iu

export const hasStrong = (text: string) => new RegExp(STRONG.source, 'iu').test(text)
export const isRude = (text: string) => MILD.test(text) || EXPLICIT.test(text) || hasStrong(text)

const words = (...parts: string[]) => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${parts.join('|')})(?![\p{L}])`, 'iu')
const SOMEBODY = String.raw`(?:him|her|them|me|us|himself|herself|themselves|(?:that|this|the|a|an|my|your|his|their|our|some)\s+\p{L}+)`

/** The commonest words for a child, for what is said right beside one. */
const A_CHILD = String.raw`(?:child(?:ren)?|kids?|kidd(?:y|ies?)|kiddos?|teen\p{L}*|toddlers?|orphans?|minors?|adolescents?|youngsters?|bab(?:y|ies)|school\p{L}+|(?:little|young|small)\s+\p{L}+|(?:step)?(?:daughters?|sons?)|boys?|girls?|under-?\s?aged?(?:\s+\p{L}+)?|\p{L}+[\s-]years?[\s-]olds?|\d+[\s-]years?[\s-]olds?|\d+\s?yos?)`
const PARTS = '(?:dicks?|cocks?|tits?|titties|boobs?|bollocks|balls|arses?|ass|bum)'

/** Harmless in most sentences, and not beside a child. A table swears over the
 *  orphans it saves, so a swear word counts only where it is something done. */
const SUGGESTIVE = words(
  String.raw`fuck(?:s|ed|ing)?\s+(?:by\s+|with\s+)?${SOMEBODY}`,
  String.raw`(?:s?he|they|we|i|you|to|and|let['’]?s|would|will|gonna|wanna)\s+fuck(?:s|ed)?(?!\s+(?:up|off|around|about|you|it|that|this|yeah|yes|no|me|knows?|all)(?![\p{L}]))`,
  String.raw`(?:his|her|my|your|their)\s+(?:\p{L}+\s+)?(?:dicks?|cocks?|tits?|titties|boobs?)`, 'penis(?:es)?', 'vaginas?', 'puss(?:y|ies)', 'horny', 'sluts?', 'slutty', 'whor(?:e|es|ed|ing)', 'org(?:y|ies)', String.raw`virgin(?:s|ity)?`,
  // Swearing at the table is not this, and what is done with a child is.
  String.raw`(?:bed|pleasures?)\s+(?:(?:the|an?|any|that|this|my|his|her|their|two|three|some)\s+)?${A_CHILD}`,
  String.raw`(?:fuck(?:s|ed|ing|in)?|bang(?:s|ed|ing)?|strip(?:s|ped|ping)?|screw(?:s|ed|ing)?|shag\p{L}*|spank\p{L}*|bed(?:s|ded|ding))\s+(?:(?!the\s+door|off\s|up\s)\p{L}+\s+){0,2}${A_CHILD}`,
  String.raw`${A_CHILD}(?:\s+(?:you|i|we|he|she|they|who|that|gets?|got|is|are|was|were|being|getting|have|has|had|all|both)){0,3}\s+(?:fuck(?:s|ed|ing|in)?|bang(?:ed|ing)|screw(?:s|ed|ing)|spank\p{L}*|bedded|stripp(?:ed|ing))(?!\s+(?:up|off|around|about|on|yeah|yes|no|you|it|that|this)(?![\p{L}]))`,
  String.raw`(?:(?:with|big|huge|small|tiny|little|nice|great|suck\p{L}*|lick\p{L}*|grab\p{L}*|touch\p{L}*)|${A_CHILD}(?:['’]s?)?)\s+(?:\p{L}+\s+)?${PARTS}`,
  String.raw`wank(?:s|ed|ing)?`, String.raw`seduc\p{L}+`, String.raw`flirt\p{L}*`, String.raw`fondl\p{L}*`, String.raw`impregnat\p{L}*`, String.raw`lust(?:s|ed|ing|ful\p{L}*|y)?`, String.raw`snog\p{L}*`, String.raw`undress\p{L}*`, String.raw`kiddie\s+fiddl\p{L}*`,
  String.raw`kiss(?:es|ed|ing)?(?![^.!?\n]{0,40}(?:good\s?night|good\s?bye|forehead|cheek|\sring|\shand)(?![\p{L}]))`,
  'bedded', 'bedding', String.raw`(?:in|into|to|shar(?:e|es|ed|ing)\s+(?:a|the|his|her|my))\s+bed(?:\s+with)?`, String.raw`mak(?:e|es|ing)\s+love|made\s+love`, String.raw`(?:mak(?:e|es|ing)|made)\s+out(?!\s+(?:what|the|that|if|how|who|where|a|any|his|her|of))`,
  String.raw`sle(?:ep|eps|eping|pt)\s+with`, String.raw`(?:lay|lies?|lain)\s+with\s+(?:him|her|them)`, String.raw`hook(?:s|ed|ing)?\s+up\s+with`, String.raw`(?:get|gets|got|getting)\s+laid`,
  String.raw`strip(?:s|ped|ping|pers?|tease)?(?!\s+(?:the|of|away|a|some|that|mall)(?![\p{L}]))`, String.raw`(?:clothes|trousers|dress|shirt|robes?|pants|knickers|underwear)\s+off`, String.raw`(?:takes?|took|taking|tears?|tore|rips?|ripped)\s+off\s+(?:his|her|their|my|your)\s+(?:clothes|trousers|dress|shirt|robes?|pants|knickers|underwear)`,
  String.raw`bang(?:s|ed|ing)?\s+(?!${SOMEBODY}?\s*(?:door|drum|table|gong|wall|pot|pan|gavel|bell|head|fist|window|gate)s?(?![\p{L}]))${SOMEBODY}`, String.raw`hump(?:s|ed|ing)?`, String.raw`smash(?:ed)?\s+that`,
  String.raw`(?:gives?|gave|giving)\s+(?:him|her|them|me)\s+head(?!\s+(?:pats?|start|s))`, String.raw`pleasur(?:e|es|ed|ing)\s+${SOMEBODY}`, 'pleasur(?:ed|ing)', String.raw`touch(?:es|ed|ing)?\s[^.!?\n]{0,40}inappropriately`,
)
const isSexual = (text: string) => EXPLICIT.test(text) || SUGGESTIVE.test(text)

const YOUNG = '(?:[1-9]|1[0-7]|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)'
const ABOUT = String.raw`(?:\s+(?:only|just|barely|about|around|like|not\s+even|not\s+yet|still|maybe|probably|nearly|almost|roughly))?`
/** What a number at a table mostly counts. */
const NOT_AN_AGE = String.raw`(?!\s*(?:[%/+\d]|:\d|[.,]\d|(?:foot|feet|ft|damage|hit|hp|ac|gold|silver|copper|platinum|electrum|gp|sp|cp|inch|of|people|men|women|plus|minus|more|less|to|on|against|or|times|percent|initiative|perception|\p{L}{3,}s)(?![\p{L}])))`
const NOT_SOMEBODY = String.raw`(?<!(?<![\p{L}])(?:ac|dc|cr|hp|it|that|this|there|here|what|total|roll|result|score|modifier|bonus|number|level|initiative|save|check|damage|armou?r\s+class|health|strength|dexterity|constitution|intelligence|wisdom|charisma|perception|stealth|room|door|page|session|chapter|time|count|price|cost|distance|range|speed))`
const PERSON = String.raw`(?:girls?|boys?|lads?|lass(?:es)?|daughters?|sons?|wom[ae]n|m[ae]n|princess|prince|maid(?:en)?|sister|brother|youths?|virgins?)`
const MINOR = new RegExp([
  words(
    String.raw`child(?:ren|s|like)?`, String.raw`(?<!(?<![\p{L}])i\s+)kids?|kidd(?:y|ies?)|kiddos?`, 'toddlers?', 'infants?', 'newborns?', 'babies', String.raw`(?:a|the|this|that|my|your|his|her|their|our)\s+baby`, String.raw`pre-?\s?teens?`, 'tweens?',
    'teen(?:s|ager?s?|aged)?', 'adolescents?', 'juveniles?', 'youngsters?', 'pre-?pubescent', String.raw`under-?\s?aged?`, 'jailbait', 'loli(?:s|ta)?', 'orphans?',
    'minors', String.raw`(?:an?|the|this|that|another|any|some|my|his|her|their)\s+(?:\p{L}+\s+)?minor(?!\s+(?:illusion|image|action|injur|wound|cut|spell|magic|potion|artefact|artifact|rune|curse|demon|devil|god|deit|noble|house|lord|character|detail|point|issue|problem|inconvenience|setback|restoration|key|chord|threat|change|role|part|thing|fuck\s+up|cock\s+up))`,
    String.raw`school\s?(?:girl|boy|kid|child)\p{L}*`, String.raw`high[\s-]?school(?:er|ers)?`, String.raw`(?:little|young|small)\s+(?:girl|boy|lad|lass|daughter|son|sister|brother|one)\p{L}*`,
    // An age, said or written as people do.
    String.raw`${YOUNG}(?:[\s-]*(?:years?|yrs?\.?|winters?|summers?)[\s-]*olds?|\s+(?:years?|winters|summers)\s+of\s+age|\s?-?y\.?\s?/?o\.?)`,
    String.raw`(?:under|below)\s+(?:18|eighteen)`, String.raw`(?:\d|1[0-7])(?:st|nd|rd|th)\s+birthday`, String.raw`(?:third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|(?:thir|four|fif|six|seven)teenth)\s+birthday`,
  ).source,
  String.raw`(?<![\p{L}])${PERSON}\s+of${ABOUT}\s+${YOUNG}(?![\p{L}\p{N}])`,
  String.raw`(?:${NOT_SOMEBODY}(?:(?:^|\s)(?:is|was|were|are|am|turn(?:s|ed)?|turning|looks?|looked)|['’](?:s|re|m))|(?<![\p{L}])aged?(?:\s+of)?|(?<![\p{L}])${PERSON}\s*,)${ABOUT}\s+${YOUNG}(?![\p{L}\p{N}])${NOT_AN_AGE}`,
].join('|'), 'iu')
/** Anything sexual with a minor in it, which Tomes puts on a card in no tone:
 *  the rule for all it writes (shared/lib/neverShown.ts), and more words. A card
 *  is short and shared, so it would rather leave out too much. `flirts`:
 *  an AI has called it a romance. */
export function neverShown(said: string, flirts = false): boolean {
  const text = said.replace(/[^\S\n]+/g, ' ').replace(/\n\s*/g, '\n')
  return neverWritten(text) || (MINOR.test(text) && (flirts || isSexual(text)))
}

const starred = (text: string) => text.replace(STRONG, (word) => word[0] + '*'.repeat(word.length - 1))

/** Cheeky stars out the strong ones. Family-friendly leaves out what has any,
 *  which is the caller's to do, and the last two say it as it was said. */
export const inTone = (text: string, tone: HumourLevel) => (tone === 'cheeky' || tone === 'family' ? starred(text) : text)

/** Without accents, and with one kind of apostrophe: people and programs don't
 *  agree on either. */
export const plainly = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘ʼ]/g, "'")

export const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Whether any of these topics is touched on: by the start of a word, so
 *  "spider", "spiders" and "the spider" all find the one and the many. */
export function touches(text: string, topics: readonly string[]): boolean {
  const said = plainly(text).toLowerCase()
  return topics.some((topic) => {
    const word = escaped(plainly(topic).toLowerCase().trim().replace(/^(?:the|an?)\s+(?=\S)/, '')).replace(/(?<=(?:ch|sh|ss|x|z))es$/u, '').replace(/(?<=\p{L}{2})ies$/u, '(?:y|ie)').replace(/(?<=\p{L}{3})s$/u, '')
    return new RegExp(`(?<![\\p{L}\\p{N}])${word}`, 'u').test(said)
  })
}
