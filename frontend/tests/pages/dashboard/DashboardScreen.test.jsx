import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import DashboardScreen from '../../../src/pages/dashboard/DashboardScreen.jsx'
import ApplicationLayout from '../../../src/shared/ApplicationLayout.jsx'
import { WorkflowProvider, createInitialWorkflow, useWorkflow } from '../../../src/state/WorkflowContext.jsx'

function CurrentPath() {
  return <p data-testid="path">{useLocation().pathname}</p>
}

function renderDashboard(sessions = [], path = '/dashboard') {
  let manager
  function ObserveWorkflow() {
    manager = useWorkflow()
    return null
  }

  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <WorkflowProvider>
          <ObserveWorkflow />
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

  const ids = []
  act(() => {
    for (const session of sessions) {
      ids.push(manager.createSession({ ...createInitialWorkflow(), ...session.workflow }))
      manager.setSessionPath(session.lastPath || '/upload')
    }
  })
  if (ids.length) act(() => manager.switchSession(ids[0]))
  return () => manager.sessions
}

describe('DashboardScreen', () => {
  it('shows an empty state when there are no cases', () => {
    renderDashboard()
    expect(screen.getByRole('heading', { name: 'No applications yet' })).toBeInTheDocument()
    expect(screen.getByText(/refreshing or closing this tab/i)).toBeVisible()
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
    const getSessions = renderDashboard([
      { workflow: { client: { fullName: 'Saved Client' } } },
      { workflow: { client: { fullName: 'Draft Client' }, draft: true } },
    ])
    expect(screen.getByText('Saved Client')).toBeInTheDocument()
    expect(screen.queryByText('Draft Client')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'New application' }))
    const saved = getSessions()
    expect(saved.some((session) => session.workflow.client?.fullName === 'Draft Client')).toBe(false)
    expect(saved.filter((session) => session.workflow.draft)).toHaveLength(1)
  })

  it('lists cases by client name, or Untitled when blank', () => {
    renderDashboard([
      { workflow: { client: { fullName: 'Morgan Example' }, upload: { fileName: 'morgan.xlsx', data: null, selectedCaseIds: [] } } },
      { workflow: {} },
    ])
    const list = screen.getByRole('list', { name: 'Applications' })
    expect(within(list).getByText('Morgan Example')).toBeInTheDocument()
    expect(within(list).getByText('morgan.xlsx')).toBeInTheDocument()
    expect(within(list).getByText('Untitled')).toBeInTheDocument()
  })

  it('resumes a case on the page where it left off', async () => {
    renderDashboard([
      { workflow: { client: { fullName: 'First Client' } } },
      { lastPath: '/applications', workflow: { client: { fullName: 'Second Client' }, cases: [{ id: 'c1' }] } },
    ])
    await userEvent.click(screen.getByRole('button', { name: /^Second Client/ }))
    expect(screen.getByTestId('path')).toHaveTextContent('/applications')
  })

  it('shows each application\'s status, with Done only when signed off on Sign & Download', () => {
    renderDashboard([
      { lastPath: '/upload', workflow: { client: { fullName: 'Uploading Client' } } },
      { lastPath: '/applications', workflow: { client: { fullName: 'Reviewing Client' } } },
      { lastPath: '/download', workflow: { client: { fullName: 'Unsigned Client' } } },
      { lastPath: '/download', workflow: { client: { fullName: 'Signed Client' }, signature: { signedOff: true } } },
      { lastPath: '/client-info', workflow: { client: { fullName: 'Edited Client' }, signature: { signedOff: true } } },
    ])
    const statusOf = (name) => screen.getByText(name).closest('li').querySelector('.dashboard-status').textContent
    expect(statusOf('Uploading Client')).toBe('Uploading')
    expect(statusOf('Reviewing Client')).toBe('Review & Edit')
    expect(statusOf('Unsigned Client')).toBe('Ready to sign')
    expect(statusOf('Signed Client')).toBe('Done')
    expect(statusOf('Edited Client')).toBe('Client information')
  })

  it('removes a case from the list', async () => {
    renderDashboard([
      { workflow: { client: { fullName: 'First Client' } } },
      { workflow: { client: { fullName: 'Second Client' } } },
    ])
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
    renderDashboard([{ workflow: { client: { fullName: 'Morgan Example' } } }], '/upload')
    const sidebar = screen.getByRole('navigation', { name: 'Application' })
    expect(within(sidebar).getByText('Morgan Example')).toBeInTheDocument()
    expect(within(sidebar).getByText(/refreshing or closing this tab/i)).toBeVisible()

    await userEvent.click(within(sidebar).getByRole('link', { name: 'Dashboard' }))
    expect(screen.getByRole('heading', { name: 'Application Dashboard' })).toBeInTheDocument()
  })

  it('keeps the application when removal is cancelled', async () => {
    renderDashboard([{ workflow: { client: { fullName: 'First Client' } } }])
    await userEvent.click(screen.getByRole('button', { name: 'Remove First Client' }))
    expect(screen.getByRole('alert')).toHaveTextContent('This deletes everything entered for this application.')

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: /^First Client/ })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('disables the later steps until the active case has selected cases', () => {
    renderDashboard([{ workflow: {} }], '/upload')
    const sidebar = screen.getByRole('navigation', { name: 'Application' })
    expect(within(sidebar).getByRole('link', { name: 'Upload Spreadsheet' })).toBeInTheDocument()
    expect(within(sidebar).queryByRole('link', { name: 'Client Information' })).not.toBeInTheDocument()
    expect(within(sidebar).getByText('Client Information')).toHaveAttribute('aria-disabled', 'true')
    expect(within(sidebar).getByText('Client Information')).toHaveAccessibleDescription(
      'Upload a spreadsheet to continue.',
    )
  })

  it('asks to select cases once a spreadsheet is uploaded but Next not clicked', () => {
    renderDashboard([{ workflow: { upload: { fileName: 'a.xlsx', data: { cases: [] }, selectedCaseIds: [] } } }], '/upload')
    const sidebar = screen.getByRole('navigation', { name: 'Application' })
    expect(within(sidebar).getByText('Client Information')).toHaveAccessibleDescription(
      'Select the cases to file and click Next to continue.',
    )
  })
})
