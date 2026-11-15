import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import ApplicationsScreen from '../../../src/pages/applications/ApplicationsScreen.jsx'
import ClientInfoScreen from '../../../src/pages/client-info/ClientInfoScreen.jsx'
import {
  clientFromSpreadsheet,
  missingClientInfoFields,
  validateClientInfo,
} from '../../../src/pages/client-info/clientInfo.js'
import UploadScreen from '../../../src/pages/upload/UploadScreen.jsx'
import { WorkflowProvider } from '../../../src/state/WorkflowContext.jsx'
import { backendCase, backendResponse, uiCase } from '../../fixtures.js'

function testClient(overrides = {}) {
  return clientFromSpreadsheet({
    fullName: 'Morgan Example',
    dateOfBirth: '1989-04-12',
    aliases: ['Morgan Sample'],
    ssn: '900-00-1234',
    phoneNumber: '513-555-0142',
    address: {
      street: '123 Example Street',
      city: 'Cincinnati',
      state: 'OH',
      zipCode: '45202',
    },
    residentialHistory: ['Cincinnati, OH'],
    employment: {
      isEmployed: true,
      currentEmployer: 'Example Company',
      incomeSourcesIfUnemployed: '',
    },
    reasons: ['EMPLOYMENT'],
    ...overrides,
  })
}

function testCase(overrides = {}) {
  return uiCase({
    id: 'case-1',
    courtForm: 'COMMON_PLEAS',
    action: 'SEAL',
    ...overrides,
  })
}

function renderFlow({ client = testClient(), cases = [testCase()], route = '/client-info' } = {}) {
  const uploadData = backendResponse({ cases: [backendCase({ id: 'case-1', court: 'HamCo CP' })] })
  render(
    <AuthProvider>
      <WorkflowProvider
        initialWorkflow={{
          client,
          cases,
          upload: { fileName: 'client.xlsx', data: uploadData, selectedCaseIds: ['case-1'] },
        }}
      >
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path="/upload" element={<UploadScreen />} />
            <Route path="/client-info" element={<ClientInfoScreen />} />
            <Route path="/applications" element={<ApplicationsScreen />} />
          </Routes>
        </MemoryRouter>
      </WorkflowProvider>
    </AuthProvider>,
  )
}

describe('address format checks', () => {
  it('accepts valid current and moving-before-hearing addresses', () => {
    const client = testClient()
    client.address.movingBeforeHearing = true
    client.address.futureAddress = {
      street: '9 Oak Ave',
      city: 'St. Louis',
      state: 'MO',
      zipCode: '63101-1234',
    }

    expect(validateClientInfo(client)).toEqual({})
  })

  it.each([
    ['street', 'Main Street', 'street'],
    ['city', 'Cincinnati 2', 'city'],
    ['state', 'XX', 'state'],
    ['zipCode', '4520', 'zipCode'],
  ])('warns for invalid current %s', (field, value, errorField) => {
    const client = testClient()
    client.address[field] = value

    expect(validateClientInfo(client)).toHaveProperty(errorField)
  })

  it.each([
    ['street', 'Oak Avenue', 'futureStreet'],
    ['city', 'Cincinnati 2', 'futureCity'],
    ['state', 'XX', 'futureState'],
    ['zipCode', '4520', 'futureZipCode'],
  ])('warns for invalid moving-before-hearing %s', (field, value, errorField) => {
    const client = testClient()
    client.address.movingBeforeHearing = true
    client.address.futureAddress[field] = value

    expect(validateClientInfo(client)).toHaveProperty(errorField)
  })

  it('skips blank address checks and includes blank moving fields in missing info', () => {
    const client = clientFromSpreadsheet({})
    client.address.movingBeforeHearing = true

    const errors = validateClientInfo(client)
    const missing = missingClientInfoFields(client).map(({ field }) => field)

    expect(errors).not.toHaveProperty('street')
    expect(errors).not.toHaveProperty('city')
    expect(errors).not.toHaveProperty('state')
    expect(errors).not.toHaveProperty('zipCode')
    expect(errors).not.toHaveProperty('futureStreet')
    expect(errors).not.toHaveProperty('futureCity')
    expect(errors).not.toHaveProperty('futureState')
    expect(errors).not.toHaveProperty('futureZipCode')
    expect(missing).toEqual(expect.arrayContaining([
      'street',
      'city',
      'state',
      'zipCode',
      'futureStreet',
      'futureCity',
      'futureState',
      'futureZipCode',
    ]))
  })
})

