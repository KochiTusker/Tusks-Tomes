import { useEffect, useRef, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { useBackgroundMotion } from "./prefs";

export interface Place<T extends string> {
  id: T;
  label: string;
  icon: IconName;
}

interface Props<T extends string> {
  name: string;
  /** The crest, beside the name. */
  mark: ReactNode;
  places: ReadonlyArray<Place<T>>;
  current: T;
  onGo: (place: T) => void;
  /** What every page is about just now, such as the open campaign: under the
   *  name, or a bar below it on a phone. */
  about?: ReactNode;
  /** Small links that belong to no page: foot of the menu, or beside the
   *  name on a phone. */
  extra?: ReactNode;
  /** The app's own moving background. */
  backdrop: ReactNode;
  /** Shown above every page: something needs the user. */
  alerts?: ReactNode;
  children: ReactNode;
}

/** The page around every screen: a menu at the side, or along the bottom on a
 *  phone, and one titled page beside it. */
export function Frame<T extends string>({ name, mark, places, current, onGo, about, extra, backdrop, alerts, children }: Props<T>) {
  const [motion] = useBackgroundMotion();
  const page = useRef<HTMLElement>(null);
  const shown = useRef(current);
  // A new page starts at its top, wherever the last one was scrolled to.
  useEffect(() => {
    if (shown.current === current) return;
    shown.current = current;
    window.scrollTo(0, 0);
  }, [current]);

  return (
    <div className="desk-frame" data-motion={motion}>
      <div className="desk-backdrop" aria-hidden="true">
        {backdrop}
      </div>
      <button type="button" className="desk-skip" onClick={() => page.current?.focus()}>
        Skip the menu
      </button>
      <div className="desk-side">
        <div className="desk-brand">
          {mark}
          <span>{name}</span>
        </div>
        {about && <div className="desk-about">{about}</div>}
        <nav className="desk-menu" aria-label={name}>
          <ul>
            {places.map(p => (
              <li key={p.id}>
                <button type="button" aria-current={p.id === current ? "page" : undefined} onClick={() => onGo(p.id)}>
                  <Icon name={p.icon} />
                  {p.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        {extra && <div className="desk-extra">{extra}</div>}
      </div>
      <main className="desk-page" ref={page} tabIndex={-1}>
        {alerts}
        <h1 className="desk-title">{places.find(p => p.id === current)?.label}</h1>
        {children}
      </main>
    </div>
  );
}
