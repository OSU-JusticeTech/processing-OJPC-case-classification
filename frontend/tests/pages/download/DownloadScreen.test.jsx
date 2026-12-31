// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: (_service, ...args) => fetch(...args),
}))

import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import JSZip from 'jszip'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import ApplicationsScreen from '../../../src/pages/applications/ApplicationsScreen.jsx'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import { municipalFormFromCase } from '../../../src/pages/applications/MunicipalForm.jsx'
import DashboardScreen from '../../../src/pages/dashboard/DashboardScreen.jsx'
import DownloadScreen from '../../../src/pages/download/DownloadScreen.jsx'
import ApplicationLayout from '../../../src/shared/ApplicationLayout.jsx'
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
            <Route path="/login" element={<p>Login page</p>} />
            <Route path="/upload" element={<p>Upload page</p>} />
            <Route path="/dashboard" element={<DashboardScreen />} />
            <Route element={<ApplicationLayout />}>
              <Route path="/applications" element={<ApplicationsScreen />} />
              <Route path="/download" element={<DownloadScreen />} />
            </Route>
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

function downloadListItems() {
  return within(screen.getByRole('heading', { name: 'Download applications' }).closest('.card'))
    .getAllByRole('listitem')
    .map((li) => li.textContent)
}

function downloadButtons() {
  return [
    ...screen.getAllByRole('button', { name: 'Download all' }),
    ...screen.getAllByRole('button', { name: /^Download PDF for/ }),
  ]
}

function pdfResponse(label) {
  const pdf = new Blob([`%PDF ${label}`], { type: 'application/pdf' })
  return { ok: true, headers: new Headers({ 'Content-Type': 'application/pdf' }), blob: () => Promise.resolve(pdf) }
}

// Records each saved file's name and contents instead of downloading it
function captureDownloads() {
  const blobs = new Map()
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn((blob) => {
      const url = `blob:download-${blobs.size}`
      blobs.set(url, blob)
      return url
    })
    static revokeObjectURL = vi.fn()
  })
  const downloads = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    downloads.push({ filename: this.download, blob: blobs.get(this.href) })
  })
  return downloads
}

async function zipContents(blob) {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer())
  const contents = {}
  for (const [name, entry] of Object.entries(zip.files)) {
    if (!entry.dir) contents[name] = await entry.async('string')
  }
  return contents
}

const UNDERSTAND = /I understand that this feature prepares draft forms/

// Clicks Sign, then confirms the disclaimer popup
async function confirmDisclaimer() {
  await userEvent.click(screen.getByRole('button', { name: 'Sign' }))
  const dialog = screen.getByRole('dialog', { name: 'Disclaimer' })
  await userEvent.click(within(dialog).getByRole('checkbox', { name: UNDERSTAND }))
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm and sign' }))
}

