import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import MunicipalForm, {
  isMunicipalFormComplete,
  municipalClientFields,
  municipalFormFromCase,
} from '../../../src/pages/applications/MunicipalForm.jsx'
import { fullClient, uiCase } from '../../fixtures.js'

function muniCase(overrides = {}) {
  return uiCase({ court: 'HamCo Muni', courtForm: 'MUNICIPAL', caseNumber: 'C-18-CRB-000000', ...overrides })
}

// The value of the client line whose label starts with `label`
function line(lines, label) {
  const [, value, empty] = lines.find(([l]) => l.startsWith(label))
  return value || empty
}

const completeForm = {
  caseNumber: 'C-18-CRB-000000',
  judgeName: 'Hon. B. Lee',
  applicationType: 'EXPUNGE_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE',
  resultDate: '2018-08-02',
  charges: 'Disorderly Conduct (M4)',
}

describe('municipalFormFromCase', () => {
  it('prefills a conviction case from the spreadsheet', () => {
    expect(municipalFormFromCase(muniCase({ action: 'EXPUNGE' }))).toEqual({
      caseNumber: 'C-18-CRB-000000',
      judgeName: 'Hon. A. Martinez',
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

  it('leaves the judge empty when the spreadsheet has none', () => {
    expect(municipalFormFromCase(muniCase({ judgeName: null })).judgeName).toBe('')
  })
})

describe('isMunicipalFormComplete', () => {
  it('is complete when every field is filled', () => {
    expect(isMunicipalFormComplete(completeForm)).toBe(true)
  })

  it.each(Object.keys(completeForm))('is incomplete without %s', (field) => {
    expect(isMunicipalFormComplete({ ...completeForm, [field]: '  ' })).toBe(false)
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
    expect(screen.getByLabelText('Judge')).toHaveValue('Hon. B. Lee')
    expect(screen.getByLabelText('Date of conviction')).toHaveValue('2018-08-02')
    expect(screen.getByLabelText('Charges')).toHaveValue('Disorderly Conduct (M4)')
    expect(screen.getByRole('radio', { name: /Expunge a record of conviction/ })).toBeChecked()
  })

  it('labels the date as dismissal/acquittal for a non-conviction', () => {
    renderForm({ ...completeForm, applicationType: 'SEAL_RECORD_OF_NON_CONVICTION' })

    expect(screen.getByLabelText('Date of dismissal/acquittal')).toBeInTheDocument()
  })

  it('reports edits', async () => {
    const onChange = renderForm()

    await userEvent.type(screen.getByLabelText('Judge'), 'X')
    expect(onChange).toHaveBeenLastCalledWith({ judgeName: 'Hon. B. LeeX' })

    await userEvent.click(screen.getByRole('radio', { name: /Seal a record of non-conviction/ }))
    expect(onChange).toHaveBeenLastCalledWith({ applicationType: 'SEAL_RECORD_OF_NON_CONVICTION' })
  })
})

describe('municipalClientFields', () => {
  it('formats the client info the way the Municipal Court form prints it', () => {
    const lines = municipalClientFields(fullClient())

    expect(line(lines, 'Defendant name')).toBe('James T.')
    expect(line(lines, 'Address')).toBe('123 Elm St')
    expect(line(lines, 'DOB')).toBe('04/12/1989')
    expect(line(lines, 'Social security number')).toBe('•••-••-1234')
    expect(JSON.stringify(lines)).not.toContain('900-00-1234')
    expect(line(lines, 'Cities lived in')).toBe('Cincinnati, OH; Dayton, OH')
    expect(lines.some(([label]) => /email/i.test(label))).toBe(false)
  })

  it('puts the new address in the address field when moving', () => {
    const client = fullClient()
    client.address.movingBeforeHearing = true
    client.address.futureAddressNote = '9 Oak Ave'

    expect(line(municipalClientFields(client), 'Address')).toBe('123 Elm St (moving to: 9 Oak Ave)')
  })

  it('ignores a previous new address after moving is unchecked', () => {
    const client = fullClient()
    client.address.movingBeforeHearing = false
    client.address.futureAddressNote = '9 Oak Ave'

    expect(line(municipalClientFields(client), 'Address')).toBe('123 Elm St')
  })

  it('splits aliases across the two alias lines', () => {
    const lines = municipalClientFields(fullClient({ aliases: ['Jimmy T.', 'J. Tee', 'JT'] }))

    expect(lines.find(([l]) => l.endsWith('(line 1)'))[1]).toBe('Jimmy T.')
    expect(lines.find(([l]) => l.endsWith('(line 2)'))[1]).toBe('J. Tee; JT')
  })

  it('only needs one of employer or income sources', () => {
    const lines = municipalClientFields(
      fullClient({ employment: { currentEmployer: '', incomeSourcesIfUnemployed: 'Disability' } }),
    )

    expect(line(lines, 'Current place of employment')).toBe('—')
    expect(line(lines, 'If not employed')).toBe('Disability')
  })

  it('leaves missing details empty so they show as missing', () => {
    const lines = municipalClientFields({ fullName: 'James T.', dateOfBirth: '1989-04-12', aliases: [] })

    expect(line(lines, 'Phone')).toBeFalsy()
    expect(line(lines, 'City')).toBeFalsy()
    expect(lines.find(([l]) => l.endsWith('(line 1)'))[2]).toBe('None')
  })
})
