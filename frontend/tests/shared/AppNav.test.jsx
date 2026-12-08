import { render, screen } from '@testing-library/react'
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
  it('orders the tabs with the Dashboard first', () => {
    // The order is the requirement, not an accident of markup, so it is
    // asserted as a sequence rather than by each link existing.
    renderNav()
    const labels = screen
      .getAllByRole('link')
      .map((link) => link.textContent.trim())
    expect(labels).toEqual([
      'Dashboard',
      'Case search',
      'Stored cases',
      'Law rules',
    ])
  })

  it('points Law rules at /laws', () => {
    renderNav('/processing')
    expect(screen.getByRole('link', { name: 'Law rules' })).toHaveAttribute(
      'href',
      '/laws',
    )
  })

  it('marks Law rules active on its own route', () => {
    renderNav('/laws')
    expect(screen.getByRole('link', { name: 'Law rules' })).toHaveClass(
      'is-active',
    )
    expect(screen.getByRole('link', { name: 'Stored cases' })).not.toHaveClass(
      'is-active',
    )
  })

  it.each(['/dashboard', '/upload', '/client-info', '/applications', '/download'])(
    'marks Dashboard active on %s',
    (pathname) => {
      renderNav(pathname)
      expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveClass('is-active')
      expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/dashboard')
    },
  )

  it('does not mark Dashboard active on processing screens', () => {
    renderNav('/processing')
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveClass('is-active')
  })
})
