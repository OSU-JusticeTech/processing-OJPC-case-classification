import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CommonPleasForm, {
  commonPleasFormFromCase,
  commonPleasMissing,
} from '../../../src/pages/applications/CommonPleasForm.jsx'
import { uiCase } from '../../fixtures.js'

const completeForm = {
  caseNumber: 'B-1900000',
  action: 'SEAL',
  resultType: 'CONVICTION',
  resultDate: '2020-03-14',
  charges: 'Possession of a Controlled Substance (F5)',
  reasons: ['EMPLOYMENT'],
  otherReason: '',
}

describe('commonPleasFormFromCase', () => {
  it('prefills a conviction case from the spreadsheet', () => {
    expect(commonPleasFormFromCase(uiCase())).toEqual({
      ...completeForm,
      reasons: [],
    })
  })

  it('defaults a non-conviction case to not guilty / dismissal', () => {
    expect(commonPleasFormFromCase(uiCase({ category: 'NON_CONVICTION' })).resultType).toBe(
      'NOT_GUILTY_DISMISSAL',
    )
  })
})

describe('commonPleasMissing', () => {
  it('has nothing missing when every field is filled and a reason is checked', () => {
    expect(commonPleasMissing(completeForm)).toEqual([])
  })

  it.each(['caseNumber', 'action', 'resultType', 'resultDate', 'charges'])('lists %s when blank', (field) => {
    expect(commonPleasMissing({ ...completeForm, [field]: ' ' })).toEqual([field])
  })

  it('does not list reasons when none is checked', () => {
    expect(commonPleasMissing({ ...completeForm, reasons: [] })).toEqual([])
  })

  it('lists the explanation only when Other is checked', () => {
    const form = { ...completeForm, reasons: ['OTHER'] }

    expect(commonPleasMissing(form)).toEqual(['otherReason'])
    expect(commonPleasMissing({ ...form, otherReason: 'Custody hearing' })).toEqual([])
  })
})

describe('CommonPleasForm', () => {
  function renderForm(form = completeForm) {
    const onChange = vi.fn()
    render(<CommonPleasForm form={form} onChange={onChange} />)
    return onChange
  }

  it('shows the prefilled values', () => {
    renderForm()

    expect(screen.getByLabelText('Case number')).toHaveValue('B-1900000')
    expect(screen.getByRole('radio', { name: 'Sealing' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Conviction' })).toBeChecked()
    expect(screen.getByLabelText('Date of result')).toHaveValue('2020-03-14')
    expect(screen.getByRole('checkbox', { name: 'Employment' })).toBeChecked()
  })

  it('offers bail forfeiture as a result', async () => {
    const onChange = renderForm()

    await userEvent.click(screen.getByRole('radio', { name: 'Bail forfeiture' }))

    expect(onChange).toHaveBeenLastCalledWith({ resultType: 'BAIL_FORFEITURE' })
  })

  it('checks and unchecks reasons', async () => {
    const onChange = renderForm()

    await userEvent.click(screen.getByRole('checkbox', { name: 'Housing' }))
    expect(onChange).toHaveBeenLastCalledWith({ reasons: ['EMPLOYMENT', 'HOUSING'] })

    await userEvent.click(screen.getByRole('checkbox', { name: 'Employment' }))
    expect(onChange).toHaveBeenLastCalledWith({ reasons: [] })
  })

  it('has no judge field; the judge is filled in at filing', () => {
    renderForm()

    expect(screen.queryByLabelText(/Judge/)).not.toBeInTheDocument()
  })

  it('tags missing fields in amber without blocking anything', () => {
    renderForm({ ...completeForm, caseNumber: '', reasons: [] })

    expect(screen.getAllByText('Missing')).toHaveLength(1)
    expect(screen.getByLabelText('Case number').closest('.field-missing')).not.toBeNull()
    expect(screen.getByText('Reasons for requesting this sealing/expungement').closest('fieldset')).not.toHaveClass('field-missing')
    expect(screen.getByLabelText('Charges').closest('.field-missing')).toBeNull()
  })

  it('asks for the other reason only when Other is checked', () => {
    renderForm()
    expect(screen.queryByLabelText('Other reason')).not.toBeInTheDocument()

    renderForm({ ...completeForm, reasons: ['OTHER'] })
    expect(screen.getByLabelText('Other reason')).toBeInTheDocument()
  })
})
