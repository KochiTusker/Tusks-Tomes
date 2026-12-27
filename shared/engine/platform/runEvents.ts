// App events that code able to run with no page raises, through announce() in
// ./runContext.ts. Kept apart from ./appEvents.ts, which needs the page;
// listeners import them from there with the rest.

/** The OpenRouter catalogue was force-refreshed and came back with models.
 *  Several surfaces show it (the routing editor, the model browser, the Claude
 *  Code slot which is derived from it), and any of them can trigger the
 *  refresh, so each listens rather than trusting its own copy. */
export const CATALOGUE_REFRESHED_EVENT = 'sbts:catalogue-refreshed'

/** Settings were saved, or a run that was starting found the server could not
 *  read them. The settings-file notice, on every tab, asks again. */
export const SETTINGS_CHANGED_EVENT = 'sbts:settings-changed'

/** A model is no longer offered, and another one answered in its place. The
 *  saved choice is left as it is. */
export const MODEL_REPLACED_EVENT = 'sbts:model-replaced'
export type ModelReplaced = { from: string; to: string }
