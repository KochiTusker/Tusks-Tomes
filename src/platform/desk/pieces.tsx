import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon } from "./icons";

/** A page in two columns: what to do, with how things stand beside it. One
 *  column on a phone. */
export function Columns({ main, side }: { main: ReactNode; side: ReactNode }) {
  return (
    <div className="desk-columns">
      <div>{main}</div>
      <div>{side}</div>
    </div>
  );
}

/** One thing on the page. `lead` marks the one to do next. */
export function Card({ title, lead, children }: { title?: string; lead?: boolean; children: ReactNode }) {
  return (
    <section className="desk-card" data-lead={lead || undefined}>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}

/** `go` is the one button a card is for. */
export function Button({ go, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { go?: boolean }) {
  return <button type="button" {...rest} className="desk-button" data-go={go || undefined} />;
}

/** How something stands: a mark and a word, never colour alone. */
export function Status({ tone, children }: { tone: "good" | "warn" | "off"; children: ReactNode }) {
  return (
    <span className="desk-status" data-tone={tone}>
      <Icon name={tone} />
      <span>{children}</span>
    </span>
  );
}

export interface Row {
  id: string;
  /** What it is, when `text` is how it stands. */
  label?: string;
  text: ReactNode;
  /** Said quietly after it. */
  note?: ReactNode;
  onOpen: () => void;
}

/** Things to open, one under the other. */
export function Rows({ rows }: { rows: readonly Row[] }) {
  return (
    <ul className="desk-rows">
      {rows.map(r => (
        <li key={r.id}>
          <button type="button" onClick={r.onOpen}>
            {r.label && <span className="desk-quiet">{r.label}</span>}
            <span>{r.text}</span>
            {r.note && <span className="desk-quiet">{r.note}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Something most people don't need today: its title, how it stands, and the
 *  rest when it is opened. */
export function Fold({ title, now, children }: { title: string; now?: ReactNode; children: ReactNode }) {
  return (
    <details className="desk-fold">
      <summary>
        <span>{title}</span>
        {now && <span className="desk-quiet">{now}</span>}
      </summary>
      <div className="desk-stack">{children}</div>
    </details>
  );
}
