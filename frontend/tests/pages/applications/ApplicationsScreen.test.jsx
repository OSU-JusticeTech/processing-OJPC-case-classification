import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import ApplicationsScreen from '../../../src/pages/applications/ApplicationsScreen.jsx'
import ClientInfoScreen from '../../../src/pages/client-info/ClientInfoScreen.jsx'
import DownloadScreen from '../../../src/pages/download/DownloadScreen.jsx'
import { WorkflowProvider } from '../../../src/state/WorkflowContext.jsx'
import { fullClient, uiCase } from '../../fixtures.js'

const commonPleasCase = uiCase({
  id: 'cp-1',
  convictionDate: '2020-03-14',
  sentence: 'Community control, 1 year',
  eligibility: 'Yes, seal',
})

const municipalCase = uiCase({
  id: 'muni-1',
  court: 'HamCo Muni',
  courtForm: 'MUNICIPAL',
  caseNumber: 'C-18-CRB-000000',
  charges: ['Disorderly Conduct'],
  degrees: ['M4'],
  resultDate: '2018-08-02',
  judgeName: 'Hon. B. Lee',
  action: 'EXPUNGE',
})

// Charges are blank in the spreadsheet, so this application starts with one missing field
const dismissedCase = uiCase({
  id: 'muni-2',
  category: 'NON_CONVICTION',
  court: 'HamCo Muni',
  courtForm: 'MUNICIPAL',
  caseNumber: 'C-21-CRB-000000',
  charges: [],
  degrees: [],
  resultDate: '2021-06-30',
  decisionDate: '2021-06-30',
  disposition: 'Dismissed',
})

function renderScreen({ client = fullClient(), cases = [commonPleasCase, municipalCase, dismissedCase] } = {}) {
  render(
    <AuthProvider>
      <WorkflowProvider initialWorkflow={{ client, cases }}>
        <MemoryRouter initialEntries={['/applications']}>
          <Routes>
            <Route path="/upload" element={<p>Upload page</p>} />
            <Route path="/client-info" element={<ClientInfoScreen />} />
            <Route path="/applications" element={<ApplicationsScreen />} />
            <Route path="/download" element={<DownloadScreen />} />
          </Routes>
        </MemoryRouter>
      </WorkflowProvider>
    </AuthProvider>,
  )
}

function openCourt(name) {
  return userEvent.click(screen.getByRole('tab', { name }))
}

// The value next to a label in a case info or client info list
function listValue(label) {
  return screen.getByText(label, { selector: 'dt, dt > span' }).closest('div').querySelector('dd').textContent
}

