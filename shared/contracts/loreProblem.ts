// Why a lore file could not be read, and what to tell the person who owns it.
// Tusk's Vault says the same things in the same words.

export type LoreProblem =
  | 'damaged'
  | 'locked'
  | 'empty'
  | 'no-text'
  | 'too-large'
  | 'unopenable'

const SENTENCES: Record<LoreProblem, string> = {
  damaged: 'The file looks damaged. Open it on your computer and save it again.',
  locked: 'It is password-protected, or saved in the old .doc format. Save a copy as .docx or PDF without a password.',
  empty: 'The file is empty. Add some text to it.',
  'no-text': 'No text was found in it. It may be a scan or pictures only. Use a copy with text you can select.',
  'too-large': 'It is too big or too slow to read. Split it into smaller files.',
  unopenable: "It couldn't be opened. Close it in other programs and check that you can open it.",
}

export function loreProblemText(problem: LoreProblem): string {
  return SENTENCES[problem]
}

/** A lore file that was left out of grounding, as GET /api/lore/documents names it. */
export interface UnreadableLoreFile {
  relPath: string
  problem: LoreProblem
}
