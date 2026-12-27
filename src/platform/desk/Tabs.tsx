import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";

interface Props<T extends string> {
  /** What the tabs are of, for a screen reader. */
  label: string;
  tabs: ReadonlyArray<readonly [id: T, text: string]>;
  current: T;
  onGo: (tab: T) => void;
  /** What the current tab holds. */
  children: ReactNode;
}

const STEP: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

/** One thing in a few parts, one shown at a time. */
export function Tabs<T extends string>({ label, tabs, current, onGo, children }: Props<T>) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const at = tabs.findIndex(([tab]) => tab === current);
  const move = (e: KeyboardEvent) => {
    const to = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : e.key in STEP ? (at + STEP[e.key] + tabs.length) % tabs.length : null;
    if (to === null) return;
    e.preventDefault();
    onGo(tabs[to][0]);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  return (
    <>
      <div className="desk-tabs" role="tablist" aria-label={label} ref={list} onKeyDown={move}>
        {tabs.map(([tab, text]) => (
          <button
            key={tab}
            type="button"
            role="tab"
            id={`${id}${tab}`}
            aria-selected={tab === current}
            aria-controls={`${id}panel`}
            tabIndex={tab === current ? 0 : -1}
            onClick={() => onGo(tab)}
          >
            {text}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}panel`} aria-labelledby={`${id}${current}`} className="desk-stack">
        {children}
      </div>
    </>
  );
}
