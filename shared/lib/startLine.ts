// The line a person pastes into a terminal to start Tomes, with the folders of
// their computer that it should see. A folder can only be given to Docker from
// outside, so the page writes the line and the person runs it.

import type { StartFolders } from '../contracts/keptInside.js'

/** A pasted folder address as it is meant: Windows' "Copy as path" puts it in quotes. */
export const cleanFolder = (typed: string): string => typed.trim().replace(/^(["'])(.*)\1$/, '$2').trim()

export const exampleFolder = (windows: boolean): string => (windows ? 'D:\\Tomes' : '/Volumes/Backup/Tomes')

/** Characters a folder's name may not bring into the line. A terminal acts on
 *  some when they are pasted (delete takes back what stands before it), and the
 *  others hide what the line says. The two joiners stay: words and emoji use them. */
const HIDDEN = /[\p{Cc}\p{Zl}\p{Zp}]|(?![\u200c\u200d])\p{Cf}/u

/** What is wrong with a folder's address, or null when it can be used. */
export function folderProblem(folder: string, windows: boolean): string | null {
  if (HIDDEN.test(folder)) return 'That address has a line break or a hidden character in it. Type it instead of pasting it.'
  if (windows ? /^[A-Za-z]:[\\/]/.test(folder) : folder.startsWith('/')) return null
  return `Paste the folder's full address, such as ${exampleFolder(windows)}.`
}

/** `line` with the folders set before it. All are always named in PowerShell,
 *  where one from an earlier line in the same window would still count. Null
 *  when a folder can't be named in a line, whoever chose it. */
export function startLineWith(line: string, { copyFolder, notesFolder, outputFolder, savedFolder }: StartFolders, { windows, port }: { windows: boolean; port: string }): string | null {
  if ([copyFolder, notesFolder, outputFolder, savedFolder].some((folder) => HIDDEN.test(folder))) return null
  const settings: Array<[string, string]> = [
    ['TOMES_COPY_DIR', copyFolder],
    ['TOMES_OBSIDIAN_VAULT', notesFolder],
    ['TOMES_LORE_DIR', outputFolder],
    ['TOMES_SAVED_DIR', savedFolder],
  ]
  if (port && port !== '5180') settings.push(['TOMES_PORT', port])
  if (windows) {
    // PowerShell also ends a quoted text at a typographic quote.
    const quoted = (text: string) => `'${text.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`
    return [...settings.map(([name, value]) => `$env:${name}=${quoted(value)}`), line].join('; ')
  }
  const quoted = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`
  return [...settings.filter(([, value]) => value).map(([name, value]) => `${name}=${quoted(value)}`), line].join(' ')
}
