import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../../src/pages/auth/AuthContext.jsx'
import AppNav from '../../src/shared/AppNav.jsx'
import { WorkflowProvider } from '../../src/state/WorkflowContext.jsx'

function renderNav(pathname = '/laws') {
  return render(
    <AuthProvider>
      <WorkflowProvider>
        <MemoryRouter initialEntries={[pathname]}>
          <AppNav />
        </MemoryRouter>
      </WorkflowProvider>
    </AuthProvider>,
  )
}

describe('AppNav', () => {
  it('orders the tabs with Law Rules between Stored and Upload Spreadsheet', () => {
    // The order is the requirement, not an accident of markup, so it is
    // asserted as a sequence rather than by each link existing.
    renderNav()
    const labels = screen
      .getAllByRole('link')
      .map((link) => link.textContent.trim())
    expect(labels).toEqual([
      'Case Search',
      'Stored',
      'Law Rules',
      'Upload Spreadsheet',
      'Client Info',
      'Applications',
      'Download',
    ])
  })

  it('points Law Rules at /laws', () => {
    renderNav('/processing')
    expect(screen.getByRole('link', { name: 'Law Rules' })).toHaveAttribute(
      'href',
      '/laws',
    )
  })

  it('marks Law Rules active on its own route', () => {
    renderNav('/laws')
    expect(screen.getByRole('link', { name: 'Law Rules' })).toHaveClass(
      'is-active',
    )
    expect(screen.getByRole('link', { name: 'Stored' })).not.toHaveClass(
      'is-active',
    )
  })

  it('creates, switches, and removes client sessions', async () => {
    renderNav('/upload')

    await userEvent.click(screen.getByLabelText('Client cases, 0 open'))
    await userEvent.click(screen.getByRole('button', { name: 'Start a new client case' }))
    await userEvent.click(screen.getByRole('button', { name: 'Start a new client case' }))

    expect(screen.getByLabelText('Client cases, 2 open')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'New client case' }))
    expect(screen.getByRole('button', { name: 'New client case' })).toHaveAttribute('aria-current', 'page')

    await userEvent.click(screen.getByRole('button', { name: 'Remove New client case (2)' }))
    expect(screen.getByLabelText('Client cases, 1 open')).toBeInTheDocument()
  })
})
