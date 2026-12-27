import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "./icons";

export interface Group {
  id: string;
  title: string;
  about: string;
  /** Words people search for that the title and `about` don't say. */
  find?: string;
  /** How it is set now, in a word or two. */
  now?: ReactNode;
  page: ReactNode;
}

interface Props {
  groups: readonly Group[];
  /** The group being shown, or null for the list. */
  open: string | null;
  onOpen: (id: string | null) => void;
  /** What the list is of, such as "settings". */
  noun: string;
  /** Between the search and the list. */
  children?: ReactNode;
}

const matches = (group: Group, words: string) => {
  const text = `${group.title} ${group.about} ${group.find ?? ""}`.toLowerCase();
  return words.toLowerCase().split(/\s+/).every(word => text.includes(word));
};

/** A long page as a short list: each group shows how it is set and opens on a
 *  page of its own, with a search over all of them. */
export function Groups({ groups, open, onOpen, noun, children }: Props) {
  const [words, setWords] = useState("");
  const searchId = useId();
  const root = useRef<HTMLDivElement>(null);
  const before = useRef(open);
  // A group opened once stays on the page, hidden, until the whole list goes:
  // something may be running in it, or half typed.
  const [opened, setOpened] = useState<readonly string[]>([]);
  if (open !== null && !opened.includes(open)) setOpened([...opened, open]);

  // To the top of what opened, or back to the row it was opened from.
  useEffect(() => {
    const from = before.current;
    before.current = open;
    if (from === open) return;
    const at = open === null ? `[data-group="${from}"]` : `[data-group-page="${open}"] h2`;
    root.current?.querySelector<HTMLElement>(at)?.focus({ preventScroll: open !== null });
    if (open !== null) window.scrollTo(0, 0);
  }, [open]);

  const found = groups.filter(group => matches(group, words.trim()));
  return (
    <div ref={root}>
      <div className="desk-groups" hidden={open !== null}>
        <label className="desk-hidden" htmlFor={searchId}>
          Search {noun}
        </label>
        <input
          id={searchId}
          type="search"
          className="desk-field"
          placeholder={`Search ${noun}`}
          value={words}
          onChange={e => setWords(e.target.value)}
        />
        {children}
        <ul className="desk-card desk-rows">
          {found.map(group => (
            <li key={group.id}>
              <button type="button" data-group={group.id} onClick={() => onOpen(group.id)}>
                <span>
                  {group.title}
                  <span className="desk-quiet">{group.about}</span>
                </span>
                {group.now && <span className="desk-now">{group.now}</span>}
              </button>
            </li>
          ))}
        </ul>
        <p role="status" className="desk-quiet">
          {found.length === 0 && `Nothing matches "${words.trim()}". Try a plainer word.`}
        </p>
      </div>
      {groups
        .filter(group => opened.includes(group.id))
        .map(group => (
          <div key={group.id} className="desk-groups" data-group-page={group.id} hidden={open !== group.id}>
            <button type="button" className="desk-link" onClick={() => onOpen(null)}>
              <Icon name="back" />
              All {noun}
            </button>
            <h2 tabIndex={-1}>{group.title}</h2>
            {group.page}
          </div>
        ))}
    </div>
  );
}
