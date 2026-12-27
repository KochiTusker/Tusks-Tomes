import { useCallback, useSyncExternalStore } from "react";

// Choices about how the page looks. Each is kept in this browser, on this
// device, so a phone can read in the dark while the computer stays light.

const listeners = new Set<() => void>();
/** The choices this page is showing. Another tab's change waits for a reload:
 *  redrawing a page somebody is typing in would lose what they typed. */
const shown = new Map<string, string | null>();

function read(key: string): string | null {
  if (!shown.has(key)) {
    try {
      shown.set(key, window.localStorage.getItem(key));
    } catch {
      shown.set(key, null);
    }
  }
  return shown.get(key) ?? null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) shown.clear();
  };
}

/** One look choice, shared by everything on the page that shows it. The first
 *  allowed value is what it is until somebody chooses. */
export function useLookChoice<T extends string>(key: string, allowed: readonly T[]): [T, (value: T) => void] {
  const value = useSyncExternalStore(subscribe, () => {
    const saved = read(key);
    return allowed.find(a => a === saved) ?? allowed[0];
  });
  const choose = useCallback(
    (next: T) => {
      shown.set(key, next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // The browser won't store it: it holds for this visit.
      }
      for (const listener of listeners) listener();
    },
    [key]
  );
  return [value, choose];
}

export const READING_COLOURS = ["device", "light", "dark"] as const;
export type ReadingColours = (typeof READING_COLOURS)[number];
export const useReadingColours = () => useLookChoice<ReadingColours>("desk:reading", READING_COLOURS);

const MOTION = ["on", "off"] as const;
export const useBackgroundMotion = () => useLookChoice("desk:motion", MOTION);

const DARK = "(prefers-color-scheme: dark)";

function watchDevice(listener: () => void): () => void {
  const query = window.matchMedia?.(DARK);
  query?.addEventListener("change", listener);
  return () => query?.removeEventListener("change", listener);
}

/** Light or dark, as the reading page should be drawn now. */
export function useReadingShade(): "light" | "dark" {
  const [choice] = useReadingColours();
  const device = useSyncExternalStore(watchDevice, () => (window.matchMedia?.(DARK).matches ? "dark" : "light"));
  return choice === "device" ? device : choice;
}
