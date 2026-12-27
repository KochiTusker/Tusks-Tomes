import { toast } from 'sonner'
import { exportChronicleToVault } from '@/features/lore'
import { buildMarkdown, type MarkdownArgs } from '@shared/engine/pipeline/chronicleMarkdown'

/** Puts the chronicle, and all that was made with it, where Tusk's Vault reads. */
export async function sendToVault(written: MarkdownArgs): Promise<void> {
  const { campaign, sessionNumber } = written
  try {
    const result = await exportChronicleToVault({ campaign, sessionNumber, content: buildMarkdown(written) })
    toast.success(`Pushed to Vault: ${result.relativeToVault}`)
  } catch (err) {
    toast.error(`Send to Vault failed: ${(err as Error).message}`)
  }
}
