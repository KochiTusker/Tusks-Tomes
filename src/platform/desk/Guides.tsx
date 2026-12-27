import { useId, useMemo, useState } from "react";
import { guideSearch, type Guide, type GuideGroup } from "./guideSearch";

interface Props {
  groups: readonly GuideGroup[];
  /** `section` is the heading to open it at, or null for its start. */
  onOpen: (guide: Guide, section: string | null) => void;
}

const stamp = ({ edited, checked }: Guide) =>
  [edited && `Edited ${edited}`, checked && `Checked for ${checked}`].filter(Boolean).join(" · ");

/** Every guide, by what someone is trying to do, under a search that reads all
 *  of them. */
export function Guides({ groups, onOpen }: Props) {
  const [words, setWords] = useState("");
  const searchId = useId();
  const asked = words.trim();
  const searching = asked.length > 1;
  // Read once, the first time somebody searches.
  const [wanted, setWanted] = useState(false);
  const search = useMemo(() => (wanted ? guideSearch(groups) : null), [wanted, groups]);
  const found = useMemo(() => (searching && search ? search(asked) : []), [searching, search, asked]);

  return (
    <div className="desk-guides">
      <label className="desk-hidden" htmlFor={searchId}>
        Search the guides
      </label>
      <input
        id={searchId}
        type="search"
        className="desk-field"
        placeholder="What do you need help with?"
        value={words}
        onFocus={() => setWanted(true)}
        onChange={e => {
          setWanted(true);
          setWords(e.target.value);
        }}
      />
      <p role="status" className="desk-quiet">
        {searching &&
          (found.length === 0
            ? `Nothing matches "${asked}". Try fewer words, or plainer ones.`
            : `${found.length} ${found.length === 1 ? "guide" : "guides"}, the closest first.`)}
      </p>
      {searching ? (
        <ul className="desk-card desk-rows" hidden={found.length === 0}>
          {found.map(({ guide, section, text }) => (
            <li key={guide.slug}>
              <button type="button" onClick={() => onOpen(guide, section)}>
                <span>
                  {section ?? guide.title}
                  <span className="desk-quiet">{text}</span>
                  <span className="desk-stamp">{[section && `In ${guide.title}`, stamp(guide)].filter(Boolean).join(" · ")}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="desk-card" hidden={searching}>
        {groups.map((group, i) => (
          <details key={group.title} className="desk-fold" open={i === 0}>
            <summary>
              <span>
                {group.title}
                <span className="desk-quiet">{group.about}</span>
              </span>
            </summary>
            <ul className="desk-rows">
              {group.guides.map(guide => (
                <li key={guide.slug}>
                  <button type="button" onClick={() => onOpen(guide, null)}>
                    <span>
                      {guide.title}
                      <span className="desk-quiet">{guide.about}</span>
                      <span className="desk-stamp">{stamp(guide)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </div>
  );
}
