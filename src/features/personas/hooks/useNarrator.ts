import { useEffect, useState } from 'react'
import { findSelectedPersona, getPersonas, peekPersonas, subscribePersonas } from '../lib/personas'
import type { Persona, PersonasDocument } from '../lib/personas/types'

/** The personas there are, and the one chosen to write. None chosen is the
 *  built-in Bard. */
export function useNarrator(): { doc: PersonasDocument; selected: Persona | null } {
  const [doc, setDoc] = useState<PersonasDocument>(() => peekPersonas())
  useEffect(() => {
    let cancelled = false
    getPersonas()
      .then((d) => { if (!cancelled) setDoc(d) })
      .catch(() => { /* server unreachable — the bard default still renders */ })
    const unsub = subscribePersonas((d) => { if (!cancelled) setDoc(d) })
    return () => { cancelled = true; unsub() }
  }, [])

  return { doc, selected: findSelectedPersona(doc) }
}
