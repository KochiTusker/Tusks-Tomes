import { sameHeading, type Guide } from "./guideSearch";

/** The repo path a link written in the file at `from` points to, or null when
 *  it isn't a path relative to that file. */
export function resolvePath(from: string, link: string): string | null {
  if (!link || /^([a-z][a-z0-9+.-]*:|\/|#)/i.test(link)) return null;
  const parts = from.split("/").slice(0, -1);
  for (const part of link.split(/[?#]/)[0].split("/")) {
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** The guide a link in `from` leads to, and the heading in it, or null when it
 *  leads out of the guides. */
export function linkedGuide(from: Guide, link: string, guides: readonly Guide[]): { guide: Guide; section: string | null } | null {
  const [, section] = link.split("#");
  const path = link.startsWith("#") ? from.path : resolvePath(from.path, link);
  const guide = guides.find(g => g.path === path);
  return guide ? { guide, section: section ? decodeURIComponent(section) : null } : null;
}

/** Shows the heading in a guide on the page, unfolding what it is in, or the
 *  guide's start when it has no such heading. `section` is the heading's words,
 *  or the end of a link to it. */
export function showSection(page: HTMLElement, section: string): void {
  const wanted = sameHeading(section);
  const heading = [...page.querySelectorAll<HTMLElement>("h2, h3, h4, summary, h1")].find(h => sameHeading(h.textContent ?? "") === wanted);
  if (!heading) return window.scrollTo(0, 0);
  for (let fold = heading.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) fold.open = true;
  heading.scrollIntoView();
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}