describe('reasons for request', () => {
  it('reads an older single primaryReason as a one-item list', () => {
    const client = clientFromSpreadsheet({ primaryReason: 'HOUSING' })

    expect(client.reasons).toEqual(['HOUSING'])
    expect(client).not.toHaveProperty('primaryReason')
  })

  it('lists no reasons as missing and needs an explanation when Other is picked', () => {
    const fields = (client) => missingClientInfoFields(client).map(({ field }) => field)

    expect(fields(testClient({ reasons: [] }))).toContain('reasons')
    expect(fields(testClient({ reasons: ['HOUSING', 'OTHER'] }))).toContain('otherReasonExplanation')
  })

  it('lets the user check more than one reason', async () => {
    renderFlow()

    await userEvent.click(screen.getByRole('checkbox', { name: 'Housing' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Other' }))

    expect(screen.getByRole('checkbox', { name: 'Employment' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Housing' })).toBeChecked()
    expect(screen.getByLabelText(/Explain the reason/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('checkbox', { name: 'Employment' }))
    expect(screen.getByRole('checkbox', { name: 'Employment' })).not.toBeChecked()
  })
})

describe('contact format checks', () => {
  it('reports the entered digit count for SSN and phone numbers', () => {
    const client = testClient({ ssn: '1234567890', phoneNumber: '513555014212' })

    expect(validateClientInfo(client)).toMatchObject({
      ssn: 'Enter exactly 9 digits (10 entered).',
      phoneNumber: 'Enter 10 digits, or 11 digits starting with 1 (12 entered).',
    })
  })
})

describe('ClientInfoScreen', () => {
  it('prefills spreadsheet name, date of birth, and aliases', () => {
    renderFlow()

    expect(screen.getByLabelText('First name')).toHaveValue('Morgan')
    expect(screen.getByLabelText('Last name')).toHaveValue('Example')
    expect(screen.getByLabelText('Date of birth')).toHaveValue('1989-04-12')
    expect(screen.getByLabelText('Aliases and former names')).toHaveValue('Morgan Sample')
  })

  it('formats a phone number from the spreadsheet and while typing', async () => {
    renderFlow({ client: testClient({ phoneNumber: '5135550142' }) })
    const phone = screen.getByLabelText('Phone number')

    expect(phone).toHaveValue('513-555-0142')

    await userEvent.clear(phone)
    await userEvent.type(phone, '5135550199')

    expect(phone).toHaveValue('513-555-0199')
  })

  it('offers state dropdowns for the current and moving addresses', async () => {
    const client = testClient()
    client.address.state = ''
    client.address.movingBeforeHearing = true
    renderFlow({ client })

    const stateFields = screen.getAllByLabelText('State', { selector: 'select' })
    expect(stateFields).toHaveLength(2)
    expect(stateFields[0]).toHaveValue('')
    expect(stateFields[1]).toHaveValue('')

    await userEvent.selectOptions(stateFields[0], 'OH')
    await userEvent.selectOptions(stateFields[1], 'CA')

    expect(stateFields[0]).toHaveValue('OH')
    expect(stateFields[1]).toHaveValue('CA')
  })

  it('shows inline address warnings but lets the user continue', async () => {
    const client = testClient({ email: 'morgan@example.com' })
    client.address.street = 'Main Street'
    client.address.zipCode = '4520'
    client.address.movingBeforeHearing = true
    client.address.futureAddress = {
      street: 'Oak Avenue',
      city: 'Cincinnati 2',
      state: 'XX',
      zipCode: '4520',
    }
    renderFlow({ client })

    expect(screen.getAllByText('Enter a street number and street name.', { selector: '.field-warning' })).toHaveLength(2)
    expect(screen.getAllByText('Use letters, spaces, hyphens, and periods only.', { selector: '.field-warning' })).toHaveLength(1)
    expect(screen.getAllByText('ZIP should be 5 digits or ZIP+4 (45202 or 45202-1234).', { selector: '.field-warning' })).toHaveLength(2)

    await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))
    expect(await screen.findByRole('heading', { name: 'Review & Edit Applications' })).toBeInTheDocument()
  })

  it('shows non-blocking warnings for invalid birth date, SSN, and phone', async () => {
    renderFlow({
      client: testClient({
        dateOfBirth: '2999-04-12',
        ssn: '1234',
        phoneNumber: '555-0142',
        email: 'not-an-email',
      }),
    })

    expect(screen.getByText('Enter a valid date of birth that is not in the future.', { selector: '.field-warning' })).toBeInTheDocument()
    expect(screen.getByText('Enter exactly 9 digits (4 entered).', { selector: '.field-warning' })).toBeInTheDocument()
    expect(screen.getByText('Enter 10 digits, or 11 digits starting with 1 (7 entered).', { selector: '.field-warning' })).toBeInTheDocument()
    expect(screen.getByText('Enter a valid email address.', { selector: '.field-warning' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))

    expect(await screen.findByRole('heading', { name: 'Review & Edit Applications' })).toBeInTheDocument()
  })

  it('allows blank fields after confirming the missing-field list', async () => {
    renderFlow({ client: clientFromSpreadsheet({}) })

    await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))

    const dialog = screen.getByRole('dialog', { name: 'These fields are missing, continue anyway?' })
    expect(dialog).toHaveTextContent('First name')
    expect(dialog).toHaveTextContent('Social Security number')
    expect(dialog).toHaveTextContent('Email address')
    expect(dialog).toHaveTextContent('Employment status')
    expect(screen.getByLabelText('Email address').previousSibling).toHaveClass('has-missing')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Continue anyway' }))
    expect(await screen.findByRole('heading', { name: 'Review & Edit Applications' })).toBeInTheDocument()
  })

  it('lists formatting warnings below missing fields in the continue confirmation', async () => {
    const client = testClient({ lastName: '', phoneNumber: '555-0142', email: 'not-an-email' })
    client.address.zipCode = '4520'
    renderFlow({ client })

    await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))

    const dialog = screen.getByRole('dialog', { name: 'These fields are missing, continue anyway?' })
    expect(dialog).toHaveTextContent('Last name')
    expect(dialog).toHaveTextContent('Fields with formatting issues:')
    expect(dialog).toHaveTextContent('Phone number: Enter 10 digits, or 11 digits starting with 1 (7 entered).')
    expect(dialog).toHaveTextContent('Email address: Enter a valid email address.')
    expect(dialog).toHaveTextContent('ZIP code: ZIP should be 5 digits or ZIP+4 (45202 or 45202-1234).')
  })

  it('warns about missing income sources without blocking, but still validates a provided value', async () => {
    const unemployed = testClient({
      employment: { isEmployed: false, currentEmployer: '', incomeSourcesIfUnemployed: '' },
    })
    renderFlow({ client: unemployed })

    await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Income sources')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Go back' }))
    await userEvent.type(screen.getByLabelText('Current sources of income'), 'Unemployment benefits')
    await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue anyway' }))
    expect(await screen.findByRole('heading', { name: 'Review & Edit Applications' })).toBeInTheDocument()
  })

  it('masks the SSN after editing and toggles the full value', async () => {
    renderFlow()
    const ssn = screen.getByLabelText('Social Security number')

    await userEvent.click(ssn)
    await userEvent.clear(ssn)
    await userEvent.type(ssn, '900001234')
    expect(ssn).toHaveValue('900-00-1234')
    await userEvent.click(screen.getByLabelText('Phone number'))
    expect(ssn).toHaveValue('•••-••-1234')

    await userEvent.click(screen.getByRole('button', { name: 'Show SSN' }))
    expect(ssn).toHaveValue('900-00-1234')

    await userEvent.click(screen.getByRole('button', { name: 'Hide SSN' }))
    expect(ssn).toHaveValue('•••-••-1234')
  })

  it('allows continuing when the provided SSN has invalid formatting', async () => {
    renderFlow({ client: testClient({ ssn: '1234' }) })

    await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))

    expect(screen.getByText('Enter exactly 9 digits (4 entered).', { selector: '.field-warning' })).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveTextContent('Email address')
    await userEvent.click(screen.getByRole('button', { name: 'Continue anyway' }))
    expect(await screen.findByRole('heading', { name: 'Review & Edit Applications' })).toBeInTheDocument()
  })

  it('warns before refresh or leaving the browser page', () => {
    renderFlow()
    const event = new Event('beforeunload', { cancelable: true })

    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })

  it('keeps client edits after returning to Upload and carries them into Review', async () => {
    renderFlow()
    await userEvent.clear(screen.getByLabelText('Phone number'))
    await userEvent.type(screen.getByLabelText('Phone number'), '513-555-0199')

    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByRole('heading', { name: 'Start a New Application' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /next/i }))
    expect(await screen.findByRole('heading', { name: 'Client Information' })).toBeInTheDocument()
    expect(screen.getByLabelText('Phone number')).toHaveValue('513-555-0199')

    await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue anyway' }))
    expect(await screen.findByRole('heading', { name: 'Review & Edit Applications' })).toBeInTheDocument()
    expect(screen.getByText('Phone', { selector: 'dt' }).nextSibling).toHaveTextContent('513-555-0199')
  })
})
