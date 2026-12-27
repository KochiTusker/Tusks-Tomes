// Whether an OpenRouter model is up to Campaign Wrapped's reading. Hundreds can
// be typed there, and many can't do it. No model was graded on the reading
// itself: collecting the quotes is the step most like it, so its grades and its
// limits are used.

import { isTextPipelineModel, type OpenRouterModelInfo } from '@/features/providers'
import { buildPhaseOptions, comparePhaseOptions, MEASURED_GRADES } from '@/features/routing'

const NAMED = 2

/** `trouble`: why not to use this one, or null. `better`: tested ones to use
 *  instead. `offered`: all that can do it, the best known first. */
export type Suits = { trouble: string | null; better: string[]; offered: string[] }

export function suits(modelId: string, catalogue: OpenRouterModelInfo[]): Suits {
  const options = buildPhaseOptions({
    phase: 'phase4',
    cloudKeyOptions: [],
    availability: {},
    openRouterModels: catalogue.filter(isTextPipelineModel),
    measuredGrades: MEASURED_GRADES,
  }).sort(comparePhaseOptions('picks'))
  const able = options.filter((o) => !o.blockedReason)
  const better = able.filter((o) => 'AB'.includes(o.grade) && !o.indirect && !o.pick?.requires && o.modelId !== modelId)
  return { trouble: modelId && catalogue.length ? troubleWith(modelId) : null, better: better.slice(0, NAMED).map((o) => o.modelId), offered: able.map((o) => o.modelId) }

  function troubleWith(id: string): string | null {
    // An ending such as ":nitro" picks who serves it and is not listed itself.
    const same = (m: { id: string }) => m.id === id
    const listed = catalogue.find(same) ?? catalogue.find((m) => m.id === id.replace(/:[^:/]*$/, ''))
    if (!listed) return `${id} isn’t in OpenRouter’s list, so it may not answer at all.`
    const option = options.find((o) => o.modelId === listed.id)
    if (!option || option.blockedReason) return `${id} can’t do this: a reading would most likely fail.`
    if (option.grade === 'D' || option.grade === 'F') return `${id} ${option.indirect ? 'is likely to do' : 'did'} badly at collecting quotes, which is much the same work.`
    if (option.grade !== 'untested') return null
    return `${id} hasn’t been tested with Tomes. It may miss things or stop part way.${listed.isFree ? '' : ' You pay for what it uses either way.'}`
  }
}
