// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PhaseRoutingRow } from './PhaseRoutingRow'

afterEach(cleanup)

const row = (unusable: boolean) => (
  <PhaseRoutingRow
    phase="phase3"
    effectiveModelId="google/gemini-3-pro-image"
    effectiveProviderLabel="OpenRouter"
    overridden
    unusable={unusable}
    open={false}
    onToggle={() => {}}
    onReset={() => {}}
  />
)

describe('PhaseRoutingRow', () => {
  it('says when the saved model cannot write text', () => {
    render(row(true))
    expect(screen.getByText(/can’t write text for this step/)).toBeTruthy()
  })

  it('says nothing otherwise', () => {
    render(row(false))
    expect(screen.queryByText(/can’t write text/)).toBeNull()
  })
})
