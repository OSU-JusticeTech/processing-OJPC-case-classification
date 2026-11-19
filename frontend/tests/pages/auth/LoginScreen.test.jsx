import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import LoginScreen from '../../../src/pages/auth/LoginScreen.jsx'

function renderLogin() {
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginScreen />} />
          <Route path="/processing" element={<p>Case Search page</p>} />
          <Route path="/upload" element={<p>Upload page</p>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  )
}

describe('LoginScreen', () => {
  it('renders the email and password fields', () => {
    renderLogin()

    expect(screen.getByLabelText('OJPC Email')).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign In' })).toBeEnabled()
  })

  it('keeps what the user types', async () => {
    renderLogin()

    await userEvent.type(screen.getByLabelText('OJPC Email'), 'staff@example.org')
    await userEvent.type(screen.getByLabelText('Password'), 'secret')

    expect(screen.getByLabelText('OJPC Email')).toHaveValue('staff@example.org')
    expect(screen.getByLabelText('Password')).toHaveValue('secret')
  })

  // Login is bypassed for the MVP (see TODO(auth) in LoginScreen.jsx).
  // Update this test when the real credential check is restored.
  it('shows the disclaimer on sign in and enters Case Search after agreement', async () => {
    renderLogin()

    await userEvent.click(screen.getByRole('button', { name: 'Sign In' }))

    expect(screen.getByRole('dialog', { name: 'Disclaimer' })).toBeInTheDocument()
    expect(screen.queryByText('Case Search page')).not.toBeInTheDocument()

    const continueButton = screen.getByRole('button', { name: 'Continue' })
    expect(continueButton).toBeDisabled()

    await userEvent.click(
      screen.getByRole('checkbox', {
        name: 'I understand this disclaimer and agree to the Terms of Use.',
      }),
    )
    await userEvent.click(continueButton)

    expect(screen.getByText('Case Search page')).toBeInTheDocument()
  })
})
