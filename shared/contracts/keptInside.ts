// How the Docker version was started, and what the page needs to offer folders
// of the computer: Docker takes a folder only from outside, so the page writes
// the line that starts Tomes with the folder in it.

/** The folders of the computer Tomes was started with, as their owner knows
 *  them; empty where there is none. */
export interface StartFolders {
  /** Holds a second copy, where everything is kept inside Docker. */
  copyFolder: string
  /** The notes read in place. */
  notesFolder: string
  /** Where Tomes saves, for an install that saves into a folder. */
  outputFolder: string
  /** The chronicles saved as Markdown, for the same install. */
  savedFolder: string
}

export interface StartedWith extends StartFolders {
  /** The line that started this install, for the page to show again with a
   *  folder added. Empty where a launcher starts it. */
  startLine: string
}

/** An install that keeps everything in its own storage (Docker's volumes). */
export interface KeptInside extends StartedWith {
  /** The second copy's folder last time, while there is none now. */
  copyFolderBefore: string
}
