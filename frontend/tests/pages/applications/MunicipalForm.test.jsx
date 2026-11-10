import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import MunicipalForm, {
  municipalMissing,
  municipalFormFromCase,
} from '../../../src/pages/applications/MunicipalForm.jsx'
import { uiCase } from '../../fixtures.js'

function muniCase(overrides = {}) {
  return uiCase({ court: 'HamCo Muni', courtForm: 'MUNICIPAL', caseNumber: 'C-18-CRB-000000', ...overrides })
}

const completeForm = {
  caseNumber: 'C-18-CRB-000000',
  applicationType: 'EXPUNGE_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE',
  resultDate: '2018-08-02',
  charges: 'Disorderly Conduct (M4)',
}

describe('municipalFormFromCase', () => {
  it('prefills a conviction case from the spreadsheet', () => {
    expect(municipalFormFromCase(muniCase({ action: 'EXPUNGE' }))).toEqual({
      caseNumber: 'C-18-CRB-000000',
      applicationType: 'EXPUNGE_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE',
      resultDate: '2020-03-14',
      charges: 'Possession of a Controlled Substance (F5)',
    })
  })

  it('prefills a non-conviction case as a non-conviction application', () => {
    const form = municipalFormFromCase(muniCase({ category: 'NON_CONVICTION', action: 'SEAL' }))

    expect(form.applicationType).toBe('SEAL_RECORD_OF_NON_CONVICTION')
  })

  it('leaves the application type empty when the spreadsheet says neither seal nor expunge', () => {
    expect(municipalFormFromCase(muniCase({ action: null })).applicationType).toBe('')
  })

  it('pairs each charge with its degree', () => {
    const form = municipalFormFromCase(muniCase({ charges: ['Theft', 'Trespass'], degrees: ['M1', 'M4'] }))

    expect(form.charges).toBe('Theft (M1); Trespass (M4)')
  })

  it('leaves out the judge; it is filled in at filing', () => {
    expect(municipalFormFromCase(muniCase())).not.toHaveProperty('judgeName')
  })
})

describe('municipalMissing', () => {
  it('has nothing missing when every field is filled', () => {
    expect(municipalMissing(completeForm)).toEqual([])
  })

  it.each(Object.keys(completeForm))('lists %s when blank', (field) => {
    expect(municipalMissing({ ...completeForm, [field]: '  ' })).toEqual([field])
  })
})

describe('MunicipalForm', () => {
  function renderForm(form = completeForm) {
    const onChange = vi.fn()
    render(<MunicipalForm form={form} onChange={onChange} />)
    return onChange
  }

  it('shows the prefilled values', () => {
    renderForm()

    expect(screen.getByLabelText('Case number')).toHaveValue('C-18-CRB-000000')
    expect(screen.queryByLabelText(/Judge/)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Date of conviction')).toHaveValue('2018-08-02')
    expect(screen.getByLabelText('Charges')).toHaveValue('Disorderly Conduct (M4)')
    expect(screen.getByRole('radio', { name: /Expunge a record of conviction/ })).toBeChecked()
  })

  it('labels the date as dismissal/acquittal for a non-conviction', () => {
    renderForm({ ...completeForm, applicationType: 'SEAL_RECORD_OF_NON_CONVICTION' })

    expect(screen.getByLabelText('Date of dismissal/acquittal')).toBeInTheDocument()
  })

  it('tags a missing application type and date in amber', () => {
    renderForm({ ...completeForm, applicationType: '', resultDate: '' })

    expect(screen.getAllByText('Missing')).toHaveLength(2)
    expect(screen.getByLabelText('Date of conviction').closest('.field-missing')).not.toBeNull()
  })

  it('reports edits', async () => {
    const onChange = renderForm()

    await userEvent.type(screen.getByLabelText('Charges'), 'X')
    expect(onChange).toHaveBeenLastCalledWith({ charges: 'Disorderly Conduct (M4)X' })

    await userEvent.click(screen.getByRole('radio', { name: /Seal a record of non-conviction/ }))
    expect(onChange).toHaveBeenLastCalledWith({ applicationType: 'SEAL_RECORD_OF_NON_CONVICTION' })
  })
})
