import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import ApplicationsScreen from '../../../src/pages/applications/ApplicationsScreen.jsx'
import { municipalFormFromCase } from '../../../src/pages/applications/MunicipalForm.jsx'
import DownloadScreen from '../../../src/pages/download/DownloadScreen.jsx'
import { WorkflowProvider } from '../../../src/state/WorkflowContext.jsx'
import { fullClient, uiCase } from '../../fixtures.js'

const COMMON_PLEAS_TITLE = 'Hamilton County Common Pleas Sealing and Expungement Packet'
const MUNICIPAL_TITLE = 'Hamilton County Municipal Court Sealing/Expungement Application'

const commonPleasCase = uiCase({ id: 'cp-1' })

const municipalCase = uiCase({
  id: 'muni-1',
  court: 'HamCo Muni',
  courtForm: 'MUNICIPAL',
  caseNumber: 'C-18-CRB-000000',
  charges: ['Disorderly Conduct'],
  degrees: ['M4'],
  action: 'EXPUNGE',
})

const dismissedCase = uiCase({
  id: 'muni-2',
  category: 'NON_CONVICTION',
  court: 'HamCo Muni',
  courtForm: 'MUNICIPAL',
  caseNumber: 'C-21-CRB-000000',
  charges: ['Theft'],
  degrees: ['M1'],
  disposition: 'Dismissed',
})

const otherCourtCase = uiCase({ id: 'other-1', court: 'Clermont County', courtForm: null, caseNumber: 'X-1' })

function renderScreen(state = {}) {
  render(
    <AuthProvider>
      <WorkflowProvider initialWorkflow={{
        client: fullClient(),
        cases: [commonPleasCase, municipalCase, dismissedCase],
        ...state,
      }}>
        <MemoryRouter initialEntries={['/download']}>
          <Routes>
            <Route path="/upload" element={<p>Upload page</p>} />
            <Route path="/applications" element={<ApplicationsScreen />} />
            <Route path="/download" element={<DownloadScreen />} />
          </Routes>
        </MemoryRouter>
      </WorkflowProvider>
    </AuthProvider>,
  )
}

