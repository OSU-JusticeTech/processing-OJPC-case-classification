import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import DashboardScreen from '../../../src/pages/dashboard/DashboardScreen.jsx'
import UploadScreen from '../../../src/pages/upload/UploadScreen.jsx'
import ApplicationLayout from '../../../src/shared/ApplicationLayout.jsx'
import { WORKFLOW_STORAGE_KEY, WorkflowProvider, createInitialWorkflow } from '../../../src/state/WorkflowContext.jsx'
import { backendCase, backendResponse, mockFetchJson, xlsxFile } from '../../fixtures.js'

const first = backendResponse({
  client: { fullName: 'First Client', dateOfBirth: '1989-04-12', aliases: [] },
  cases: [backendCase({ id: 'cp-1', court: 'HamCo CP', eligible: true })],
})
const second = backendResponse({
  client: { fullName: 'Second Client', dateOfBirth: '1990-01-01', aliases: [] },
  cases: [backendCase({ id: 'cp-2', court: 'HamCo CP', eligible: true })],
})

function renderApp(path = '/dashboard') {
  const { container } = render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <WorkflowProvider>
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

function storedSessions() {
  return JSON.parse(window.sessionStorage.getItem(WORKFLOW_STORAGE_KEY)).sessions
}

async function upload(fileInput, body, name) {
  mockFetchJson(body)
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
function seedSavedApplication() {
  window.sessionStorage.setItem(WORKFLOW_STORAGE_KEY, JSON.stringify({
    sessions: [{
      id: 'saved',
      lastPath: '/upload',
      workflow: {
        ...createInitialWorkflow(),
        upload: { fileName: 'first.xlsx', data: first, selectedCaseIds: ['cp-1'] },
        client: { fullName: 'First Client' },
        cases: [{ id: 'cp-1' }],
      },
    }],
    activeSessionId: 'saved',
  }))
}

describe('Draft applications', () => {
  it('replaces the data when a draft re-uploads, without asking', async () => {
    const fileInput = await startDraftWithUpload()
    await upload(fileInput, second, 'second.xlsx')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(storedSessions()).toHaveLength(1)
    expect(storedSessions()[0].workflow.upload.fileName).toBe('second.xlsx')
    expect(storedSessions()[0].workflow.draft).toBe(true)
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
      expect(storedSessions()).toHaveLength(0)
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
      seedSavedApplication()
      const fileInput = renderApp('/upload')
      await userEvent.upload(fileInput(), xlsxFile('second.xlsx'))

      expect(screen.getByRole('dialog', { name: 'Replace this spreadsheet?' })).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(storedSessions()).toHaveLength(1)
      expect(storedSessions()[0].workflow.upload.fileName).toBe('first.xlsx')
    })

    it('replaces the data in the same application on Replace', async () => {
      seedSavedApplication()
      const fileInput = renderApp('/upload')
      mockFetchJson(second)
      await userEvent.upload(fileInput(), xlsxFile('second.xlsx'))
      await userEvent.click(screen.getByRole('button', { name: 'Replace' }))
      await screen.findByText('second.xlsx uploaded')

      expect(storedSessions()).toHaveLength(1)
      expect(storedSessions()[0].id).toBe('saved')
      expect(storedSessions()[0].workflow.client.fullName).toBe('Second Client')
      expect(storedSessions()[0].workflow.cases).toEqual([])
    })

    it('keeps the saved application and opens a new draft on Start new application', async () => {
      seedSavedApplication()
      const fileInput = renderApp('/upload')
      mockFetchJson(second)
      await userEvent.upload(fileInput(), xlsxFile('second.xlsx'))
      await userEvent.click(screen.getByRole('button', { name: 'Start new application' }))
      await screen.findByText('second.xlsx uploaded')

      const [saved, draft] = storedSessions()
      expect(saved.workflow.upload.fileName).toBe('first.xlsx')
      expect(draft.workflow.upload.fileName).toBe('second.xlsx')
      expect(draft.workflow.draft).toBe(true)
    })
  })
})
