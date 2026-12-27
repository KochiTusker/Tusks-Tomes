import { useEffect, useRef, useState, type ReactNode } from "react";
import { Choice } from "./Choice";
import { Icon } from "./icons";
import { useReadingColours, useReadingShade } from "./prefs";

/** Light, dark, or whatever the device is set to. The same control on the
 *  reading page and in Settings. */
export function ReadingColoursChoice() {
  const [value, choose] = useReadingColours();
  return (
    <Choice
      label="Reading page colours"
      options={[
        ["device", "Match device"],
        ["light", "Light"],
        ["dark", "Dark"],
      ]}
      value={value}
      onChoose={choose}
    />
  );
}

interface Props {
  back: { label: string; go: () => void };
  /** The writing, with a level 1 heading of its own. */
  children: ReactNode;
}

/** Something long to read. It fills the page beside the menu, and the rest of
 *  the screen it was opened from steps aside. */
export function ReadingPage({ back, children }: Props) {
  // Kept from before this page is drawn over what it was opened from.
  const [from] = useState(() => ({ scrolled: window.scrollY, pressed: document.activeElement }));
  const backButton = useRef<HTMLButtonElement>(null);
  // It starts at its top, and going back returns to the same place.
  useEffect(() => {
    window.scrollTo(0, 0);
    backButton.current?.focus({ preventScroll: true });
    return () => {
      window.scrollTo(0, from.scrolled);
      if (from.pressed instanceof HTMLElement && from.pressed.isConnected) from.pressed.focus({ preventScroll: true });
    };
  }, [from]);
  return (
    <div className="desk-paper" data-shade={useReadingShade()}>
      <div className="desk-readbar">
        <button type="button" className="desk-link" ref={backButton} onClick={back.go}>
          <Icon name="back" />
          {back.label}
        </button>
        <ReadingColoursChoice />
      </div>
      <article className="desk-tale">{children}</article>
    </div>
  );
}
