// Client for /api/speakers, who plays whom: the Speakers card, the names
// beside a recording and the AI requests all read this one copy.

import type { SpeakersDocument } from '../../contracts/speakers.js'
import { createDocClient } from '../platform/docClient.js'

const client = createDocClient<SpeakersDocument>({
  path: '/api/speakers',
  normalise: (doc) => ({
    version: 1,
    speakers: doc.speakers ?? [],
  }),
})

export const getSpeakers = client.get
export const latestSpeakers = client.latest
export const putSpeakers = client.put
export const subscribeSpeakers = client.subscribe
