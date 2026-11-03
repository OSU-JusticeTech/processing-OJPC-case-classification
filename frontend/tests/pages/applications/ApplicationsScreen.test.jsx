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

// Judge is blank in the spreadsheet, so this application starts incomplete
const dismissedCase = uiCase({
  id: 'muni-2',
  category: 'NON_CONVICTION',
  court: 'HamCo Muni',
  courtForm: 'MUNICIPAL',
  caseNumber: 'C-21-CRB-000000',
  charges: ['Theft'],
  degrees: ['M1'],
  resultDate: '2021-06-30',
  decisionDate: '2021-06-30',
  disposition: 'Dismissed',
  judgeName: null,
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
  return screen.getByText(label, { selector: 'dt' }).nextSibling.textContent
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

  it('has a Formatted Client Info tab and a numbered tab per application in each court', async () => {
    renderScreen()
    await openCourt('Hamilton County Municipal Court')

    const tabs = within(screen.getByRole('tablist', { name: 'Applications' })).getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(['Formatted Client Info', '1', '2'])
  })

  describe('Formatted Client Info', () => {
    it('opens first and previews the client info as this court prints it', () => {
      renderScreen()

      expect(screen.getByRole('tab', { name: 'Formatted Client Info' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      expect(screen.getByText(/Preview of how the client info will be filled in/)).toHaveTextContent(
        'Hamilton County Common Pleas Sealing and Expungement Packet',
      )
      expect(listValue('Full Name')).toBe('James T.')
      expect(listValue('Email Address')).toBe('james.t@example.com')
    })

    it("uses each court's own labels", async () => {
      renderScreen()
      await openCourt('Hamilton County Municipal Court')

      expect(listValue('DOB')).toBe('04/12/1989')
      expect(screen.queryByText('Email Address')).not.toBeInTheDocument()
    })

    it('is green when no client info is missing', () => {
      renderScreen()

      expect(screen.getByRole('tab', { name: 'Formatted Client Info' })).toHaveClass('is-complete')
      expect(screen.queryByText('Missing')).not.toBeInTheDocument()
    })

    it('marks missing client info', () => {
      renderScreen({ client: { fullName: 'James T.', dateOfBirth: '1989-04-12', aliases: [] } })

      expect(screen.getByRole('tab', { name: 'Formatted Client Info' })).not.toHaveClass('is-complete')
      expect(screen.getByRole('heading', { name: /Some client info is missing/ })).toBeInTheDocument()
      expect(listValue('Phone #')).toBe('Missing')
    })

    it('goes to Client Info to edit the details', async () => {
      renderScreen()

      await userEvent.click(screen.getByRole('button', { name: 'Edit client info' }))

      expect(screen.getByRole('heading', { name: 'Client Information' })).toBeInTheDocument()
    })
  })

  describe('applications', () => {
    it('shows the extracted case information, one line per item', async () => {
      renderScreen()
      await userEvent.click(screen.getByRole('tab', { name: /Application 1/ }))

      expect(listValue('Court')).toBe('HamCo CP')
      expect(listValue('Case number')).toBe('B-1900000')
      expect(listValue('Charges')).toBe('Possession of a Controlled Substance (F5)')
      expect(listValue('Conviction date')).toBe('03/14/2020')
      expect(listValue('Sentence')).toBe('Community control, 1 year')
      expect(screen.getByRole('heading', { name: /Common Pleas Sealing and Expungement Packet/ })).toBeInTheDocument()
    })

    it('shows the non-conviction columns for a dismissed case', async () => {
      renderScreen()
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: /Application 2/ }))

      expect(listValue('Disposition')).toBe('Dismissed')
      expect(listValue('Date of decision')).toBe('06/30/2021')
    })

    it('marks complete applications green', async () => {
      renderScreen()
      await openCourt('Hamilton County Municipal Court')

      expect(screen.getByRole('tab', { name: 'Application 1, complete' })).toHaveClass('is-complete')
      expect(screen.getByRole('tab', { name: 'Application 2' })).not.toHaveClass('is-complete')
    })

    it('turns an application green once its missing field is filled', async () => {
      renderScreen()
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: 'Application 2' }))

      await userEvent.type(screen.getByLabelText('Judge'), 'Hon. C. Park')

      expect(screen.getByRole('tab', { name: 'Application 2, complete' })).toBeInTheDocument()
    })

    it('needs a reason before a Common Pleas application is complete', async () => {
      renderScreen({ client: fullClient({ primaryReason: '' }) })
      await userEvent.click(screen.getByRole('tab', { name: 'Application 1' }))

      await userEvent.click(screen.getByRole('checkbox', { name: 'Employment' }))

      expect(screen.getByRole('tab', { name: 'Application 1, complete' })).toBeInTheDocument()
    })

    it('keeps edits when switching tabs', async () => {
      renderScreen()
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: 'Application 2' }))
      await userEvent.type(screen.getByLabelText('Judge'), 'Hon. C. Park')

      await openCourt('Hamilton County Common Pleas')
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: /Application 2/ }))

      expect(screen.getByLabelText('Judge')).toHaveValue('Hon. C. Park')
    })

    it('keeps edits when going Back to Client Info and returning', async () => {
      renderScreen()
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: 'Application 2' }))
      await userEvent.type(screen.getByLabelText('Judge'), 'Hon. C. Park')

      await userEvent.click(screen.getByRole('button', { name: 'Back' }))
      await userEvent.click(screen.getByRole('button', { name: /review and edit/i }))
      await openCourt('Hamilton County Municipal Court')
      await userEvent.click(screen.getByRole('tab', { name: /Application 2/ }))

      expect(screen.getByLabelText('Judge')).toHaveValue('Hon. C. Park')
    })

    it('goes Next to Sign & Download', async () => {
      renderScreen()

      await userEvent.click(screen.getByRole('button', { name: 'Next' }))

      expect(screen.getByRole('heading', { level: 1, name: 'Sign & Download' })).toBeInTheDocument()
    })

    it('has no form for a case outside the Hamilton County courts', () => {
      renderScreen({ cases: [uiCase({ id: 'other-1', court: 'Clermont County', courtForm: null })] })

      expect(screen.getByRole('tab', { name: 'Other courts' })).toBeInTheDocument()
      expect(screen.getByText('No Hamilton County court form for this case.')).toBeInTheDocument()
    })
  })
})
