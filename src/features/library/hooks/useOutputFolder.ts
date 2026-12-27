import { useEffect, useState } from 'react'
import { getLoreStatus } from '@/features/lore'

/** Where what Tomes saves lands: a `folder` the user can open, `inside` Docker
 *  where they can't, or `none` chosen. Null until it is known. */
export function useOutputFolder(): 'folder' | 'inside' | 'none' | null {
  const [output, setOutput] = useState<'folder' | 'inside' | 'none' | null>(null)
  useEffect(() => {
    let gone = false
    void getLoreStatus()
      .then(({ found, inside }) => !gone && setOutput(inside ? 'inside' : found ? 'folder' : 'none'))
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [])
  return output
}
