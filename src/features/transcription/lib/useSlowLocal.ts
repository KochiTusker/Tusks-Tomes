// Will local Whisper run on the processor here, so that a session takes hours?
//
// One answer for every screen that warns about it. It is true only when the
// computer was checked and has no NVIDIA card Whisper can use, and no working
// whisper.cpp build that uses another card. A computer that could not be
// checked, or is still being checked, counts as not slow. In the cloud the "local" engine is the GPU job, so it never is.

import { useEffect, useState } from 'react'
import { apiJson } from '@shared/engine/platform/apiClient'
import { getSystemInfo } from '@/features/maintenance'

export type SlowLocal = { reason: 'no-card' } | { reason: 'old-driver'; driver?: string }

async function hasWorkingWhisperCpp(): Promise<boolean> {
  try {
    const s = await apiJson<{ configured?: boolean; binaryOk?: boolean; modelOk?: boolean; backends?: { cpuOnly?: boolean } | null }>('/api/whisper-cpp/status', {
      errorMode: 'status',
    })
    // A CPU-only build (what official releases are) is as slow as none.
    return Boolean(s.configured && s.binaryOk && s.modelOk && !s.backends?.cpuOnly)
  } catch {
    return false
  }
}

export function useSlowLocalTranscription(cloudGpu: boolean): SlowLocal | null {
  const [slow, setSlow] = useState<SlowLocal | null>(null)
  useEffect(() => {
    let alive = true
    void (async () => {
      const info = await getSystemInfo().catch(() => null)
      const gpu = info?.gpu
      if (!gpu || (gpu.detected && gpu.driverOk !== false)) return
      if (await hasWorkingWhisperCpp()) return
      if (alive) setSlow(gpu.detected ? { reason: 'old-driver', driver: gpu.driver } : { reason: 'no-card' })
    })()
    return () => {
      alive = false
    }
  }, [])
  return cloudGpu ? null : slow
}
