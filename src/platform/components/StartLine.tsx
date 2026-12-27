// Giving Tomes a folder of the computer when it keeps everything inside Docker.
// Docker takes a folder only from outside, so with a one-line start the page
// writes the new line and the person pastes it; with a launcher, the launcher
// opens a folder window.
import { useId, useState } from 'react'
import { toast } from 'sonner'
import type { StartedWith } from '@shared/contracts/keptInside'
import { cleanFolder, exampleFolder, folderProblem, startLineWith } from '@shared/lib/startLine'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'

const WHAT = {
  copy: { folder: 'copyFolder', label: 'Folder for the second copy', launcher: ['Choose-Output-Folder.bat', 'Choose Output Folder.command', 'choose-output'] },
  notes: { folder: 'notesFolder', label: 'Folder your notes are in', launcher: ['Choose-Obsidian-Vault.bat', 'Choose Obsidian Vault.command', 'choose-vault'] },
  output: { folder: 'outputFolder', label: 'Output folder', launcher: ['Choose-Output-Folder.bat', 'Choose Output Folder.command', 'choose-output'] },
} as const

/** The line this install is started and updated with, for this computer. */
export const lineFor = (started: StartedWith): string | null => startLineWith(started.startLine, started, { windows: onWindows(), port: window.location.port })

export function CopyLine({ line }: { line: string | null }) {
  if (line === null) return <p>One of your folders has a hidden character in its name, so Tomes can&apos;t write the line. Rename that folder, then choose it again.</p>
  return (
    <>
      <code className="block whitespace-pre-wrap break-all rounded-md border border-border bg-muted p-2 text-xs">{line}</code>
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          // A page opened over plain http from another computer has no clipboard at all.
          void Promise.resolve().then(() => navigator.clipboard.writeText(line)).then(
            () => toast.success('Copied.'),
            () => toast.error("Couldn't copy. Select the line instead."),
          )
        }
      >
        Copy the line
      </Button>
    </>
  )
}

const onWindows = () => /win/i.test(navigator.platform)

export function StartLine({ inside, which }: { inside: StartedWith & { copyFolderBefore?: string }; which: keyof typeof WHAT }) {
  const { folder, label, launcher } = WHAT[which]
  const [typed, setTyped] = useState(inside[folder] || (which === 'copy' ? (inside.copyFolderBefore ?? '') : ''))
  const id = useId()

  if (!inside.startLine)
    return (
      <p>
        In the folder you start Tomes from, open <code>{launcher[0]}</code> (Windows), <code>{launcher[1]}</code> (Mac) or run{' '}
        <code>./tomes.sh {launcher[2]}</code> (Linux). Pick the folder, and Tomes restarts with it.
      </p>
    )

  const windows = onWindows()
  const chosen = cleanFolder(typed)
  const problem = chosen ? folderProblem(chosen, windows) : null
  return (
    <ol className="list-decimal space-y-3 pl-5">
      <li className="space-y-1.5">
        <label htmlFor={id} className="block">{label}</label>
        <Input id={id} value={typed} placeholder={exampleFolder(windows)} onChange={(e) => setTyped(e.target.value)} aria-describedby={`${id}-help`} />
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {problem ?? (windows ? 'The folder has to exist. In File Explorer, right-click it and choose Copy as path, then paste it here.' : 'The folder has to exist. Paste its full address here.')}
        </p>
      </li>
      <li className="space-y-1.5">
        <p>Copy this line.</p>
        {chosen && !problem ? (
          <CopyLine line={lineFor({ ...inside, [folder]: chosen })} />
        ) : (
          <p className="text-xs text-muted-foreground">It appears here once you have named the folder.</p>
        )}
      </li>
      <li>In Docker Desktop, open Terminal (at the bottom), paste it and press Enter. Tomes restarts with the folder. Nothing you made is touched.</li>
    </ol>
  )
}
