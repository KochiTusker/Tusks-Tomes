/** @vitest-environment jsdom */
import { expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { MODEL_REPLACED_EVENT } from '@/platform/lib/appEvents'
import { useModelReplacedToast } from './useModelReplacedToast'

vi.mock('sonner', () => ({ toast: { warning: vi.fn() } }))

it('names the model that is gone and the one that answered, until it is unmounted', () => {
  const { unmount } = renderHook(() => useModelReplacedToast())
  const fire = () => window.dispatchEvent(new CustomEvent(MODEL_REPLACED_EVENT, { detail: { from: 'model-a', to: 'model-b' } }))
  fire()
  expect(vi.mocked(toast.warning).mock.calls[0][0]).toContain('model-a is no longer offered, so model-b answered instead. Your choice is unchanged.')
  unmount()
  fire()
  expect(toast.warning).toHaveBeenCalledTimes(1)
})
