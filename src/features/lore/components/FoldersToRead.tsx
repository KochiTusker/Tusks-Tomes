// The folders of the notes, to untick the ones Tomes should leave alone. The
// words are the same as in Tusk's Vault.

import { useState } from 'react'
import { isWithin, leftOutTops, notesWithin, type FolderRow, type FoldersToChoose } from '@shared/contracts/folderChoices'
import { Button } from '@/platform/ui/button'
import { useFoldersToRead } from '../hooks/useFoldersToRead'

const notes = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'note' : 'notes'}`
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

export function FoldersToRead({ seen, onSaved }: { seen: string; onSaved: () => Promise<void> }) {
  const { rows, loose, unsure, unsaved, saving, said, tick, undo, save } = useFoldersToRead(seen, onSaved)
  if (rows.length === 0) return null
  const out = leftOutTops(rows)
  const inside = new Map<string, FolderRow[]>()
  for (const row of rows) inside.set(parentOf(row.path), [...(inside.get(parentOf(row.path)) ?? []), row])
  const names = out.slice(0, 3).map((row) => row.path).join(', ') + (out.length > 3 ? ` and ${out.length - 3} more` : '')

  // Nothing is read until a choice is saved, whatever is ticked.
  const none = unsure !== undefined && unsure.because !== 'left-out-elsewhere'

  return (
    <>
      {unsure && <Unsure {...unsure} busy={saving} onAnswer={(take) => void save(take)} />}
      <details className="rounded-md border border-border">
        <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 px-3 py-2 text-sm">
          <span className="font-semibold">Folders to read</span>
          <span className="break-words text-xs text-muted-foreground">
            {none ? 'None until you save' : unsaved ? 'Not saved yet' : out.length === 0 ? 'All of them' : `Leaving out ${names}`}
          </span>
        </summary>
        <div className="space-y-3 px-3 pb-3 text-sm">
          <p>
            Untick a folder and nothing in it is used: not for names, in the chronicle, in the map of your vault or for links in your session notes. The
            folders inside it go with it. Your files stay as they are.
          </p>
          <ul>
            {(inside.get('') ?? []).map((row) => (
              <Folder key={row.path} row={row} rows={rows} inside={inside} blocked={false} disabled={saving} onTick={tick} />
            ))}
          </ul>
          {loose > 0 && <p className="text-xs text-muted-foreground">{`${notes(loose)} not in any folder, always read.`}</p>}
          <p className="text-xs text-muted-foreground">
            A folder you add or rename later is read until you untick it here. In an Obsidian vault, Tomes starts with templates and other working folders
            unticked. This choice is Tomes' own: Tusk's Vault has the same list, and keeps its own.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={(!unsaved && !unsure) || saving} onClick={() => void save()}>
              {saving ? 'Saving…' : 'Save folders'}
            </Button>
            {unsaved && (
              <Button size="sm" variant="outline" disabled={saving} onClick={undo}>
                Undo changes
              </Button>
            )}
          </div>
          {said && (
            <p role={said.error ? 'alert' : 'status'} className={said.error ? 'text-amber-700 dark:text-amber-300' : 'text-green-700 dark:text-green-300'}>
              {said.text}
            </p>
          )}
        </div>
      </details>
    </>
  )
}

type UnsureProps = NonNullable<FoldersToChoose['unsure']> & {
  busy: boolean
  /** With the folders to read after all. */
  onAnswer: (read: readonly string[]) => void
}

/** Something may have been left out before that the choice here doesn't answer
 *  for. Nothing in question is read until this is answered. */
function Unsure({ because, folders, busy, onAnswer }: UnsureProps) {
  const it = folders.length === 1 ? 'it' : 'them'
  return (
    <div role="alert" className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
      {because === 'record-lost' && (
        <p>
          Tomes can't tell which folders you left out, so it reads none of them. Open <strong>Folders to read</strong>, untick the ones to leave out, then
          press <strong>Save folders</strong>.
        </p>
      )}
      {because === 'left-out-itself' && (
        <>
          <p>You left this whole folder out before, so Tomes reads nothing in it until you say. Choose another folder, or read this one.</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onAnswer([])}>
            Read this folder
          </Button>
        </>
      )}
      {because === 'left-out-elsewhere' && (
        <>
          <p>
            Leave {it} out here too? You left out {folders.length === 1 ? 'a folder of this name' : 'folders of these names'} before, so Tomes reads
            nothing in {it} until you say: <strong className="break-words">{folders.join(', ')}</strong>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => onAnswer([])}>
              Leave {it} out
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onAnswer(folders)}>
              Read {it}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

type FolderProps = {
  row: FolderRow
  rows: readonly FolderRow[]
  inside: ReadonlyMap<string, readonly FolderRow[]>
  /** A folder above it is unticked. */
  blocked: boolean
  disabled: boolean
  onTick: (path: string, read: boolean) => void
}

function Folder({ row, rows, inside, blocked, disabled, onTick }: FolderProps) {
  const [open, setOpen] = useState(false)
  const children = inside.get(row.path) ?? []
  const read = row.read && !blocked
  const some = read && rows.some((other) => !other.read && other.path !== row.path && isWithin(other.path, row.path))
  const folder = nameOf(row.path)
  return (
    <li>
      <div className="flex items-start justify-between gap-3">
        <label className="flex min-h-11 min-w-0 cursor-pointer items-start gap-2 py-2">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0"
            checked={read}
            ref={(box) => {
              if (box) box.indeterminate = some
            }}
            disabled={disabled || blocked}
            onChange={(e) => onTick(row.path, e.target.checked)}
          />
          <span className="min-w-0 break-words">
            {folder}
            <span className="block text-xs text-muted-foreground">
              {notes(notesWithin(rows, row.path))}
              {some && ', some folders inside left out'}
            </span>
          </span>
        </label>
        {children.length > 0 && (
          <button
            type="button"
            className="min-h-11 shrink-0 px-2 text-xs text-muted-foreground underline"
            aria-expanded={open}
            aria-label={`${open ? 'Hide' : 'Show'} the folders inside ${folder}`}
            onClick={() => setOpen(!open)}
          >
            {open ? 'Hide' : `${children.length} inside`}
          </button>
        )}
      </div>
      {open && children.length > 0 && (
        <ul className="border-l border-border pl-5">
          {children.map((child) => (
            <Folder key={child.path} row={child} rows={rows} inside={inside} blocked={!read} disabled={disabled} onTick={onTick} />
          ))}
        </ul>
      )}
    </li>
  )
}
