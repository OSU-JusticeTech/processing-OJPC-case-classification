import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../../src/pages/auth/AuthContext.jsx'
import AppNav from '../../src/shared/AppNav.jsx'

function renderNav(pathname = '/laws') {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[pathname]}>
        <AppNav />
      </MemoryRouter>
    </AuthProvider>,
  )
}

describe('AppNav', () => {
  it('lists Processing and Submission destinations in order', () => {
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
})
