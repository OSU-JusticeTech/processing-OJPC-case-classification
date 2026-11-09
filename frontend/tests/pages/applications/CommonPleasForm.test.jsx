import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CommonPleasForm, {
  commonPleasClientFields,
  commonPleasFormFromCase,
  isCommonPleasFormComplete,
} from '../../../src/pages/applications/CommonPleasForm.jsx'
import { fullClient, uiCase } from '../../fixtures.js'

// The value of the client line whose label starts with `label`
function line(lines, label) {
  const [, value, empty] = lines.find(([l]) => l.startsWith(label))
  return value || empty
}

const completeForm = {
  caseNumber: 'B-1900000',
  judgeName: 'Hon. A. Martinez',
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

describe('isCommonPleasFormComplete', () => {
  it('is complete when every field is filled and a reason is checked', () => {
    expect(isCommonPleasFormComplete(completeForm)).toBe(true)
  })

  it.each(['caseNumber', 'judgeName', 'action', 'resultType', 'resultDate', 'charges'])(
    'is incomplete without %s',
    (field) => {
      expect(isCommonPleasFormComplete({ ...completeForm, [field]: '' })).toBe(false)
    },
  )

  it('needs at least one reason', () => {
    expect(isCommonPleasFormComplete({ ...completeForm, reasons: [] })).toBe(false)
  })

  it('needs the explanation when Other is checked', () => {
    const form = { ...completeForm, reasons: ['OTHER'] }

    expect(isCommonPleasFormComplete(form)).toBe(false)
    expect(isCommonPleasFormComplete({ ...form, otherReason: 'Custody hearing' })).toBe(true)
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
    expect(screen.getByLabelText('Judge')).toHaveValue('Hon. A. Martinez')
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

  it('asks for the other reason only when Other is checked', () => {
    renderForm()
    expect(screen.queryByLabelText('Other reason')).not.toBeInTheDocument()

    renderForm({ ...completeForm, reasons: ['OTHER'] })
    expect(screen.getByLabelText('Other reason')).toBeInTheDocument()
  })
})

describe('commonPleasClientFields', () => {
  it('only shows the new address while moving is checked', () => {
    const client = fullClient()
    client.address.futureAddressNote = '9 Oak Ave'
    client.address.movingBeforeHearing = true
    expect(line(commonPleasClientFields(client), 'If moving')).toBe('9 Oak Ave')

    client.address.movingBeforeHearing = false
    expect(line(commonPleasClientFields(client), 'If moving')).toBe('—')
  })

  it('formats the client info the way the Common Pleas form prints it', () => {
    const lines = commonPleasClientFields(fullClient())

    expect(line(lines, 'Full Name')).toBe('James T.')
    expect(line(lines, 'Alias')).toBe('Jimmy T.')
    expect(line(lines, 'Address')).toBe('123 Elm St')
    expect(line(lines, 'If moving')).toBe('—')
    expect(line(lines, 'Date of Birth')).toBe('04/12/1989')
    expect(line(lines, 'Social Security #')).toBe('•••-••-1234')
    expect(JSON.stringify(lines)).not.toContain('900-00-1234')
    expect(line(lines, 'Email Address')).toBe('james.t@example.com')
    expect(line(lines, 'Current Place of Employment')).toBe('Example Co.')
  })

  it('uses the one employment field for income sources when not employed', () => {
    const lines = commonPleasClientFields(
      fullClient({ employment: { currentEmployer: '', incomeSourcesIfUnemployed: 'Disability' } }),
    )

    expect(line(lines, 'Current Place of Employment')).toBe('Disability')
  })

  it('shows None when there are no aliases', () => {
    expect(line(commonPleasClientFields(fullClient({ aliases: [] })), 'Alias')).toBe('None')
  })
})
