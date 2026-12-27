// A speaker's label, "Character (Player)", and which of the two is the
// character.

const DM_RE = /^(?:the )?(?:dm|gm|dungeon master|game master)$/i
export const LABEL_RE = /^(.*?)\s*\(([^()]*)\)\s*$/

export const isDm = (name: string): boolean => DM_RE.test(name)

/** A speaker as the table knows them, and the real name to leave out: whole,
 *  or the first part of `of`. */
export type Seat = { shown: string; player: string; of?: string }

export function seatOf(name: string, inBrackets: string): Seat {
  // "Name (DM)" has the two the other way round.
  if (isDm(inBrackets.trim())) return { shown: inBrackets.trim(), player: name.trim() }
  return { shown: name.trim(), player: inBrackets.trim() }
}

/** The character in one person's own transcript tag, "PC-Alpha (Name)". */
export function characterIn(tag: string): string {
  const both = LABEL_RE.exec(tag)
  return both?.[1] ? seatOf(both[1], both[2]).shown : tag
}

/** Names that are words too: these are only a name with a capital. */
export const ALSO_WORDS = new Set(
  'amber angel april art ash autumn basil bear bill bob buck chance chase chuck clay cliff colt crystal daisy dale dawn dean don drew duke earl faith forest fox frank gene grace grant guy harry hazel heath holly hope hunter iris ivy jack jade jay jean jewel joy june kit lance lily major mark mason max may miles mike misty nick olive page pat patience pearl penny pierce raven ray red rich river rob robin rock rose ruby rusty sage sandy scarlet sky skip stone storm sue summer violet wade ward will wolf wren'.split(' '),
)
