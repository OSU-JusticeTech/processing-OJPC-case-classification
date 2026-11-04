import { render, screen, within } from '@testing-library/react'
import ApplicationSummary from '../../../src/pages/upload/ApplicationSummary.jsx'
import { uiCase } from '../../fixtures.js'

function countFor(label) {
  const row = screen.getByRole('row', { name: new RegExp(label) })
  return within(row).getAllByRole('cell')[1].textContent
}

const cases = [
  uiCase({ id: 'cp-1', courtForm: 'COMMON_PLEAS' }),
  uiCase({ id: 'cp-2', courtForm: 'COMMON_PLEAS' }),
  uiCase({ id: 'muni-1', courtForm: 'MUNICIPAL' }),
  uiCase({ id: 'other-1', courtForm: null }),
]

describe('ApplicationSummary', () => {
  it('shows zero everywhere when nothing is selected', () => {
    render(<ApplicationSummary cases={cases} selectedCaseIds={[]} />)

    expect(countFor('Hamilton County Common Pleas')).toBe('0')
    expect(countFor('Hamilton County Municipal Court')).toBe('0')
    expect(countFor('Others')).toBe('0')
    expect(countFor('Total Applications')).toBe('0')
  })

  it('counts only selected cases per court', () => {
    render(
      <ApplicationSummary cases={cases} selectedCaseIds={['cp-1', 'cp-2', 'other-1']} />,
    )

    expect(countFor('Hamilton County Common Pleas')).toBe('2')
    expect(countFor('Hamilton County Municipal Court')).toBe('0')
    expect(countFor('Others')).toBe('1')
    expect(countFor('Total Applications')).toBe('3')
  })
})
