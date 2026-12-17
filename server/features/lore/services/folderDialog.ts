// Cross-platform native "choose a folder" dialog, invoked by the local server
// on the user's own desktop. Used by the Obsidian Vault add-on so users can
// browse to their vault instead of typing an absolute path.
//
// Local-first only: the dialog pops on the machine running the server. In a
// headless / remote setup no GUI is available, so callers must fall back to a
// text input (the UI does). All commands use STATIC prompts — no user input
// reaches the shell.

import { spawn } from 'node:child_process'

export type FolderDialogResult =
  | { ok: true; path: string }
  | { ok: false; reason: 'cancelled' | 'unavailable' | 'error'; detail?: string }

const DEFAULT_PROMPT = 'Select your Obsidian vault folder'

/** Callers pass static strings only: the prompt is interpolated into a
 *  PowerShell / AppleScript command line. */
export type FolderDialogOptions = {
  prompt?: string
  /** Show the "Make New Folder" button in the older Windows folder window
   *  (the Explorer-style one always has New folder). */
  allowNewFolder?: boolean
}
const TIMEOUT_MS = 180_000 // generous — the user has to navigate + click

/** Run a command, resolve with trimmed stdout (or null on non-zero/empty). */
function run(
  command: string,
  args: string[],
  opts: { shell?: boolean } = {},
): Promise<{ code: number | null; stdout: string; stderr: string; spawnError?: string }> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(command, args, { shell: opts.shell ?? false })
    } catch (err) {
      resolve({ code: null, stdout: '', stderr: '', spawnError: (err as Error).message })
      return
    }
    child.stdout?.on('data', (c) => (stdout += String(c)))
    child.stderr?.on('data', (c) => (stderr += String(c)))
    child.on('error', (err) => resolve({ code: null, stdout, stderr, spawnError: err.message }))
    child.on('exit', (code) => resolve({ code, stdout, stderr }))
    setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* */
      }
      // Left open too long: the same as closing it without choosing.
      resolve({ code: null, stdout: '', stderr: 'cancelled' })
    }, TIMEOUT_MS)
  })
}

