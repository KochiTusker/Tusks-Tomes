export type { Speaker, SpeakersDocument } from '@shared/contracts/speakers'
export { getSpeakers, latestSpeakers, putSpeakers, subscribeSpeakers } from '@shared/engine/corrections/speakers'

// The lookup lives in shared/speakers/identity.ts, where the server uses the
// same one to label a session's tracks.
export { findSpeakerFor } from '@shared/speakers/identity'
