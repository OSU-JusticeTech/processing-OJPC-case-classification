import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import DashboardScreen from '../../../src/pages/dashboard/DashboardScreen.jsx'
import ApplicationLayout from '../../../src/shared/ApplicationLayout.jsx'
import { WORKFLOW_STORAGE_KEY, WorkflowProvider, createInitialWorkflow } from '../../../src/state/WorkflowContext.jsx'

function CurrentPath() {
  return <p data-testid="path">{useLocation().pathname}</p>
}

function seedSessions(sessions, activeSessionId = sessions[0]?.id ?? null) {
  window.sessionStorage.setItem(WORKFLOW_STORAGE_KEY, JSON.stringify({
    sessions: sessions.map((session) => ({
      lastPath: '/upload',
      ...session,
      workflow: { ...createInitialWorkflow(), ...session.workflow },
    })),
    activeSessionId,
  }))
}

function renderDashboard(path = '/dashboard') {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <WorkflowProvider>
          <Routes>
            <Route path="/dashboard" element={<DashboardScreen />} />
            <Route element={<ApplicationLayout />}>
              <Route path="*" element={<CurrentPath />} />
            </Route>
          </Routes>
        </WorkflowProvider>
      </MemoryRouter>
    </AuthProvider>,
  )
}

describe('DashboardScreen', () => {
  it('shows an empty state when there are no cases', () => {
    renderDashboard()
    expect(screen.getByRole('heading', { name: 'No applications yet' })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Applications' })).not.toBeInTheDocument()
  })

  it('starts a new blank application on the upload step', async () => {
    renderDashboard()
    await userEvent.click(screen.getByRole('button', { name: 'New application' }))
    expect(screen.getByTestId('path')).toHaveTextContent('/upload')

    // Not saved until the user moves past Upload, so it stays off the Dashboard
    await userEvent.click(screen.getByRole('link', { name: 'Dashboard' }))
    expect(screen.getByRole('heading', { name: 'No applications yet' })).toBeInTheDocument()
  })

  it('hides drafts and keeps only one draft at a time', async () => {
    seedSessions([
      { id: 'saved', workflow: { client: { fullName: 'Saved Client' } } },
      { id: 'draft', workflow: { client: { fullName: 'Draft Client' }, draft: true } },
    ])
    renderDashboard()
    expect(screen.getByText('Saved Client')).toBeInTheDocument()
    expect(screen.queryByText('Draft Client')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'New application' }))
    const saved = JSON.parse(window.sessionStorage.getItem(WORKFLOW_STORAGE_KEY)).sessions
    expect(saved.map((session) => session.id)).not.toContain('draft')
    expect(saved.filter((session) => session.workflow.draft)).toHaveLength(1)
  })

  it('lists cases by client name, or Untitled when blank', () => {
    seedSessions([
      { id: 'a', workflow: { client: { fullName: 'Morgan Example' }, upload: { fileName: 'morgan.xlsx', data: null, selectedCaseIds: [] } } },
      { id: 'b', workflow: {} },
    ])
    renderDashboard()
    const list = screen.getByRole('list', { name: 'Applications' })
    expect(within(list).getByText('Morgan Example')).toBeInTheDocument()
    expect(within(list).getByText('morgan.xlsx')).toBeInTheDocument()
    expect(within(list).getByText('Untitled')).toBeInTheDocument()
  })

  it('resumes a case on the page where it left off', async () => {
    seedSessions([
      { id: 'a', workflow: { client: { fullName: 'First Client' } } },
      { id: 'b', lastPath: '/applications', workflow: { client: { fullName: 'Second Client' }, cases: [{ id: 'c1' }] } },
    ])
    renderDashboard()
    await userEvent.click(screen.getByRole('button', { name: /^Second Client/ }))
    expect(screen.getByTestId('path')).toHaveTextContent('/applications')
  })

  it('shows each application\'s status, with Done only when signed off on Sign & Download', () => {
    seedSessions([
      { id: 'a', lastPath: '/upload', workflow: { client: { fullName: 'Uploading Client' } } },
      { id: 'b', lastPath: '/applications', workflow: { client: { fullName: 'Reviewing Client' } } },
      { id: 'c', lastPath: '/download', workflow: { client: { fullName: 'Unsigned Client' } } },
      { id: 'd', lastPath: '/download', workflow: { client: { fullName: 'Signed Client' }, signature: { signedOff: true } } },
      { id: 'e', lastPath: '/client-info', workflow: { client: { fullName: 'Edited Client' }, signature: { signedOff: true } } },
    ])
    renderDashboard()
    const statusOf = (name) => screen.getByText(name).closest('li').querySelector('.dashboard-status').textContent
    expect(statusOf('Uploading Client')).toBe('Uploading')
    expect(statusOf('Reviewing Client')).toBe('Review & Edit')
    expect(statusOf('Unsigned Client')).toBe('Ready to sign')
    expect(statusOf('Signed Client')).toBe('Done')
    expect(statusOf('Edited Client')).toBe('Client information')
  })

  it('removes a case from the list', async () => {
    seedSessions([
      { id: 'a', workflow: { client: { fullName: 'First Client' } } },
      { id: 'b', workflow: { client: { fullName: 'Second Client' } } },
    ])
    renderDashboard()
    await userEvent.click(screen.getByRole('button', { name: 'Remove First Client' }))
    expect(screen.getByText('First Client')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Yes, remove' }))
    expect(screen.queryByText('First Client')).not.toBeInTheDocument()
    expect(screen.getByText('Second Client')).toBeInTheDocument()
  })

  it('has no step sidebar on the Dashboard itself', () => {
    renderDashboard()
    expect(screen.queryByRole('navigation', { name: 'Application' })).not.toBeInTheDocument()
  })

  it('shows the open application in the sidebar, with a link back to the Dashboard', async () => {
    seedSessions([{ id: 'a', workflow: { client: { fullName: 'Morgan Example' } } }])
    renderDashboard('/upload')
    const sidebar = screen.getByRole('navigation', { name: 'Application' })
    expect(within(sidebar).getByText('Morgan Example')).toBeInTheDocument()

    await userEvent.click(within(sidebar).getByRole('link', { name: 'Dashboard' }))
    expect(screen.getByRole('heading', { name: 'Application Dashboard' })).toBeInTheDocument()
  })

  it('keeps the application when removal is cancelled', async () => {
    seedSessions([{ id: 'a', workflow: { client: { fullName: 'First Client' } } }])
    renderDashboard()
    await userEvent.click(screen.getByRole('button', { name: 'Remove First Client' }))
    expect(screen.getByRole('alert')).toHaveTextContent('This deletes everything entered for this application.')

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: /^First Client/ })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('disables the later steps until the active case has selected cases', () => {
    seedSessions([{ id: 'a', workflow: {} }])
    renderDashboard('/upload')
    const sidebar = screen.getByRole('navigation', { name: 'Application' })
    expect(within(sidebar).getByRole('link', { name: 'Upload Spreadsheet' })).toBeInTheDocument()
    expect(within(sidebar).queryByRole('link', { name: 'Client Information' })).not.toBeInTheDocument()
    expect(within(sidebar).getByText('Client Information')).toHaveAttribute('aria-disabled', 'true')
    expect(within(sidebar).getByText('Client Information')).toHaveAccessibleDescription(
      'Upload a spreadsheet to continue.',
    )
  })

  it('asks to select cases once a spreadsheet is uploaded but Next not clicked', () => {
    seedSessions([{ id: 'a', workflow: { upload: { fileName: 'a.xlsx', data: { cases: [] }, selectedCaseIds: [] } } }])
    renderDashboard('/upload')
    const sidebar = screen.getByRole('navigation', { name: 'Application' })
    expect(within(sidebar).getByText('Client Information')).toHaveAccessibleDescription(
      'Select the cases to file and click Next to continue.',
    )
  })
})
