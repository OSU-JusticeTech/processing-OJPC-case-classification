import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import LoginScreen, { AuthCallback, AccessRestricted } from '../../../src/pages/auth/LoginScreen.jsx'
import { testAuth } from '../../authFixtures.js'

function renderLogin(fixture = testAuth({ account: null }), path = '/login') {
  render(<AuthProvider client={fixture.client}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/login" element={<LoginScreen />} />
    <Route path="/auth/callback" element={<AuthCallback />} />
    <Route path="/access-restricted" element={<AccessRestricted />} />
    <Route path="/processing" element={<p>Case Search page</p>} />
  </Routes></MemoryRouter></AuthProvider>)
  return fixture
}

describe('Microsoft login', () => {
  it('replaces password collection with one Microsoft button', async () => {
    const { msal } = renderLogin()
    const button = await screen.findByRole('button', { name: 'Sign in with Microsoft' })
    expect(screen.getByText('Sign in with a personal, work, or school Microsoft account.')).toBeInTheDocument()
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument()
    expect(document.querySelector('input')).toBeNull()
    await userEvent.click(button)
    expect(msal.loginRedirect).toHaveBeenCalledWith({ scopes: ['openid', 'profile'], prompt: 'select_account' })
    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled()
  })

  it.each(['user_cancelled', 'access_denied'])('allows retry when Microsoft returns %s', async (errorCode) => {
    renderLogin(testAuth({ account: null, msalOptions: { loginRedirect: vi.fn().mockRejectedValue({ errorCode }) } }))
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in with Microsoft' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(errorCode === 'user_cancelled' ? 'cancelled' : 'denied')
    expect(screen.getByRole('button', { name: 'Sign in with Microsoft' })).toBeEnabled()
  })

  it('does not automatically retry an authentication callback failure', async () => {
    const { msal } = renderLogin(testAuth({ account: null, msalOptions: { handleRedirectPromise: vi.fn().mockRejectedValue(new Error('provider error')) } }), '/auth/callback')
    expect(await screen.findByRole('alert')).toHaveTextContent('Microsoft sign-in failed')
    expect(msal.loginRedirect).not.toHaveBeenCalled()
  })

  it('fails closed with missing frontend configuration', async () => {
    const { createMsal } = renderLogin(testAuth({ env: {} }))
    expect(await screen.findByRole('alert')).toHaveTextContent('not configured')
    expect(screen.getByRole('button', { name: 'Sign in with Microsoft' })).toBeDisabled()
    expect(createMsal).not.toHaveBeenCalled()
  })
})
