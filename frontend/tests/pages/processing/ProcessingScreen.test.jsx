import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import ProcessingScreen from '../../../src/pages/processing/ProcessingScreen.jsx'

/** Renders the screen with a stand-in for /stored so the handoff is observable. */
function renderScreen() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/processing']}>
        <Routes>
          <Route path="/processing" element={<ProcessingScreen />} />
          <Route path="/stored" element={<div>stored page</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  )
}

function mockSearch(data, { ok = true, status = 200 } = {}) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ({
    ok,
    status,
    json: async () => data,
  }))
}

const FOUND = {
  created_case: true,
  was_already_stored: false,
  search: { case_number: 'SYN-1', status: 'found', case_category: 'criminal' },
  stored_cases: [],
}

describe('ProcessingScreen', () => {
  it('shows only the case number field and a search button', () => {
    renderScreen()

    expect(screen.getByRole('heading', { name: /case search/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/case number/i)).toBeInTheDocument()

    const buttons = screen.getAllByRole('button')
    const labels = buttons.map((button) => button.textContent)
    // Sign out belongs to the nav; Search is the only page control.
    expect(labels).toContain('Search')
    expect(labels).not.toContain('View Stored')
    expect(labels).not.toContain('Search another case')
  })

  it('does not list stored cases on this page', () => {
    renderScreen()
    expect(screen.queryByText(/cases in database/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/sealing & expungement/i)).not.toBeInTheDocument()
  })

  it('requires a case number before searching', async () => {
    renderScreen()
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/enter a case number/i)
  })

  it('hands off to the stored page on a successful search', async () => {
    mockSearch(FOUND)
    renderScreen()

    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-1')
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() => {
      expect(screen.getByText('stored page')).toBeInTheDocument()
    })
  })

  it('stays put and reports a case the Clerk does not have', async () => {
    mockSearch({ search: { case_number: 'SYN-9', status: 'not_found' } })
    renderScreen()

    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-9')
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/no case found/i)
    })
    expect(screen.queryByText('stored page')).not.toBeInTheDocument()
  })

  it('surfaces a server error without navigating', async () => {
    mockSearch({ detail: 'Search or store failed: timeout' }, { ok: false, status: 502 })
    renderScreen()

    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-2')
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/timeout/i)
    })
    expect(screen.queryByText('stored page')).not.toBeInTheDocument()
  })

  it('trims surrounding whitespace before searching', async () => {
    const fetchSpy = mockSearch(FOUND)
    renderScreen()

    await userEvent.type(screen.getByLabelText(/case number/i), '  SYN-1  ')
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body)
    expect(body.case_number).toBe('SYN-1')
  })
})
