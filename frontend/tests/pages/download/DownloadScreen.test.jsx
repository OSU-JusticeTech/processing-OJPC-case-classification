// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: (_service, ...args) => fetch(...args),
}))

import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import ApplicationsScreen from '../../../src/pages/applications/ApplicationsScreen.jsx'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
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
  afterEach(() => vi.unstubAllGlobals())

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

    it('sends the reviewed Common Pleas data to the PDF endpoint and displays server errors', async () => {
      const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        text: () => Promise.resolve('{"detail":"A valid Social Security number is required."}'),
      })
      const forms = {
        'cp-1': {
          caseNumber: 'B-1900001',
          judgeName: 'Hon. A. Martinez',
          action: 'EXPUNGE',
          resultType: 'CONVICTION',
          resultDate: '2020-03-14',
          charges: 'Possession of a Controlled Substance',
          reasons: ['EMPLOYMENT'],
          otherReason: '',
        },
      }
      renderScreen({ cases: [commonPleasCase], forms })
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Download PDF for B-1900001' }))

      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(
        'A valid Social Security number is required.',
      ))
      expect(fetch).toHaveBeenCalledWith('/api/forms', expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      }))
      expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
        courtForm: 'COMMON_PLEAS',
        client: fullClient(),
        form: forms['cp-1'],
      })
    })

    it('downloads successful PDFs with distinct case filenames and prevents overlapping requests', async () => {
      const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' })
      let finishFirstRequest
      const fetch = vi.spyOn(globalThis, 'fetch')
        .mockImplementationOnce(() => new Promise((resolve) => { finishFirstRequest = resolve }))
        .mockResolvedValue({ ok: true, headers: new Headers({ 'Content-Type': 'application/pdf' }), blob: () => Promise.resolve(pdf) })
      const createObjectURL = vi.fn(() => 'blob:generated-pdf')
      vi.stubGlobal('URL', class extends URL {
        static createObjectURL = createObjectURL
        static revokeObjectURL = vi.fn()
      })
      const downloads = []
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
        downloads.push({ filename: this.download, href: this.href })
      })
      renderScreen({ cases: [commonPleasCase, municipalCase] })
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Download all' }))

      downloadButtons().forEach((button) => expect(button).toBeDisabled())
      await userEvent.click(screen.getByRole('button', { name: 'Download PDF for C-18-CRB-000000' }))
      expect(fetch).toHaveBeenCalledTimes(1)

      await act(async () => {
        finishFirstRequest({ ok: true, headers: new Headers({ 'Content-Type': 'application/pdf' }), blob: () => Promise.resolve(pdf) })
      })

      await waitFor(() => expect(downloads).toEqual([
        { filename: 'common-pleas-B-1900000.pdf', href: 'blob:generated-pdf' },
        { filename: 'municipal-C-18-CRB-000000.pdf', href: 'blob:generated-pdf' },
      ]))
      expect(createObjectURL).toHaveBeenCalledWith(pdf)
      expect(fetch).toHaveBeenCalledTimes(2)
      downloadButtons().forEach((button) => expect(button).toBeEnabled())
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(document.querySelector('a[download]')).toBeNull()
    })

    it('keeps every case error visible when downloading all applications', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        text: () => Promise.resolve('{"detail":"Complete the required fields."}'),
      })
      renderScreen({ cases: [commonPleasCase, municipalCase] })
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Download all' }))

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Case B-1900000: Complete the required fields.')
        expect(screen.getByRole('alert')).toHaveTextContent('Case C-18-CRB-000000: Complete the required fields.')
      })
    })

    it('shows a network error and allows a successful on-demand retry', async () => {
      const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' })
      const fetch = vi.spyOn(globalThis, 'fetch')
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValue({
          ok: true,
          headers: new Headers({ 'Content-Type': 'application/pdf' }),
          blob: () => Promise.resolve(pdf),
        })
      vi.stubGlobal('URL', class extends URL {
        static createObjectURL = vi.fn(() => 'blob:generated-pdf')
        static revokeObjectURL = vi.fn()
      })
      const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
      renderScreen({ cases: [commonPleasCase] })
      await sign()
      expect(fetch).not.toHaveBeenCalled()

      const button = screen.getByRole('button', { name: 'Download PDF for B-1900000' })
      await userEvent.click(button)

      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(
        'Case B-1900000: Could not reach the PDF service. Check your connection and try again.',
      ))
      downloadButtons().forEach((control) => expect(control).toBeEnabled())
      expect(download).not.toHaveBeenCalled()
      expect(fetch).toHaveBeenCalledTimes(1)

      await userEvent.click(button)

      await waitFor(() => expect(download).toHaveBeenCalledTimes(1))
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      downloadButtons().forEach((control) => expect(control).toBeEnabled())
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

      expect(screen.getByRole('button', { name: 'Download PDF for B-1900000' })).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Download PDF for C-18-CRB-000000' })).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Download PDF for C-21-CRB-000000' })).toBeEnabled()
      expect(screen.queryByText('Sign to confirm and download the application packets')).not.toBeInTheDocument()
    })

    it('sends the reviewed Municipal data to the Municipal PDF endpoint', async () => {
      const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        text: () => Promise.resolve('{"detail":"Phone number is required."}'),
      })
      const municipalForm = {
        caseNumber: 'C-18-CRB-000001',
        judgeName: 'Hon. B. Lee',
        applicationType: 'EXPUNGE_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE',
        resultDate: '2018-08-02',
        charges: 'Disorderly Conduct (M4)',
      }
      renderScreen({ cases: [municipalCase], forms: { 'muni-1': municipalForm } })
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Download PDF for C-18-CRB-000001' }))

      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Phone number is required.'))
      expect(fetch).toHaveBeenCalledWith('/api/forms', expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      }))
      expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
        courtForm: 'MUNICIPAL',
        client: fullClient(),
        form: municipalForm,
      })
    })

    it('downloads each reviewed court form through the shared endpoint', async () => {
      const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        text: () => Promise.resolve('{"detail":"PDF generation test response."}'),
      })
      renderScreen()
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Download all' }))

      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
      expect(fetch.mock.calls.map(([, options]) => JSON.parse(options.body).courtForm)).toEqual([
        'COMMON_PLEAS',
        'MUNICIPAL',
        'MUNICIPAL',
      ])
      expect(screen.getByRole('alert')).toHaveTextContent('PDF generation test response.')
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
