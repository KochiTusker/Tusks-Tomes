// The Desk look: the page frame, the reading page and their controls, the same
// in Tusk's Vault and Tusk's Tomes. The original is in Vault; Tomes holds a
// copy. So it uses React and nothing else, and names no colour: each app gives
// its own in its palette file (docs/tooling/design-system.md, "The Desk look").
export { Frame, type Place } from "./Frame";
export { ReadingColoursChoice, ReadingPage } from "./ReadingPage";
export { Choice } from "./Choice";
export { Groups, type Group } from "./Groups";
export { Tabs } from "./Tabs";
export { Button, Card, Columns, Fold, Rows, Status, type Row } from "./pieces";
export { useBackgroundMotion, useLookChoice } from "./prefs";
export { Guides } from "./Guides";
export { linkedGuide, resolvePath, showSection } from "./guideLinks";
export type { Guide, GuideGroup } from "./guideSearch";
