import type { Backend } from '../../../../../shared/contracts/localLLM.js'

// Port-based heuristic for "what API does this local runner speak?" —
// used to pick a request path / body shape, NOT to authorise credential
// attachment. The credential check happens separately in the probe
// runner via host-equality against the stored Unsloth baseUrl, so a
// hostile baseUrl that merely runs on :8888 cannot harvest the user's
// stored bearer.
//
// Substring scans on `baseUrl.toLowerCase()` previously matched a
// public host with the right port baked in (e.g. http://attacker:8888/);
// the parsed URL.port check below is exact.
export function backendForBaseUrl(baseUrl: string): Backend | 'unknown' {
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return 'unknown'
  }
  switch (url.port) {
    case '11434':
      return 'ollama'
    case '1234':
      return 'lmstudio'
    case '8080':
      return 'llamacpp'
    case '8888':
      return 'unsloth'
    default:
      return 'unknown'
  }
}
