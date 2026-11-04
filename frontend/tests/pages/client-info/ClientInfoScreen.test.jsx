import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import ApplicationsScreen from '../../../src/pages/applications/ApplicationsScreen.jsx'
import ClientInfoScreen from '../../../src/pages/client-info/ClientInfoScreen.jsx'
import { clientFromSpreadsheet } from '../../../src/pages/client-info/clientInfo.js'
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
    primaryReason: 'EMPLOYMENT',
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

describe('ClientInfoScreen', () => {
  it('prefills spreadsheet name, date of birth, and aliases', () => {
    renderFlow()

    expect(screen.getByLabelText('First name')).toHaveValue('Morgan')
    expect(screen.getByLabelText('Last name')).toHaveValue('Example')
    expect(screen.getByLabelText('Date of birth')).toHaveValue('1989-04-12')
    expect(screen.getByLabelText('Aliases and former names')).toHaveValue('Morgan Sample')
  })

  it('shows clear errors for invalid birth date, SSN, and phone', async () => {
    renderFlow({
      client: testClient({ dateOfBirth: '2999-04-12', ssn: '1234', phoneNumber: '555-0142' }),
    })

    await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))

    expect(screen.getByRole('alert')).toHaveTextContent('valid date of birth')
    expect(screen.getByRole('alert')).toHaveTextContent('all 9 digits')
    expect(screen.getByRole('alert')).toHaveTextContent('valid 10-digit phone number')
    expect(screen.getByLabelText('Date of birth')).toHaveAttribute('aria-invalid', 'true')
  })

  it('requires income sources when unemployed but not when employed', async () => {
    const unemployed = testClient({
      employment: { isEmployed: false, currentEmployer: '', incomeSourcesIfUnemployed: '' },
    })
    renderFlow({ client: unemployed })

    await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))
    expect(screen.getByRole('alert')).toHaveTextContent('Income sources is required.')

    await userEvent.type(screen.getByLabelText('Current sources of income'), 'Unemployment benefits')
    await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))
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
    expect(await screen.findByRole('heading', { name: 'Review & Edit Applications' })).toBeInTheDocument()
    expect(screen.getByText('Phone #', { selector: 'dt' }).nextSibling).toHaveTextContent('513-555-0199')
  })
})
