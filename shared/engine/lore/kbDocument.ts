/** One lore document as a run reads it. */
export type KBDocument = {
  id: string
  name: string
  type: 'pdf' | 'docx' | 'txt' | 'md'
  text: string
  sizeBytes: number
  addedAt: string
  /** Path relative to Tusks-Lore root (POSIX separators). Only populated
   * for documents sourced from the shared lore folder; legacy
   * localStorage-only docs leave this undefined. */
  relPath?: string
}

/** A lore document as `GET /api/lore/documents` sends it. */
export type LoreDocumentReply = Omit<KBDocument, 'addedAt' | 'relPath'> & { relPath: string; modifiedAt: string }

export function toKbDocument(d: LoreDocumentReply): KBDocument {
  return {
    id: d.id,
    name: d.name,
    type: d.type,
    text: d.text,
    sizeBytes: d.sizeBytes,
    addedAt: d.modifiedAt,
    relPath: d.relPath,
  }
}
