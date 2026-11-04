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
          <Route path="/processing" element={<p>Processing page</p>} />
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
  it('goes to Case Search on sign in', async () => {
  // After sign-in, land on Processing/Classification; Upload stays in the nav.
  it('goes to the processing page on sign in', async () => {
    renderLogin()

    await userEvent.click(screen.getByRole('button', { name: 'Sign In' }))

    expect(screen.getByText('Case Search page')).toBeInTheDocument()
    expect(screen.getByText('Processing page')).toBeInTheDocument()
  })
})
