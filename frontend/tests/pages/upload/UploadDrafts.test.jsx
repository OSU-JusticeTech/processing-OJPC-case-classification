import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import { authClient } from '../../../src/api/auth.js'
import DashboardScreen from '../../../src/pages/dashboard/DashboardScreen.jsx'
import UploadScreen from '../../../src/pages/upload/UploadScreen.jsx'
import ApplicationLayout from '../../../src/shared/ApplicationLayout.jsx'
import { WorkflowProvider, createInitialWorkflow } from '../../../src/state/WorkflowContext.jsx'
import { backendCase, backendResponse, xlsxFile } from '../../fixtures.js'
import { devFixture, json } from '../../devAuthFixtures.js'

const first = backendResponse({
  client: { fullName: 'First Client', dateOfBirth: '1989-04-12', aliases: [] },
  cases: [backendCase({ id: 'cp-1', court: 'HamCo CP', eligible: true })],
})
const second = backendResponse({
  client: { fullName: 'Second Client', dateOfBirth: '1990-01-01', aliases: [] },
  cases: [backendCase({ id: 'cp-2', court: 'HamCo CP', eligible: true })],
})

let client
let uploadRequest
beforeEach(async () => {
  uploadRequest = vi.fn()
  const fixture = devFixture({ override: (path, options) => {
    if (path !== '/api/upload') return undefined
    if (options.headers.get('Authorization') !== 'Bearer opaque-submission-osu-developer') return json({}, 401)
    return uploadRequest(options)
  } })
  client = fixture.client
  await client.loginDev('osu-developer')
  vi.spyOn(authClient, 'request').mockImplementation(client.request)
})
afterEach(async () => { await act(() => client.logout()) })

function renderApp(path = '/dashboard', initialWorkflow) {
  const { container } = render(
    <AuthProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <WorkflowProvider initialWorkflow={initialWorkflow}>
          <Routes>
            <Route path="/dashboard" element={<DashboardScreen />} />
            <Route element={<ApplicationLayout />}>
              <Route path="/upload" element={<UploadScreen />} />
              <Route path="/client-info" element={<p>Client info page</p>} />
            </Route>
          </Routes>
        </WorkflowProvider>
      </MemoryRouter>
    </AuthProvider>,
  )
  return () => container.querySelector('input[type="file"]')
}

async function upload(fileInput, body, name) {
  uploadRequest.mockResolvedValueOnce(json(body))
  await userEvent.upload(fileInput(), xlsxFile(name))
  await screen.findByText(`${name} uploaded`)
}

async function startDraftWithUpload() {
  const fileInput = renderApp()
  await userEvent.click(screen.getByRole('button', { name: 'New application' }))
  await upload(fileInput, first, 'first.xlsx')
  return fileInput
}

function breadcrumbDashboardLink() {
  return within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'Dashboard' })
}

// A saved application that has moved past Upload
function renderSavedApplication() {
  return renderApp('/upload', {
    ...createInitialWorkflow(),
    upload: { fileName: 'first.xlsx', data: first, selectedCaseIds: ['cp-1'] },
    client: { fullName: 'First Client' },
    cases: [{ id: 'cp-1' }],
  })
}

