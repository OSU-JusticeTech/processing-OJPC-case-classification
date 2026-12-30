// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: (_service, ...args) => fetch(...args),
}))

import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import UploadScreen from '../../../src/pages/upload/UploadScreen.jsx'
import { useWorkflow, WorkflowProvider } from '../../../src/state/WorkflowContext.jsx'
import { backendCase, backendResponse, mockFetchJson, xlsxFile } from '../../fixtures.js'
import { devFixture } from '../../devAuthFixtures.js'

// Shows the filing action each case carries into the application forms
function CaseActions() {
  const { workflow } = useWorkflow()
  return <output>{workflow.cases.map((c) => `${c.caseNumber}: ${c.action || 'none'}`).join(', ')}</output>
}

function renderScreen(client) {
  const { container } = render(
    <AuthProvider client={client}>
      <WorkflowProvider>
        <MemoryRouter>
          <UploadScreen />
          <CaseActions />
        </MemoryRouter>
      </WorkflowProvider>
    </AuthProvider>,
  )
  return { input: container.querySelector('input[type="file"]') }
}

function totalApplications() {
  const row = screen.getByRole('row', { name: /Total Applications/ })
  return within(row).getAllByRole('cell')[1].textContent
}

const response = backendResponse({
  cases: [
    backendCase({ id: 'cp-1', caseNumber: 'B-1900000', court: 'HamCo CP', eligible: true }),
    backendCase({
      id: 'muni-1',
      caseNumber: 'C-18-CRB-000000',
      court: 'HamCo Muni',
      eligibility: 'Yes, expunge',
      eligible: true,
    }),
    backendCase({
      id: 'no-1',
      caseNumber: 'C-21-TRD-000000',
      court: 'HamCo Muni',
      eligibility: 'No, TRD',
      eligible: false,
    }),
  ],
})

describe('UploadScreen', () => {
  it('starts with nothing selected and "Next" disabled', () => {
    renderScreen()

    expect(totalApplications()).toBe('0')
    expect(screen.getByRole('button', { name: /next/i })).toBeDisabled()
  })

  it('shows uploaded cases with only eligible ones pre-selected', async () => {
    mockFetchJson(response)
    const { input } = renderScreen()

    await userEvent.upload(input, xlsxFile('client.xlsx'))

    expect(await screen.findByText('client.xlsx uploaded')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Select case B-1900000' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Select case C-18-CRB-000000' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Select case C-21-TRD-000000' })).not.toBeChecked()
    expect(totalApplications()).toBe('2')
    expect(screen.getByRole('button', { name: /next/i })).toBeEnabled()
  })

  it('updates the summary when cases are unchecked', async () => {
    mockFetchJson(response)
    const { input } = renderScreen()
    await userEvent.upload(input, xlsxFile())
    await screen.findByText(/uploaded/)

    await userEvent.click(screen.getByRole('checkbox', { name: 'Select case B-1900000' }))
    expect(totalApplications()).toBe('1')

    await userEvent.click(screen.getByRole('checkbox', { name: 'Select case C-18-CRB-000000' }))
    expect(totalApplications()).toBe('0')
    expect(screen.getByRole('button', { name: /next/i })).toBeDisabled()
  })

  it('does not choose a filing action for a barred case that staff select', async () => {
    mockFetchJson(backendResponse({
      cases: [backendCase({
        caseNumber: 'B-1900000',
        eligibility: 'Seal: Statutory bar | Expunge: Statutory bar',
        eligible: false,
      })],
    }))
    const { input } = renderScreen()
    await userEvent.upload(input, xlsxFile())

    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select case B-1900000' }))
    await userEvent.click(screen.getByRole('button', { name: /next/i }))

    expect(screen.getByRole('status')).toHaveTextContent('B-1900000: none')
  })

  it('shows the server error when the upload fails', async () => {
    mockFetchJson({ detail: 'No CHS case tables were found in the workbook.' }, { ok: false, status: 400 })
    const { input } = renderScreen()

    await userEvent.upload(input, xlsxFile())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No CHS case tables were found in the workbook.',
    )
    expect(screen.queryByText(/uploaded/)).not.toBeInTheDocument()
  })

  it('shows an error and does not call the server for a non-.xlsx file', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    renderScreen()

    await userEvent.upload(
      screen.getByRole('button', { name: /drag and drop/i }).querySelector('input'),
      new File(['a,b'], 'client.csv', { type: 'text/csv' }),
      { applyAccept: false },
    )

    expect(screen.getByRole('alert')).toHaveTextContent(/isn't a supported file/)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('downloads the signed synthetic spreadsheet through the authenticated Submission session', async () => {
    const blob = new Blob(['synthetic workbook'])
    const { client, network } = devFixture({ override: (input) => input === '/api/auth/dev/sample' ? { ok: true, status: 200, blob: async () => blob } : undefined })
    await client.loginDev('ojpc-staff')
    renderScreen(client)
    URL.createObjectURL = vi.fn(() => 'blob:synthetic-sheet')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    expect(screen.getByText(/Do not upload real client data/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Download synthetic CHS spreadsheet' }))
    const [, options] = network.mock.calls.find(([input]) => input === '/api/auth/dev/sample')
    expect(options.headers.get('Authorization')).toBe('Bearer opaque-submission-ojpc-staff')
    expect(URL.createObjectURL).toHaveBeenCalledWith(blob)
    expect(click).toHaveBeenCalledOnce()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic-sheet')
    await act(() => client.logout())
  })

  it('does not download a synthetic sample that finishes after logout', async () => {
    let finish
    const body = new Promise((resolve) => { finish = resolve })
    const { client } = devFixture({ override: (input) => input === '/api/auth/dev/sample' ? { ok: true, status: 200, blob: () => body } : undefined })
    await client.loginDev('osu-developer')
    renderScreen(client)
    URL.createObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    await userEvent.click(screen.getByRole('button', { name: 'Download synthetic CHS spreadsheet' }))
    await act(() => client.logout())
    finish(new Blob(['synthetic workbook']))
    expect(await screen.findByRole('alert')).toHaveTextContent('session has ended')
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(click).not.toHaveBeenCalled()
  })
})
