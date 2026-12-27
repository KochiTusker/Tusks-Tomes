// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CopyLine, lineFor } from './StartLine'

const STARTED = { startLine: 'docker compose up', copyFolder: '', notesFolder: '/a/Notes', outputFolder: '', savedFolder: '' }

describe('the line to copy', () => {
  it('is shown with its button', () => {
    render(<CopyLine line={lineFor(STARTED)} />)
    expect(screen.getByText(/TOMES_OBSIDIAN_VAULT='\/a\/Notes'/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy the line' })).toBeTruthy()
  })

  it('is not written for a folder with a hidden character in its name', () => {
    render(<CopyLine line={lineFor({ ...STARTED, notesFolder: '/a/No\u007ftes' })} />)
    expect(screen.getByText(/hidden character in its name/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy the line' })).toBeNull()
  })
})
