// The invented names the prompts use in their worked examples ("Name swung an
// axe at the goblin"). They are kept apart from the prompt text so that the
// request recordings can swap this module for fixed tokens: they then pin every
// other character of a prompt, whatever the names are.
export const EXAMPLE_NAMES = {
  /** A player character who acts. */
  fighter: 'Meera',
  /** A player character the DM talks to. */
  scout: 'Osagie',
  /** A foe known by a title, written with "the". */
  title: 'Quietforge',
  /** A foe with a name of its own. */
  monster: 'Murkcrown',
}
