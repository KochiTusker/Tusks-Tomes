import type { Persona, PersonasDocument } from '../../personas/types.js'

/** Find the currently selected persona, or null when bard is active. */
export function findSelectedPersona(doc: PersonasDocument): Persona | null {
  if (!doc.selectedId) return null
  return doc.personas.find((p) => p.id === doc.selectedId) ?? null
}

/** The selected persona's templates for phases 3, 5 and 6. Empty when none is
 *  selected: the pipeline then uses the locked bard prompts. */
export function resolvePersonaTemplates(doc: PersonasDocument) {
  const p = findSelectedPersona(doc)
  if (!p) return { phase3: undefined, phase5: undefined, phase6: undefined }
  return {
    phase3: { cloud: p.prompts.phase3Cloud, local: p.prompts.phase3Local },
    phase5: p.prompts.phase5Local,
    phase6: { cloud: p.prompts.phase6Cloud, local: p.prompts.phase6Local },
  }
}

export type PersonaTemplates = ReturnType<typeof resolvePersonaTemplates>