async function sign(name = 'Jessica R.') {
  await userEvent.type(screen.getByLabelText('Reviewer name'), name)
  await confirmDisclaimer()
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

  it('has Sign & download as the breadcrumb and heading', () => {
    renderScreen()

    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent(
      'DashboardJames T.Sign & download',
    )
    expect(screen.getByRole('heading', { level: 1, name: 'Sign & download' })).toBeInTheDocument()
  })

  describe('downloads', () => {
    it('lists the case numbers under each court form', () => {
      renderScreen()

      expect(screen.getByRole('heading', { name: 'Download applications' })).toBeInTheDocument()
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
      expect(downloadListItems()).toEqual(['B-1900000'])
    })

    it('shows only the Municipal form when there are no Common Pleas cases', () => {
      renderScreen({ cases: [municipalCase, dismissedCase] })

      expect(screen.getByRole('heading', { name: MUNICIPAL_TITLE })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: COMMON_PLEAS_TITLE })).not.toBeInTheDocument()
      expect(downloadListItems()).toEqual(['C-18-CRB-000000', 'C-21-CRB-000000'])
    })

    it('leaves out cases with no Hamilton County court form', () => {
      renderScreen({ cases: [commonPleasCase, otherCourtCase] })

      expect(screen.queryByText('X-1')).not.toBeInTheDocument()
      expect(downloadListItems()).toHaveLength(1)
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

    it('downloads all applications as one ZIP with a PDF per case and prevents overlapping requests', async () => {
      let finishFirstRequest
      const fetch = vi.spyOn(globalThis, 'fetch')
        .mockImplementationOnce(() => new Promise((resolve) => { finishFirstRequest = resolve }))
        .mockResolvedValue(pdfResponse('municipal'))
      const downloads = captureDownloads()
      renderScreen({ cases: [commonPleasCase, municipalCase] })
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Download all' }))

      downloadButtons().forEach((button) => expect(button).toBeDisabled())
      await userEvent.click(screen.getByRole('button', { name: 'Download PDF for C-18-CRB-000000' }))
      expect(fetch).toHaveBeenCalledTimes(1)

      await act(async () => {
        finishFirstRequest(pdfResponse('common pleas'))
      })

      await waitFor(() => expect(downloads).toHaveLength(1))
      expect(downloads[0].filename).toBe('sealing-expungement-applications-James-T.zip')
      expect(await zipContents(downloads[0].blob)).toEqual({
        'hamilton-county-court-of-common-pleas/common-pleas-B-1900000.pdf': '%PDF common pleas',
        'hamilton-county-municipal-court/municipal-C-18-CRB-000000.pdf': '%PDF municipal',
      })
      expect(fetch).toHaveBeenCalledTimes(2)
      downloadButtons().forEach((button) => expect(button).toBeEnabled())
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(document.querySelector('a[download]')).toBeNull()
    })

    it('discards a single PDF body that finishes after sign-out', async () => {
      let finishBody
      const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        headers: new Headers({ 'Content-Type': 'application/pdf' }),
        blob: () => new Promise((resolve) => { finishBody = resolve }),
      })
      const downloads = captureDownloads()
      renderScreen({ cases: [commonPleasCase] })
      await sign()
      await userEvent.click(screen.getByRole('button', { name: 'Download PDF for B-1900000' }))
      await waitFor(() => expect(finishBody).toBeTypeOf('function'))

      await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
      expect(screen.getByText('Login page')).toBeInTheDocument()
      await act(async () => { finishBody(new Blob(['%PDF synthetic late response'])) })

      expect(fetch).toHaveBeenCalledTimes(1)
      expect(downloads).toHaveLength(0)
      expect(URL.createObjectURL).not.toHaveBeenCalled()
    })

    it.each(['success', 'error'])('stops the ZIP sequence after sign-out even if the pending PDF returns %s', async (outcome) => {
      let finishFirstRequest
      const fetch = vi.spyOn(globalThis, 'fetch')
        .mockImplementationOnce(() => new Promise((resolve) => { finishFirstRequest = resolve }))
        .mockResolvedValue(pdfResponse('municipal'))
      const generateZip = vi.spyOn(JSZip.prototype, 'generateAsync')
      const downloads = captureDownloads()
      renderScreen({ cases: [commonPleasCase, municipalCase] })
      await sign()
      await userEvent.click(screen.getByRole('button', { name: 'Download all' }))
      expect(fetch).toHaveBeenCalledTimes(1)

      await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
      expect(screen.getByText('Login page')).toBeInTheDocument()
      await act(async () => {
        finishFirstRequest(outcome === 'success' ? pdfResponse('late common pleas') : {
          ok: false,
          text: async () => '{"detail":"Synthetic generation failure."}',
        })
      })

      expect(fetch).toHaveBeenCalledTimes(1)
      expect(generateZip).not.toHaveBeenCalled()
      expect(downloads).toHaveLength(0)
      expect(URL.createObjectURL).not.toHaveBeenCalled()
    })

    it('stops ZIP assembly when a PDF byte read completes after sign-out', async () => {
      let finishBytes
      const response = pdfResponse('synthetic')
      const pdf = await response.blob()
      vi.spyOn(pdf, 'arrayBuffer').mockImplementation(() => new Promise((resolve) => { finishBytes = resolve }))
      const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response)
      const generateZip = vi.spyOn(JSZip.prototype, 'generateAsync')
      const downloads = captureDownloads()
      renderScreen({ cases: [commonPleasCase, municipalCase] })
      await sign()
      await userEvent.click(screen.getByRole('button', { name: 'Download all' }))
      await waitFor(() => expect(finishBytes).toBeTypeOf('function'))

      await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
      expect(screen.getByText('Login page')).toBeInTheDocument()
      await act(async () => { finishBytes(new Uint8Array([37, 80, 68, 70]).buffer) })

      expect(fetch).toHaveBeenCalledTimes(1)
      expect(generateZip).not.toHaveBeenCalled()
      expect(downloads).toHaveLength(0)
      expect(URL.createObjectURL).not.toHaveBeenCalled()
    })

    it('does not save a ZIP that finishes building after sign-out', async () => {
      let finishZip
      const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(pdfResponse('synthetic'))
      const generateZip = vi.spyOn(JSZip.prototype, 'generateAsync')
        .mockImplementation(() => new Promise((resolve) => { finishZip = resolve }))
      const downloads = captureDownloads()
      renderScreen({ cases: [commonPleasCase, municipalCase] })
      await sign()
      await userEvent.click(screen.getByRole('button', { name: 'Download all' }))
      await waitFor(() => expect(generateZip).toHaveBeenCalledTimes(1))
      expect(fetch).toHaveBeenCalledTimes(2)

      await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
      expect(screen.getByText('Login page')).toBeInTheDocument()
      await act(async () => { finishZip(new Uint8Array([80, 75])) })

      expect(downloads).toHaveLength(0)
      expect(URL.createObjectURL).not.toHaveBeenCalled()
      expect(fetch).toHaveBeenCalledTimes(2)
    })

    it('reports a ZIP creation failure and permits a retry', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(pdfResponse('synthetic'))
      vi.spyOn(JSZip.prototype, 'generateAsync').mockRejectedValue(new Error('Synthetic ZIP failure'))
      const downloads = captureDownloads()
      renderScreen({ cases: [commonPleasCase] })
      await sign()
      await userEvent.click(screen.getByRole('button', { name: 'Download all' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Could not prepare the download. Please try again.')
      downloadButtons().forEach((button) => expect(button).toBeEnabled())
      expect(downloads).toHaveLength(0)
    })

    it('puts every case in the ZIP with no limit, keeping duplicate case numbers apart', async () => {
      const manyCases = Array.from({ length: 15 }, (_, i) => uiCase({
        id: `cp-${i}`,
        caseNumber: i === 14 ? 'B-2400000' : `B-24000${String(i).padStart(2, '0')}`,
      }))
      vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(pdfResponse('case')))
      const downloads = captureDownloads()
      renderScreen({ cases: manyCases })
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Download all' }))

      await waitFor(() => expect(downloads).toHaveLength(1))
      const files = Object.keys(await zipContents(downloads[0].blob))
      expect(files).toHaveLength(15)
      expect(files).toContain('hamilton-county-court-of-common-pleas/common-pleas-B-2400000.pdf')
      expect(files).toContain('hamilton-county-court-of-common-pleas/common-pleas-B-2400000-2.pdf')
    })

    it('leaves failed cases out of the ZIP and lists their errors', async () => {
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce({ ok: false, text: () => Promise.resolve('{"detail":"Complete the required fields."}') })
        .mockResolvedValue(pdfResponse('municipal'))
      const downloads = captureDownloads()
      renderScreen({ cases: [commonPleasCase, municipalCase] })
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Download all' }))

      await waitFor(() => expect(downloads).toHaveLength(1))
      expect(Object.keys(await zipContents(downloads[0].blob))).toEqual(['hamilton-county-municipal-court/municipal-C-18-CRB-000000.pdf'])
      expect(screen.getByRole('alert')).toHaveTextContent('Case B-1900000: Complete the required fields.')
    })

    it('does not show missing-info warnings here and still allows downloads', async () => {
      renderScreen({ cases: [commonPleasCase, uiCase({ ...municipalCase, charges: [], degrees: [] })] })

      expect(screen.queryByText(/missing info/i)).not.toBeInTheDocument()
      await sign()
      downloadButtons().forEach((button) => expect(button).toBeEnabled())
    })

    it('does not show a missing-info note when everything is filled', () => {
      renderScreen({ cases: [commonPleasCase, municipalCase] })

      expect(screen.queryByText(/missing info/)).not.toBeInTheDocument()
    })

    it('downloads a single case as its own PDF, not a ZIP', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(pdfResponse('municipal'))
      const downloads = captureDownloads()
      renderScreen({ cases: [commonPleasCase, municipalCase] })
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Download PDF for C-18-CRB-000000' }))

      await waitFor(() => expect(downloads).toHaveLength(1))
      expect(downloads[0].filename).toBe('municipal-C-18-CRB-000000.pdf')
      expect(await downloads[0].blob.text()).toBe('%PDF municipal')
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

    it('can only click Sign with a name and a date', async () => {
      renderScreen()
      const signButton = screen.getByRole('button', { name: 'Sign' })

      expect(signButton).toBeDisabled()
      await userEvent.type(screen.getByLabelText('Reviewer name'), 'Jessica R.')
      expect(signButton).toBeEnabled()
      await userEvent.clear(screen.getByLabelText('Date'))
      expect(signButton).toBeDisabled()
    })

    it('shows the review statement on the page without a checkbox', () => {
      renderScreen()

      expect(screen.getByText(/By signing, I confirm I have reviewed these applications/)).toBeInTheDocument()
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    })

    describe('disclaimer', () => {
      it('opens the disclaimer on Sign without signing yet', async () => {
        renderScreen()
        await userEvent.type(screen.getByLabelText('Reviewer name'), 'Jessica R.')

        await userEvent.click(screen.getByRole('button', { name: 'Sign' }))

        const dialog = screen.getByRole('dialog', { name: 'Disclaimer' })
        expect(dialog).toHaveTextContent('All completed forms require independent attorney review before filing.')
        expect(dialog).toHaveTextContent('Reviewing attorneys must verify material information')
        downloadButtons().forEach((button) => expect(button).toBeDisabled())
      })

      it('only allows Confirm and sign once the statement is checked, then signs', async () => {
        renderScreen()
        await userEvent.type(screen.getByLabelText('Reviewer name'), 'Jessica R.')
        await userEvent.click(screen.getByRole('button', { name: 'Sign' }))
        const dialog = screen.getByRole('dialog', { name: 'Disclaimer' })
        const confirm = within(dialog).getByRole('button', { name: 'Confirm and sign' })

        expect(confirm).toBeDisabled()
        await userEvent.click(within(dialog).getByRole('checkbox', { name: UNDERSTAND }))
        expect(confirm).toBeEnabled()
        await userEvent.click(confirm)

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Resign' })).toBeInTheDocument()
        downloadButtons().forEach((button) => expect(button).toBeEnabled())
      })

      it.each([
        ['Cancel', () => userEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
        ['Escape', () => userEvent.keyboard('{Escape}')],
      ])('does not sign on %s', async (_, close) => {
        renderScreen()
        await userEvent.type(screen.getByLabelText('Reviewer name'), 'Jessica R.')
        await userEvent.click(screen.getByRole('button', { name: 'Sign' }))
        await userEvent.click(screen.getByRole('checkbox', { name: UNDERSTAND }))

        await close()

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(screen.getByLabelText('Reviewer name')).toHaveValue('Jessica R.')
        downloadButtons().forEach((button) => expect(button).toBeDisabled())
      })

      it('asks again after Resign, starting unchecked', async () => {
        renderScreen()
        await sign()

        await userEvent.click(screen.getByRole('button', { name: 'Resign' }))
        await userEvent.click(screen.getByRole('button', { name: 'Sign' }))

        expect(screen.getByRole('checkbox', { name: UNDERSTAND })).not.toBeChecked()
      })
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

      expect(screen.queryByLabelText('Reviewer name')).not.toBeInTheDocument()
      expect(screen.getByText('Jessica R.')).toBeInTheDocument()
      const [year, month, day] = todayValue().split('-')
      expect(screen.getByText(`${month}/${day}/${year}`)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Sign' })).not.toBeInTheDocument()
    })

    it('can resign, which disables downloads until signed again', async () => {
      renderScreen()
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Resign' }))

      expect(screen.getByLabelText('Reviewer name')).toHaveValue('Jessica R.')
      expect(screen.getByRole('button', { name: 'Sign' })).toBeEnabled()
      downloadButtons().forEach((button) => expect(button).toBeDisabled())
    })
  })

  describe('Back', () => {
    it('goes back to Review & Edit with the form edits kept', async () => {
      const forms = { 'muni-1': { ...municipalFormFromCase(municipalCase), charges: 'Edited charges' } }
      renderScreen({ cases: [municipalCase], forms })

      await userEvent.click(screen.getByRole('button', { name: 'Back' }))
      await userEvent.click(screen.getByRole('tab', { name: 'Hamilton County Municipal Court' }))
      await userEvent.click(screen.getByRole('tab', { name: /C-18-CRB-000000/ }))

      expect(screen.getByRole('heading', { level: 1, name: 'Review & edit' })).toBeInTheDocument()
      expect(screen.getByLabelText('Charges')).toHaveValue('Edited charges')
    })

    it('needs signing again on returning, with the name and date kept', async () => {
      renderScreen()
      await sign()

      await userEvent.click(screen.getByRole('button', { name: 'Back' }))
      await userEvent.click(screen.getByRole('button', { name: 'Next' }))

      expect(screen.getByLabelText('Reviewer name')).toHaveValue('Jessica R.')
      expect(screen.getByLabelText('Date')).toHaveValue(todayValue())
      expect(screen.getByRole('button', { name: 'Sign' })).toBeInTheDocument()
      downloadButtons().forEach((button) => expect(button).toBeDisabled())
    })
  })

  describe('Dashboard', () => {
    it('goes to the Dashboard', async () => {
      renderScreen()

      await userEvent.click(screen.getByRole('button', { name: 'Dashboard' }))

      expect(screen.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument()
    })

    it('saves the sign-off so the Dashboard can mark the application Done, and clears it on Resign', async () => {
      renderScreen()

      await sign()
      await userEvent.click(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'Dashboard' }))
      expect(screen.getByText('Done')).toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: 'James T.' }))
      await confirmDisclaimer()
      await userEvent.click(screen.getByRole('button', { name: 'Resign' }))
      await userEvent.click(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'Dashboard' }))
      expect(screen.getByText('Ready to sign')).toBeInTheDocument()
    })
  })
})