describe('Draft applications', () => {
  it('replaces the data when a draft re-uploads, without asking', async () => {
    const fileInput = await startDraftWithUpload()
    await upload(fileInput, second, 'second.xlsx')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await userEvent.click(breadcrumbDashboardLink())
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByRole('button', { name: /Second Client.*second.xlsx/ })).toBeInTheDocument()
  })

  it('saves the application when the user clicks Next', async () => {
    await startDraftWithUpload()
    await userEvent.click(screen.getByRole('button', { name: /next/i }))

    expect(screen.getByText('Client info page')).toBeInTheDocument()
    const mainNav = screen.getByRole('navigation', { name: 'Main' })
    await userEvent.click(within(mainNav).getByRole('link', { name: 'Dashboard' }))
    expect(screen.getByText('First Client')).toBeInTheDocument()
  })

  it('leaves a draft with nothing uploaded without asking', async () => {
    renderApp()
    await userEvent.click(screen.getByRole('button', { name: 'New application' }))
    await userEvent.click(breadcrumbDashboardLink())

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'No applications yet' })).toBeInTheDocument()
  })

  describe('leaving a draft after uploading', () => {
    it('asks to save, and Save adds it to the Dashboard', async () => {
      await startDraftWithUpload()
      await userEvent.click(breadcrumbDashboardLink())

      const dialog = screen.getByRole('dialog', { name: 'Save this application?' })
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      expect(screen.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument()
      expect(screen.getByText('First Client')).toBeInTheDocument()
    })

    it("discards the draft on Don't save", async () => {
      await startDraftWithUpload()
      await userEvent.click(breadcrumbDashboardLink())
      await userEvent.click(screen.getByRole('button', { name: "Don't save" }))

      expect(screen.getByRole('heading', { name: 'No applications yet' })).toBeInTheDocument()
      expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
    })

    it('stays on Upload on Cancel', async () => {
      await startDraftWithUpload()
      await userEvent.click(breadcrumbDashboardLink())
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByText('first.xlsx uploaded')).toBeInTheDocument()
    })

    it('also asks from the Dashboard tab', async () => {
      await startDraftWithUpload()
      const mainNav = screen.getByRole('navigation', { name: 'Main' })
      await userEvent.click(within(mainNav).getByRole('link', { name: 'Dashboard' }))

      expect(screen.getByRole('dialog', { name: 'Save this application?' })).toBeInTheDocument()
    })
  })

  describe('re-uploading in a saved application', () => {
    it('asks first, and Cancel keeps everything', async () => {
      const fileInput = renderSavedApplication()
      await userEvent.upload(fileInput(), xlsxFile('second.xlsx'))

      expect(screen.getByRole('dialog', { name: 'Replace this spreadsheet?' })).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.getByText('first.xlsx uploaded')).toBeInTheDocument()
      expect(uploadRequest).not.toHaveBeenCalled()
      await userEvent.click(breadcrumbDashboardLink())
      expect(screen.getAllByRole('listitem')).toHaveLength(1)
      expect(screen.getByRole('button', { name: /First Client.*first.xlsx/ })).toBeInTheDocument()
    })

    it('replaces the data in the same application on Replace', async () => {
      const fileInput = renderSavedApplication()
      uploadRequest.mockResolvedValueOnce(json(second))
      await userEvent.upload(fileInput(), xlsxFile('second.xlsx'))
      await userEvent.click(screen.getByRole('button', { name: 'Replace' }))
      await screen.findByText('second.xlsx uploaded')

      expect(screen.getByText('Client information')).toHaveAttribute('aria-disabled', 'true')
      await userEvent.click(breadcrumbDashboardLink())
      expect(screen.getAllByRole('listitem')).toHaveLength(1)
      expect(screen.getByRole('button', { name: /Second Client.*second.xlsx/ })).toBeInTheDocument()
    })

    it('keeps the saved application and opens a new draft on Start new application', async () => {
      const fileInput = renderSavedApplication()
      uploadRequest.mockResolvedValueOnce(json(second))
      await userEvent.upload(fileInput(), xlsxFile('second.xlsx'))
      await userEvent.click(screen.getByRole('button', { name: 'Start new application' }))
      await screen.findByText('second.xlsx uploaded')

      await userEvent.click(breadcrumbDashboardLink())
      await userEvent.click(screen.getByRole('button', { name: 'Save' }))
      expect(screen.getAllByRole('listitem')).toHaveLength(2)
      expect(screen.getByRole('button', { name: /First Client.*first.xlsx/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Second Client.*second.xlsx/ })).toBeInTheDocument()
    })

    it('applies a late replacement only to its original application after switching', async () => {
      const fileInput = renderSavedApplication()
      const pending = Promise.withResolvers()
      uploadRequest.mockReturnValueOnce(pending.promise)
      await userEvent.upload(fileInput(), xlsxFile('second.xlsx'))
      await userEvent.click(screen.getByRole('button', { name: 'Replace' }))
      expect(uploadRequest).toHaveBeenCalledOnce()

      await userEvent.click(breadcrumbDashboardLink())
      await userEvent.click(screen.getByRole('button', { name: 'New application' }))
      await act(async () => pending.resolve(json(second)))
      expect(screen.queryByText('second.xlsx uploaded')).not.toBeInTheDocument()
      await userEvent.click(breadcrumbDashboardLink())
      expect(screen.getAllByRole('listitem')).toHaveLength(1)
      expect(screen.getByRole('button', { name: /Second Client.*second.xlsx/ })).toBeInTheDocument()
    })

    it('drops an upload that completes after logout', async () => {
      const fileInput = renderApp('/upload')
      const pending = Promise.withResolvers()
      uploadRequest.mockReturnValueOnce(pending.promise)
      await userEvent.upload(fileInput(), xlsxFile('second.xlsx'))
      expect(uploadRequest).toHaveBeenCalledOnce()
      await act(() => client.logout())
      await act(async () => pending.resolve(json(second)))
      expect(screen.getByRole('button', { name: /next/i })).toBeDisabled()
      expect(screen.queryByText('second.xlsx uploaded')).not.toBeInTheDocument()
    })
  })
})
