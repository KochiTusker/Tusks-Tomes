// Gemini capability-tier classification, shared by the probe and the known-model
// validator on the server and by the model picker in the browser. Deliberately a
// leaf module with no imports: the server's knownModels already imports the
// probe's cache reader, so putting this anywhere that imports either creates an
// import cycle.

/** Coarse Gemini capability tier, used both to group the picker dropdown and
 *  to prioritise which models the probe spends its budget on.
 *
 *  'other' is not a failure state: it is the bucket for a family Google
 *  ships under a name we have never seen. Those models still get probed and
 *  still reach the dropdown, under an "Uncategorised" heading. That is the
 *  point: a naming scheme we did not predict must degrade to "shown,
 *  unclassified", never to "silently absent". */
export type GeminiModelTier = 'pro-plus' | 'pro' | 'flash' | 'flash-lite' | 'other'

/** Classify a Gemini model id into a tier.
 *
 *  Order is load-bearing. Every flash-lite id also contains 'flash'
 *  ('gemini-2.5-flash-lite', 'gemini-flash-lite-latest'), so 'lite' has to be
 *  tested first or flash-lite collapses into flash and the cheapest tier
 *  disappears from the picker. */
export function classifyGeminiTier(modelId: string): GeminiModelTier {
  const m = (modelId || '').toLowerCase()
  if (!m) return 'other'
  if (m.includes('lite')) return 'flash-lite'
  if (m.includes('flash')) return 'flash'
  if (m.includes('pro')) return 'pro'
  const element = m.match(GEMINI_ELEMENT_RE)
  if (element) return GEMINI_ELEMENT_TIERS[element[1]]
  return 'other'
}

/** Gemini 4 dropped the Flash/Pro words and named its models after elements.
 *  Each name maps onto the tier it is priced and positioned as, so the picker
 *  can still say "this is the Flash-class one":
 *    - Hydrogen: the fast, cheap everyday model, Google's upgrade path from
 *      3.8 Flash ($1.50 / $7.50 per million at launch).
 *    - Helium: Hydrogen's successor at the same price, named with no number.
 *    - Neon: between Hydrogen and the frontier pair ($3 / $15), so Pro.
 *    - Carbon and Argon: the frontier reasoning models ($4 / $20). They get
 *      their own Pro+ heading so choosing the most expensive Gemini models is
 *      a deliberate pick, not something that happens by scanning the Pro list.
 *  Only these element names reach Pro+; no word in an id is guessed into it.
 *
 *  Without this every Gemini 4 id landed in 'other', which the probe tests
 *  LAST — and past its budget, a model that is never probed never reaches a
 *  dropdown that lists only probed models. An unknown element name still
 *  falls through to 'other' rather than being guessed. */
const GEMINI_ELEMENT_TIERS: Record<string, GeminiModelTier> = {
  hydrogen: 'flash',
  helium: 'flash',
  neon: 'pro',
  carbon: 'pro-plus',
  argon: 'pro-plus',
}
const GEMINI_ELEMENT_RE = /(?:^|[-/])gemini-(?:\d+(?:\.\d+)?-)?(hydrogen|helium|neon|carbon|argon)(?:-|$)/

/** True for a Gemini catalogue entry that answers `generateContent` but
 *  cannot do the pipeline's job: text in, prose out. Image (`-image`,
 *  Nano Banana), speech (`-tts`, `transcribe`, native audio, live and
 *  live-translate), music (Lyria), embeddings, world and robotics models, and
 *  the agent endpoints (Deep Research, Antigravity, AQA).
 *
 *  Google's catalogue grew to around seventy entries, most of them these.
 *  Probing them spent the probe budget before the Flash-Lite tier was
 *  reached, and the ones that answered appeared in the picker as Flash or Pro
 *  choices that would fail mid-run. A name this list does not know is NOT
 *  specialty: an unfamiliar family must still be probed and shown, under
 *  "Uncategorised" if nothing else. */
export function isSpecialtyGeminiModel(modelId: string): boolean {
  const m = (modelId || '').toLowerCase()
  return SPECIALTY_WORD_RE.test(m) || SPECIALTY_FAMILY_RE.test(m)
}
const SPECIALTY_WORD_RE =
  /(?:^|-)(?:image|tts|live|native-audio|transcribe|translate|embedding|computer-use|robotics)(?:-|$)/
const SPECIALTY_FAMILY_RE =
  /(?:^|-)(?:nano-banana|lyria|imagen|veo|genie|aqa|deep-research|antigravity|omni)(?:-|$)/

/** Version number in a Gemini id (`gemini-3.8-flash` → 3.8), or 0 for an
 *  unversioned alias. Used to put the newest model of a tier first, both in
 *  the probe's budget and in the picker. */
export function geminiVersionOf(modelId: string): number {
  const id = (modelId || '').toLowerCase()
  const m = id.match(/gemini-(\d+(?:\.\d+)?)-/)
  if (m) return parseFloat(m[1])
  // Helium carries no number but came after Gemini 4 Hydrogen.
  return /gemini-helium(?:-|$)/.test(id) ? 4.1 : 0
}

/** Probe-budget ordering. When the catalog is larger than the probe cap we
 *  truncate, so the tiers the chronicle pipeline actually routes to must be
 *  tested first and 'other' must be tested last. */
export const TIER_PROBE_PRIORITY: Record<GeminiModelTier, number> = {
  'pro-plus': 0,
  pro: 1,
  flash: 2,
  'flash-lite': 3,
  other: 4,
}

/** Display order + headings for the Gemini tier subgroups. 'other' sits last
 *  and is deliberately still shown: a family Google ships under a name we
 *  don't recognise must appear as "Uncategorised", never vanish. */
export const GEMINI_TIER_ORDER: GeminiModelTier[] = ['pro-plus', 'pro', 'flash', 'flash-lite', 'other']

export const GEMINI_TIER_LABELS: Record<GeminiModelTier, string> = {
  'pro-plus': 'Pro+ Tier',
  pro: 'Pro Tier',
  flash: 'Flash Tier',
  'flash-lite': 'Flash Lite Tier',
  other: 'Uncategorised',
}
