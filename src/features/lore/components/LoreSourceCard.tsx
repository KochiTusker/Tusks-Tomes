// Unified "Lore Source" control at the top of the Tome of Lore tab. Shows which
// source grounds chronicles right now — the Tusks-Lore folder or a read-only
// Obsidian vault — and, when the Obsidian add-on is loaded, lets the user switch
// between them in one place. It also chooses or changes the vault itself, through
// the same folder window as the Obsidian Vault Lore card below (pickVaultFolder).
// The detailed vault config (readiness, Mode-B, graphify) stays in that card;
// both POST the same /api/obsidian/config and refresh the shared lore-documents
// cache, so they stay in sync.

import { useCallback, useEffect, useState } from 'react'
import { BookMarked, FolderSearch, FolderTree } from 'lucide-react'
import { toast } from 'sonner'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { refreshLoreDocuments, useLoreDocuments } from '@/features/lore/hooks/useLoreDocuments'
import { startVaultMapPass } from '@/features/lore/lib/vaultMap'
import { Button } from '@/platform/ui/button'
import { pickVaultFolder } from '@/features/lore/lib/browserFolder'

export function LoreSourceCard() {
  const lore = useLoreDocuments()
  const [busy, setBusy] = useState(false)

  const onObsidian = lore.source === 'obsidian-vault'
  const [vaultPath, setVaultPath] = useState('')

  const readConfig = useCallback(async () => {
    const statusRes = await fetch('/api/obsidian/status')
    const cfg = statusRes.ok
      ? ((await statusRes.json()) as { vaultPath: string; modeB: boolean })
      : { vaultPath: '', modeB: false }
    setVaultPath(cfg.vaultPath ?? '')
    return cfg
  }, [])

  useEffect(() => {
    void readConfig().catch(() => undefined)
  }, [readConfig, lore.source])

  /** Opens the folder window and saves the chosen vault, keeping the source
   *  as it is. Answers the path, or null when nothing was chosen. */
  const chooseVault = useCallback(async (): Promise<string | null> => {
    const picked = await pickVaultFolder()
    if (!picked.ok) {
      if (picked.reason !== 'cancelled') toast.error(`Couldn't open the folder window: ${picked.detail ?? picked.reason}`)
      return null
    }
    const cfg = await readConfig()
    const res = await fetch('/api/obsidian/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: onObsidian, vaultPath: picked.path, modeB: cfg.modeB }),
    })
    const body = await res.json()
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
    setVaultPath(picked.path)
    await refreshLoreDocuments()
    if (onObsidian) startVaultMapPass()
    return picked.path
  }, [onObsidian, readConfig])

  const changeVault = useCallback(async () => {
    if (busy) return
    setBusy(true)
    try {
      const path = await chooseVault()
      if (path) toast.success(`Obsidian vault: ${path}`)
    } catch (err) {
      toast.error(`Couldn't save the vault: ${(err as Error).message}`)
    } finally {
      setBusy(false)
    }
  }, [busy, chooseVault])

  // POST the same config endpoint the Settings panel uses, then refresh the
  // shared cache so every surface (this card, the KB view, Settings) re-syncs.
  const setSource = useCallback(
    async (next: 'tusks-lore' | 'obsidian-vault') => {
      if (busy) return
      if (next === 'obsidian-vault' && onObsidian) return
      if (next === 'tusks-lore' && !onObsidian) return
      setBusy(true)
      try {
        // Read the saved vault config so we preserve vaultPath/modeB.
        const cfg = await readConfig()

        if (next === 'obsidian-vault') {
          // No vault yet: choose one now, in the same click.
          if (!cfg.vaultPath) {
            const chosen = await chooseVault()
            if (!chosen) return
            cfg.vaultPath = chosen
          }
          const ok = window.confirm(
            'Use your Obsidian vault for grounding instead of the lore folder?\n\nYour lore folder stays on disk, untouched — switch back anytime.',
          )
          if (!ok) return
        }

        const res = await fetch('/api/obsidian/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enabled: next === 'obsidian-vault',
            vaultPath: cfg.vaultPath,
            modeB: cfg.modeB,
          }),
        })
        const body = await res.json()
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
        await refreshLoreDocuments()
        if (next === 'obsidian-vault') startVaultMapPass()
        toast.success(
          next === 'obsidian-vault'
            ? 'Lore source: Obsidian Vault (read-only).'
            : 'Lore source: lore folder.',
        )
      } catch (err) {
        toast.error(`Couldn't switch lore source: ${(err as Error).message}`)
      } finally {
        setBusy(false)
      }
    },
    [busy, onObsidian, readConfig, chooseVault],
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BookMarked className="h-5 w-5 text-amber-500" />
          Lore Source
        </CardTitle>
        <CardDescription>
          Choose which source grounds your chronicles, and which Obsidian vault to use. Everything
          below reflects the active source; vault readiness and Mode-B are in Obsidian Vault Lore
          below.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div
          role="radiogroup"
          aria-label="Active lore source"
          className="inline-flex rounded-md border border-border bg-muted/40 p-0.5"
        >
          <button
            type="button"
            role="radio"
            aria-checked={!onObsidian}
            disabled={busy}
            onClick={() => void setSource('tusks-lore')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              !onObsidian ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <FolderTree className="h-3.5 w-3.5" /> Lore folder
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={onObsidian}
            disabled={busy}
            onClick={() => void setSource('obsidian-vault')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              onObsidian ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <BookMarked className="h-3.5 w-3.5" /> Obsidian vault
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">Obsidian vault:</span>
          <span className="font-mono">{vaultPath || 'none chosen'}</span>
          <Button variant="outline" size="sm" onClick={() => void changeVault()} disabled={busy}>
            <FolderSearch className="h-3.5 w-3.5" />
            <span className="ml-1">{vaultPath ? 'Change vault…' : 'Choose vault…'}</span>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {onObsidian ? (
            <>
              Active: <strong>Obsidian Vault</strong> (read-only). The lore folder is on standby
              and not used for grounding or processing.
            </>
          ) : (
            <>
              Active: <strong>Lore folder</strong>.{' '}
              {vaultPath ? 'Your Obsidian vault is chosen but not in use.' : 'No Obsidian vault chosen yet.'}
            </>
          )}
        </p>
      </CardContent>
    </Card>
  )
}
