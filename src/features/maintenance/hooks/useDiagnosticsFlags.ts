// The Diagnostics toggles as React state. The flags themselves, and the log
// they steer, are in ../lib/verboseLog.ts, which loads no React so the
// chronicle run's code can use it.

import { useEffect, useState } from 'react'
import {
  FILE_LOGGING_CHANGED_EVENT,
  PERSIST_BLOCKED_CHUNKS_CHANGED_EVENT,
  TERMINAL_FORWARDING_CHANGED_EVENT,
  VERBOSE_CHANGED_EVENT,
  isFileLogging,
  isPersistingBlockedChunks,
  isTerminalForwarding,
  isVerbose,
  setFileLogging,
  setPersistBlockedChunks,
  setTerminalForwarding,
  setVerbose,
} from '../lib/verboseLog'

/** React hook for the "Forward to dev-server terminal" toggle. */
export function useTerminalForwarding(): [boolean, (on: boolean) => void] {
  const [flag, setFlag] = useState(() => isTerminalForwarding())
  useEffect(() => {
    if (typeof window === 'undefined') return
    function onChange() { setFlag(isTerminalForwarding()) }
    window.addEventListener(TERMINAL_FORWARDING_CHANGED_EVENT, onChange)
    window.addEventListener('storage', onChange)
    return () => {
      window.removeEventListener(TERMINAL_FORWARDING_CHANGED_EVENT, onChange)
      window.removeEventListener('storage', onChange)
    }
  }, [])
  return [flag, (on: boolean) => { void setTerminalForwarding(on); setFlag(on) }]
}

/** React hook for the "Also write to diagnostics.log" toggle. */
export function useFileLogging(): [boolean, (on: boolean) => void] {
  const [flag, setFlag] = useState(() => isFileLogging())
  useEffect(() => {
    if (typeof window === 'undefined') return
    function onChange() { setFlag(isFileLogging()) }
    window.addEventListener(FILE_LOGGING_CHANGED_EVENT, onChange)
    window.addEventListener('storage', onChange)
    return () => {
      window.removeEventListener(FILE_LOGGING_CHANGED_EVENT, onChange)
      window.removeEventListener('storage', onChange)
    }
  }, [])
  return [flag, (on: boolean) => { void setFileLogging(on); setFlag(on) }]
}

/** React hook for the "Persist blocked-chunk text" toggle. */
export function usePersistBlockedChunks(): [boolean, (on: boolean) => void] {
  const [flag, setFlag] = useState(() => isPersistingBlockedChunks())
  useEffect(() => {
    if (typeof window === 'undefined') return
    function onChange() { setFlag(isPersistingBlockedChunks()) }
    window.addEventListener(PERSIST_BLOCKED_CHUNKS_CHANGED_EVENT, onChange)
    window.addEventListener('storage', onChange)
    return () => {
      window.removeEventListener(PERSIST_BLOCKED_CHUNKS_CHANGED_EVENT, onChange)
      window.removeEventListener('storage', onChange)
    }
  }, [])
  return [flag, (on: boolean) => { setPersistBlockedChunks(on); setFlag(on) }]
}

/** React hook for the Settings toggle. Re-renders on flag change so the
 *  UI checkbox stays in sync if someone flips it via DevTools. */
export function useVerboseFlag(): [boolean, (on: boolean) => void] {
  const [flag, setFlag] = useState(() => isVerbose())
  useEffect(() => {
    if (typeof window === 'undefined') return
    function onChange() {
      setFlag(isVerbose())
    }
    window.addEventListener(VERBOSE_CHANGED_EVENT, onChange)
    // Also re-sync on storage events (other tab flipped it).
    window.addEventListener('storage', onChange)
    return () => {
      window.removeEventListener(VERBOSE_CHANGED_EVENT, onChange)
      window.removeEventListener('storage', onChange)
    }
  }, [])
  return [flag, (on: boolean) => { setVerbose(on); setFlag(on) }]
}