// Windows' own Explorer-style folder window (IFileOpenDialog with
// FOS_PICKFOLDERS), the one File Explorer's "Open folder" uses, not the small
// tree of WinForms' FolderBrowserDialog. Windows PowerShell 5.1 runs on .NET
// Framework, whose FolderBrowserDialog is that tree, so the dialog is called
// through COM. Should the COM call fail on some build, the tree is the
// fallback: a smaller window beats none. The same script as Tusk's Vault's.
function windowsScript(prompt: string, allowNewFolder: boolean): string {
  // The prompt is a fixed string from the caller; single quotes doubled for
  // PowerShell all the same.
  const p = prompt.replace(/'/g, "''")
  return String.raw`
$ErrorActionPreference = 'Stop'
# The path goes back as UTF-8, so a folder named in any script arrives intact.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms | Out-Null
# An invisible always-on-top owner, so the window opens in front of the
# browser rather than behind it.
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0 }
$owner.Show()
try {
Add-Type -Language CSharp -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class TusksFileOpenDialog {}
[ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface TusksShellItem {
  void BindToHandler(); void GetParent();
  [PreserveSig] int GetDisplayName(uint sigdn, out IntPtr name);
  void GetAttributes(); void Compare();
}
[ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface TusksFileDialog {
  [PreserveSig] int Show(IntPtr parent);
  void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
  void SetOptions(uint fos); void GetOptions(out uint fos);
  void SetDefaultFolder(); void SetFolder(); void GetFolder(); void GetCurrentSelection();
  void SetFileName(); void GetFileName();
  void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
  void SetOkButtonLabel(); void SetFileNameLabel();
  void GetResult(out TusksShellItem item);
}
public static class TusksFolderWindow {
  public static string Pick(string title, IntPtr owner) {
    var d = (TusksFileDialog)new TusksFileOpenDialog();
    uint o; d.GetOptions(out o);
    d.SetOptions(o | 0x20 | 0x40); // FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM
    d.SetTitle(title);
    if (d.Show(owner) != 0) return "";
    TusksShellItem item; d.GetResult(out item);
    IntPtr p; if (item.GetDisplayName(0x80058000, out p) != 0) return ""; // SIGDN_FILESYSPATH
    try { return Marshal.PtrToStringUni(p); } finally { Marshal.FreeCoTaskMem(p); }
  }
}
"@
  [Console]::Out.Write([TusksFolderWindow]::Pick('${p}', $owner.Handle))
} catch {
  $f = New-Object System.Windows.Forms.FolderBrowserDialog
  $f.Description = '${p}'
  $f.ShowNewFolderButton = ${allowNewFolder ? '$true' : '$false'}
  if ($f.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($f.SelectedPath) }
}
`
}

async function pickWindows(prompt: string, allowNewFolder: boolean): Promise<FolderDialogResult> {
  // -STA: COM dialogs need a single-threaded apartment. The script goes in
  // encoded, so no quoting rule of any shell is involved.
  const encoded = Buffer.from(windowsScript(prompt, allowNewFolder), 'utf16le').toString('base64')
  const r = await run('powershell', ['-NoProfile', '-STA', '-NonInteractive', '-EncodedCommand', encoded])
  if (r.spawnError) return { ok: false, reason: 'unavailable', detail: r.spawnError }
  const p = r.stdout.trim()
  return p ? { ok: true, path: p } : { ok: false, reason: 'cancelled' }
}

async function pickMac(prompt: string): Promise<FolderDialogResult> {
  // osascript: returns POSIX path, or errors (-128) on user cancel.
  const r = await run('osascript', [
    '-e',
    `POSIX path of (choose folder with prompt "${prompt.replace(/["\\]/g, '')}")`,
  ])
  if (r.spawnError) return { ok: false, reason: 'unavailable', detail: r.spawnError }
  const p = r.stdout.trim()
  if (p) return { ok: true, path: p }
  // User cancel surfaces as a non-zero exit with "User canceled" on stderr.
  return { ok: false, reason: /cancel/i.test(r.stderr) ? 'cancelled' : 'error', detail: r.stderr.trim() || undefined }
}

async function pickLinux(prompt: string): Promise<FolderDialogResult> {
  // Prefer zenity, then kdialog. Both are common but neither is guaranteed.
  const zen = await run('zenity', ['--file-selection', '--directory', `--title=${prompt}`])
  if (!zen.spawnError) {
    const p = zen.stdout.trim()
    if (p) return { ok: true, path: p }
    return { ok: false, reason: 'cancelled' }
  }
  const kd = await run('kdialog', ['--getexistingdirectory', process.env.HOME ?? '/'])
  if (!kd.spawnError) {
    const p = kd.stdout.trim()
    if (p) return { ok: true, path: p }
    return { ok: false, reason: 'cancelled' }
  }
  return {
    ok: false,
    reason: 'unavailable',
    detail: 'No GUI folder dialog found (install zenity or kdialog, or paste the path manually).',
  }
}

/** Can this server show a folder window to the person using it? Windows and
 *  macOS always have a desktop; Linux only with a display server. A cloud
 *  host or a container has none, and the card then opens the browser's own
 *  folder window instead. */
export function canOpenFolderWindow(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (platform === 'win32' || platform === 'darwin') return true
  return !!((env.DISPLAY ?? '').trim() || (env.WAYLAND_DISPLAY ?? '').trim())
}

/** Open the OS folder-picker and return the chosen absolute path. */
export async function pickFolder(opts: FolderDialogOptions = {}): Promise<FolderDialogResult> {
  const prompt = opts.prompt ?? DEFAULT_PROMPT
  if (!canOpenFolderWindow()) {
    return { ok: false, reason: 'unavailable', detail: 'This computer has no screen to show a folder window on.' }
  }
  try {
    if (process.platform === 'win32') return await pickWindows(prompt, opts.allowNewFolder ?? false)
    if (process.platform === 'darwin') return await pickMac(prompt)
    return await pickLinux(prompt)
  } catch (err) {
    return { ok: false, reason: 'error', detail: (err as Error).message }
  }
}