// Today as the date input holds it, YYYY-MM-DD in local time
function todayValue() {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

// The section under one court form's heading
function courtSection(title) {
  return screen.getByRole('heading', { name: title }).closest('.download-court')
}

function downloadButtons() {
  return [
    ...screen.getAllByRole('button', { name: 'Download all' }),
    ...screen.getAllByRole('button', { name: /^Download PDF for/ }),
  ]
}

async function sign(name = 'Jessica R.') {
  await userEvent.type(screen.getByLabelText('Attorney name'), name)
  await userEvent.click(screen.getByRole('checkbox'))
  await userEvent.click(screen.getByRole('button', { name: 'Sign' }))
}

describe('DownloadScreen', () => {
  it('goes back to Upload when opened without data', () => {
    render(
      <WorkflowProvider>
        <MemoryRouter initialEntries={['/download']}>
          <Routes>
            <Route path="/upload" element={<p>Upload page</p>} />
            <Route path="/download" element={<DownloadScreen />} />
          </Routes>
        </MemoryRouter>
      </WorkflowProvider>,
    )

    expect(screen.getByText('Upload page')).toBeInTheDocument()
  })

  it('has Sign & Download as the breadcrumb and heading', () => {
    renderScreen()

    expect(screen.getByText('Dashboard / James T. / Sign & Download')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Sign & Download' })).toBeInTheDocument()
  })

  describe('downloads', () => {
    it('lists the case numbers under each court form', () => {
      renderScreen()

      expect(screen.getByRole('heading', { name: 'Download Applications' })).toBeInTheDocument()
      expect(within(courtSection(COMMON_PLEAS_TITLE)).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        'B-1900000',
      ])
      expect(within(courtSection(MUNICIPAL_TITLE)).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        'C-18-CRB-000000',
        'C-21-CRB-000000',
      ])
    })

    it('has one Download all button for every court form and a download button for each case', () => {
      renderScreen()

      expect(screen.getAllByRole('button', { name: 'Download all' })).toHaveLength(1)
      for (const title of [COMMON_PLEAS_TITLE, MUNICIPAL_TITLE]) {
        expect(within(courtSection(title)).queryByRole('button', { name: 'Download all' })).not.toBeInTheDocument()
      }
      expect(screen.getByRole('button', { name: 'Download PDF for B-1900000' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Download PDF for C-18-CRB-000000' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Download PDF for C-21-CRB-000000' })).toBeInTheDocument()
    })

    it('shows only the Common Pleas form when there are no Municipal cases', () => {
      renderScreen({ cases: [commonPleasCase] })

      expect(screen.getByRole('heading', { name: COMMON_PLEAS_TITLE })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: MUNICIPAL_TITLE })).not.toBeInTheDocument()
      expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['B-1900000'])
    })

    it('shows only the Municipal form when there are no Common Pleas cases', () => {
      renderScreen({ cases: [municipalCase, dismissedCase] })

      expect(screen.getByRole('heading', { name: MUNICIPAL_TITLE })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: COMMON_PLEAS_TITLE })).not.toBeInTheDocument()
      expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        'C-18-CRB-000000',
        'C-21-CRB-000000',
      ])
    })

    it('leaves out cases with no Hamilton County court form', () => {
      renderScreen({ cases: [commonPleasCase, otherCourtCase] })

      expect(screen.queryByText('X-1')).not.toBeInTheDocument()
      expect(screen.getAllByRole('listitem')).toHaveLength(1)
    })

    it('shows the case number as edited on Review & Edit', () => {
      renderScreen({ cases: [commonPleasCase], forms: { 'cp-1': { caseNumber: 'B-1900001' } } })

      expect(screen.getByRole('button', { name: 'Download PDF for B-1900001' })).toBeInTheDocument()
    })
  })

  describe('sign-off', () => {
    it('starts with the date set to today', () => {
      renderScreen()

      expect(screen.getByLabelText('Date')).toHaveValue(todayValue())
    })

    it('can only sign with a name, a date and the acknowledgement checked', async () => {
      renderScreen()
      const signButton = screen.getByRole('button', { name: 'Sign' })

      expect(signButton).toBeDisabled()
      await userEvent.type(screen.getByLabelText('Attorney name'), 'Jessica R.')
      expect(signButton).toBeDisabled()
      await userEvent.click(screen.getByRole('checkbox', { name: /I have reviewed these applications/ }))
      expect(signButton).toBeEnabled()
      await userEvent.clear(screen.getByLabelText('Date'))
      expect(signButton).toBeDisabled()
    })

    it('keeps downloads disabled until signed', async () => {
      renderScreen()

      downloadButtons().forEach((button) => expect(button).toBeDisabled())
      expect(screen.getByText('Sign to confirm and download the application packets')).toBeInTheDocument()

      await sign()

      downloadButtons().forEach((button) => expect(button).toBeEnabled())
      expect(screen.queryByText('Sign to confirm and download the application packets')).not.toBeInTheDocument()
    })

    it('becomes read-only once signed', async () => {
      renderScreen()
      await sign()

      expect(screen.queryByLabelText('Attorney name')).not.toBeInTheDocument()
      expect(screen.getByText('Jessica R.')).toBeInTheDocument()
      const [year, month, day] = todayValue().split('-')
      expect(screen.getByText(`${month}/${day}/${year}`)).toBeInTheDocument()
      expect(screen.getByRole('checkbox')).toBeChecked()
      expect(screen.getByRole('checkbox')).toBeDisabled()
    })

    it('can resign, which needs the acknowledgement again and disables downloads', async () => {
      renderScreen()
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Resign' }))

      expect(screen.getByLabelText('Attorney name')).toHaveValue('Jessica R.')
      expect(screen.getByRole('checkbox')).not.toBeChecked()
      expect(screen.getByRole('button', { name: 'Sign' })).toBeDisabled()
      downloadButtons().forEach((button) => expect(button).toBeDisabled())
    })
  })

  describe('Back', () => {
    it('goes back to Review & Edit with the form edits kept', async () => {
      const forms = { 'muni-1': { ...municipalFormFromCase(municipalCase), judgeName: 'Hon. C. Park' } }
      renderScreen({ cases: [municipalCase], forms })

      await userEvent.click(screen.getByRole('button', { name: 'Back' }))
      await userEvent.click(screen.getByRole('tab', { name: /Application 1/ }))

      expect(screen.getByRole('heading', { level: 1, name: 'Review & Edit Applications' })).toBeInTheDocument()
      expect(screen.getByLabelText('Judge')).toHaveValue('Hon. C. Park')
    })

    it('needs signing again on returning, with the name and date kept', async () => {
      renderScreen()
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Back' }))
      await userEvent.click(screen.getByRole('button', { name: 'Next' }))

      expect(screen.getByLabelText('Attorney name')).toHaveValue('Jessica R.')
      expect(screen.getByLabelText('Date')).toHaveValue(todayValue())
      expect(screen.getByRole('checkbox')).not.toBeChecked()
      downloadButtons().forEach((button) => expect(button).toBeDisabled())
    })
  })
})
