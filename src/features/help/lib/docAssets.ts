// Docs embed their diagrams with paths relative to the markdown file, e.g.
// `../assets/diagrams/phases.svg` from docs/chronicling/. That is what makes
// the same file render on GitHub and on the docs site. The Help tab shows the
// markdown at the app's own URL, where a relative path would resolve against
// the page instead of the file, so it is rewritten here to the absolute
// /docs/assets/... path the server serves (server/features/help/routes/docsAssets.ts).

import { resolvePath } from '@/platform/desk'

const ASSETS = '/docs/assets/'

const ON_GITHUB = 'https://github.com/KochiTusker/Tusks-Tomes/blob/main/'

/** Where a link in the doc at `docPath` leads when Help doesn't hold the file:
 *  a file of the project is on GitHub, and anything else is as written. */
export function docFileUrl(docPath: string, link: string): string {
  const file = resolvePath(docPath, link)
  return file === null ? link : ON_GITHUB + file
}

/**
 * Resolve an image `src` found in the doc at `docPath` (repo-relative, e.g.
 * `docs/chronicling/how-the-phases-work.md`). Returns the absolute app path
 * when the image lives under docs/assets, and `src` unchanged otherwise, so
 * anything this does not understand behaves exactly as it did before.
 */
export function resolveDocAsset(docPath: string, src: string): string {
  const resolved = `/${resolvePath(docPath, src) ?? ''}`
  return resolved.startsWith(ASSETS) ? resolved : src
}
