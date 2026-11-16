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
  it('orders the tabs with the application screens grouped under Application', () => {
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
      'Application',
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

  it.each(['/dashboard', '/upload', '/client-info', '/applications', '/download'])(
    'marks Application active on %s',
    (pathname) => {
      renderNav(pathname)
      expect(screen.getByRole('link', { name: 'Application' })).toHaveClass('is-active')
      expect(screen.getByRole('link', { name: 'Application' })).toHaveAttribute('href', '/dashboard')
    },
  )

  it('does not mark Application active on processing screens', () => {
    renderNav('/processing')
    expect(screen.getByRole('link', { name: 'Application' })).not.toHaveClass('is-active')
  })
})