describe('ApplicationsScreen', () => {
  it('goes back to Upload when opened without data', () => {
    render(
      <WorkflowProvider>
        <MemoryRouter initialEntries={['/applications']}>
          <Routes>
            <Route path="/upload" element={<p>Upload page</p>} />
            <Route path="/applications" element={<ApplicationsScreen />} />
          </Routes>
        </MemoryRouter>
      </WorkflowProvider>,
    )

    expect(screen.getByText('Upload page')).toBeInTheDocument()
  })

  it('has a tab for each court with selected cases', () => {
    renderScreen({ cases: [municipalCase] })

    expect(screen.getByRole('tab', { name: 'Hamilton County Municipal Court' })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Hamilton County Common Pleas' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Other courts' })).not.toBeInTheDocument()
  })

  it('has a Formatted client information tab and a tab per application labelled by case number', async () => {
    renderScreen()
    await openCourt('Hamilton County Municipal Court')

    const tabs = within(screen.getByRole('tablist', { name: 'Applications' })).getAllByRole('tab')
    expect(tabs.map((t) => t.getAttribute('aria-label'))).toEqual([
      'Formatted client information, complete',
      'C-18-CRB-000000, complete',
      'C-21-CRB-000000, 1 missing',
    ])
  })

  describe('Formatted client information', () => {
    it("opens first and previews the client information as this court's form prints it", () => {
      renderScreen()

      expect(screen.getByRole('tab', { name: /Formatted client info/ })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByRole('heading', { name: 'Formatted client information' })).toBeInTheDocument()
      expect(screen.getByText(/How the client information will be filled in/)).toHaveTextContent(
        'How the client information will be filled in on the Hamilton County Common Pleas Sealing and Expungement Packet.',
      )
      expect(listValue('Full name')).toBe('James T.')
      expect(listValue('Date of birth')).toBe('04/12/1989')
      expect(listValue('Email')).toBe('james.t@example.com')
      expect(listValue('Employer name or source of income (if unemployed)')).toBe('Example Co.')
    })

    it('shows income sources in the employment line when not employed', () => {
      renderScreen({
        client: fullClient({ employment: { isEmployed: false, currentEmployer: '', incomeSourcesIfUnemployed: 'SSI' } }),
      })

      expect(listValue('Employer name or source of income (if unemployed)')).toBe('SSI')
    })

    it('shows the new address in its own line on Common Pleas and in the address line on Municipal Court', async () => {
      renderScreen({
        client: fullClient({ address: { street: '123 Elm St', movingBeforeHearing: true, futureAddressNote: '9 Oak Ave' } }),
      })

      expect(listValue('Address')).toBe('123 Elm St')
      expect(listValue('New address (if moving before the court hearing)')).toBe('9 Oak Ave')
      const newAddress = screen.getByText('New address (if moving before the court hearing)').closest('dt')
      expect(within(newAddress).getByRole('tooltip')).toHaveTextContent('The full new address, including city, state and zip code.')

      await openCourt('Hamilton County Municipal Court')

      expect(listValue('Address')).toBe('9 Oak Ave')
      const address = screen.getByText('Address', { selector: 'dt > span' }).closest('dt')
      expect(within(address).getByRole('tooltip')).toHaveTextContent('New address if moving before the court hearing')
      expect(screen.queryByText('Email')).not.toBeInTheDocument()
    })

    it('keeps the tab neutral when no client information is missing', () => {
      renderScreen()

      const tab = screen.getByRole('tab', { name: /Formatted client info/ })
      expect(tab).not.toHaveClass('is-complete')
      expect(tab).not.toHaveClass('has-missing')
      expect(screen.queryByText('Missing')).not.toBeInTheDocument()
    })

    it('lists the personal details before the address', () => {
      renderScreen()

      const labels = [...document.querySelectorAll('.wide-labels dt')].map((dt) => dt.textContent)
      expect(labels.indexOf('Email')).toBeLessThan(labels.indexOf('Address'))
    })

    it('marks missing client information', () => {
      renderScreen({ client: { fullName: 'James T.', dateOfBirth: '1989-04-12', aliases: [] } })

      const tab = screen.getByRole('tab', { name: /Formatted client information, \d+ missing/ })
      expect(tab).not.toHaveClass('has-missing')
      expect(tab.title).toMatch(/^Missing: .*Phone/)
      expect(screen.getByRole('heading', { name: /Formatted client information, \d+ missing/ })).toBeInTheDocument()
      expect(listValue('Phone')).toContain('Missing')
      expect(listValue('Aliases and name changes since age 18')).toBe('None')
    })

    it('goes to Client Info to edit the details', async () => {
      renderScreen()

      await userEvent.click(screen.getByRole('button', { name: 'Edit client information' }))

      expect(screen.getByRole('heading', { name: 'Client information', level: 1 })).toBeInTheDocument()
    })
  })

  describe('applications', () => {
    it('shows the extracted case information, one line per item', async () => {
      renderScreen()
      await openCourt('Hamilton County Common Pleas')
      await userEvent.click(screen.getByRole('tab', { name: /B-1900000/ }))

      expect(listValue('Court')).toBe('HamCo CP')
      expect(listValue('Case number')).toBe('B-1900000')
      expect(listValue('Charges')).toBe('Possession of a Controlled Substance (F5)')
      expect(listValue('Conviction date')).toBe('03/14/2020')
      expect(listValue('Sentence')).toBe('Community control, 1 year')
      expect(screen.queryByText('Judge', { selector: 'dt' })).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { name: /Common Pleas Sealing and Expungement Packet/ })).toBeInTheDocument()
    })

    it('shows the non-conviction columns for a dismissed case', async () => {
      renderScreen()
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: /C-21-CRB-000000/ }))

      expect(listValue('Disposition')).toBe('Dismissed')
      expect(listValue('Date of decision')).toBe('06/30/2021')
    })

    it('marks complete applications green and ones with missing fields amber with a count', async () => {
      renderScreen()
      await openCourt('Hamilton County Municipal Court')

      expect(screen.getByRole('tab', { name: 'C-18-CRB-000000, complete' })).toHaveClass('is-complete')
      const incomplete = screen.getByRole('tab', { name: 'C-21-CRB-000000, 1 missing' })
      expect(incomplete).toHaveClass('has-missing')
      expect(incomplete).toHaveTextContent('C-21-CRB-000000')
      expect(incomplete.querySelector('.missing-count')).toHaveTextContent('1')
      expect(incomplete).toHaveAttribute('title', 'Missing: Charges')
      expect(screen.getByRole('tab', { name: 'C-18-CRB-000000, complete' })).toHaveAttribute('title', 'Complete')
    })

    it('turns an application green once its missing field is filled', async () => {
      renderScreen()
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: /C-21-CRB-000000/ }))
      expect(screen.getByText('Missing')).toBeInTheDocument()

      await userEvent.type(screen.getByLabelText('Charges'), 'Theft (M1)')

      expect(screen.getByRole('tab', { name: 'C-21-CRB-000000, complete' })).toBeInTheDocument()
      expect(screen.queryByText('Missing')).not.toBeInTheDocument()
    })

    it('has no judge field', async () => {
      renderScreen()
      await openCourt('Hamilton County Common Pleas')
      await userEvent.click(screen.getByRole('tab', { name: /B-1900000/ }))

      expect(screen.queryByLabelText(/Judge/)).not.toBeInTheDocument()
    })

    it('allows a Common Pleas application with no reasons selected', async () => {
      renderScreen({ client: fullClient({ reasons: [] }) })
      await openCourt('Hamilton County Common Pleas')
      await userEvent.click(screen.getByRole('tab', { name: 'B-1900000, complete' }))

      expect(screen.getByRole('tab', { name: 'B-1900000, complete' })).toBeInTheDocument()
      expect(screen.getByRole('checkbox', { name: 'Employment' })).not.toBeChecked()
    })

    it('keeps edits when switching tabs', async () => {
      renderScreen()
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: /C-21-CRB-000000/ }))
      await userEvent.type(screen.getByLabelText('Charges'), 'Theft (M1)')

      await openCourt('Hamilton County Common Pleas')
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: /C-21-CRB-000000/ }))

      expect(screen.getByLabelText('Charges')).toHaveValue('Theft (M1)')
    })

    it('keeps edits when going Back to Client Info and returning', async () => {
      renderScreen()
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: /C-21-CRB-000000/ }))
      await userEvent.type(screen.getByLabelText('Charges'), 'Theft (M1)')

      await userEvent.click(screen.getByRole('button', { name: 'Back' }))
      await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: /C-21-CRB-000000/ }))

      expect(screen.getByLabelText('Charges')).toHaveValue('Theft (M1)')
    })

    it('goes Next to Sign & Download even with missing fields', async () => {
      renderScreen()

      await userEvent.click(screen.getByRole('button', { name: 'Next' }))

      expect(screen.getByRole('heading', { level: 1, name: 'Sign & download' })).toBeInTheDocument()
    })

    it('numbers the tab of a case with no case number', async () => {
      renderScreen({ cases: [municipalCase, uiCase({ ...dismissedCase, caseNumber: '' })] })
      await openCourt('Hamilton County Municipal Court')

      const tabs = within(screen.getByRole('tablist', { name: 'Applications' })).getAllByRole('tab')
      expect(tabs[1]).toHaveAttribute('aria-label', 'C-18-CRB-000000, complete')
      expect(tabs[2].getAttribute('aria-label')).toMatch(/^Application 2, \d+ missing$/)
    })

    it('updates the tab label when the case number is edited', async () => {
      renderScreen()
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: /C-18-CRB-000000/ }))

      const field = screen.getByLabelText('Case number')
      await userEvent.clear(field)
      await userEvent.type(field, 'C-18-CRB-999999')

      expect(screen.getByRole('tab', { name: 'C-18-CRB-999999, complete' })).toHaveAttribute('aria-selected', 'true')
      expect(screen.queryByRole('tab', { name: /C-18-CRB-000000/ })).not.toBeInTheDocument()
    })

    it('has no form for a case outside the Hamilton County courts', () => {
      renderScreen({ cases: [uiCase({ id: 'other-1', court: 'Clermont County', courtForm: null })] })

      expect(screen.getByRole('tab', { name: 'Other courts' })).toBeInTheDocument()
      expect(screen.getByText('No Hamilton County court form for this case.')).toBeInTheDocument()
    })
  })
})
