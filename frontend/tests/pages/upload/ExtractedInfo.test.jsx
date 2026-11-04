import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ExtractedInfo from '../../../src/pages/upload/ExtractedInfo.jsx'
import { uiCase } from '../../fixtures.js'

function fieldValue(label) {
  return screen.getByText(label).nextElementSibling.textContent
}

function tableFor(title) {
  return screen.getByRole('heading', { name: title }).parentElement
}

const data = {
  client: { fullName: 'James T.', dateOfBirth: '1989-04-12', aliases: [] },
  cases: [
    uiCase({ id: 'conv-1', caseNumber: 'B-1900000' }),
    uiCase({
      id: 'non-1',
      category: 'NON_CONVICTION',
      caseNumber: 'C-21-CRB-000000',
      charge: 'Theft',
      degree: 'M1',
      court: 'Some Other Court',
      resultDate: null,
      judgeName: '',
      eligible: null,
      action: null,
    }),
  ],
  warnings: [],
}

function renderInfo(props = {}) {
  const onToggleCase = vi.fn()
  render(
    <ExtractedInfo
      data={data}
      selectedCaseIds={['conv-1']}
      onToggleCase={onToggleCase}
      {...props}
    />,
  )
  return { onToggleCase }
}

describe('ExtractedInfo', () => {
  it('shows an empty state before anything is uploaded', () => {
    renderInfo({ data: null })

    expect(screen.getByText(/upload an eligibility spreadsheet/i)).toBeInTheDocument()
    expect(fieldValue('Full name')).toBe('—')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('shows client details with the date as MM/DD/YYYY', () => {
    renderInfo()

    expect(fieldValue('Full name')).toBe('James T.')
    expect(fieldValue('Date of birth')).toBe('04/12/1989')
    expect(fieldValue('Aliases')).toBe('None')
  })

  it('lists aliases when there are some', () => {
    renderInfo({ data: { ...data, client: { ...data.client, aliases: ['Jim T.', 'J. T.'] } } })

    expect(fieldValue('Aliases')).toBe('Jim T.; J. T.')
    expect(fieldValue('Aliases')).toBe('Jim T., J. T.')
  })

  it('shows warnings from the spreadsheet', () => {
    renderInfo({ data: { ...data, warnings: ['Judge name is blank.'] } })

    expect(screen.getByText('Judge name is blank.')).toBeInTheDocument()
  })

  it('splits cases into conviction and non-conviction tables', () => {
    renderInfo()

    expect(within(tableFor('Convictions')).getByText('B-1900000')).toBeInTheDocument()
    expect(within(tableFor('Non-Convictions')).getByText('C-21-CRB-000000')).toBeInTheDocument()
    expect(within(tableFor('Convictions')).queryByText('C-21-CRB-000000')).not.toBeInTheDocument()
  })

  it('says when a table has no cases', () => {
    renderInfo({ data: { ...data, cases: [data.cases[0]] } })

    expect(within(tableFor('Non-Convictions')).getByText(/none in this spreadsheet/i))
      .toBeInTheDocument()
  })

  it('shows a case row with its formatted values', () => {
    renderInfo()
    const row = screen.getByRole('row', { name: /B-1900000/ })

    expect(within(row).getByText('Possession of a Controlled Substance (F5)')).toBeInTheDocument()
    expect(within(row).getByText('03/14/2020')).toBeInTheDocument()
    expect(within(row).getByText('Hon. A. Martinez')).toBeInTheDocument()
    expect(within(row).getByText('Yes')).toBeInTheDocument()
    expect(within(row).getByText('Seal')).toBeInTheDocument()
  })

  it('falls back to the raw court text and dashes for missing values', () => {
    renderInfo()
    const row = screen.getByRole('row', { name: /C-21-CRB-000000/ })

    expect(within(row).getByText('Some Other Court')).toBeInTheDocument()
    // result date, judge, eligible and seal/expunge are all blank
    expect(within(row).getAllByText('—')).toHaveLength(4)
  })

  it('checks selected cases and reports toggles', async () => {
    const { onToggleCase } = renderInfo()
    const selected = screen.getByRole('checkbox', { name: 'Select case B-1900000' })
    const unselected = screen.getByRole('checkbox', { name: 'Select case C-21-CRB-000000' })

    expect(selected).toBeChecked()
    expect(unselected).not.toBeChecked()

    await userEvent.click(unselected)
    expect(onToggleCase).toHaveBeenCalledWith('non-1')
  })
})
