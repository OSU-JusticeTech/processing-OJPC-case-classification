import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import LoginScreen, { AuthCallback, AccessRestricted } from '../../../src/pages/auth/LoginScreen.jsx'
import RequireAuth from '../../../src/pages/auth/RequireAuth.jsx'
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

  function renderProtected(fixture) {
    return render(<AuthProvider client={fixture.client}><MemoryRouter initialEntries={['/processing']}><Routes>
      <Route path="/login" element={<LoginScreen />} />
      <Route element={<RequireAuth service="processing" />}>
        <Route path="/processing" element={<p>Case Search page</p>} />
      </Route>
    </Routes></MemoryRouter></AuthProvider>)
  }

  it('keeps every page closed until the disclaimer is accepted, then remembers it across a refresh', async () => {
    const fixture = testAuth({ disclaimerAccepted: false })
    const page = renderProtected(fixture)
    expect(await screen.findByRole('dialog', { name: 'Disclaimer' })).toBeInTheDocument()
    expect(screen.queryByText('Case Search page')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByText('Case Search page')).toBeInTheDocument()

    page.unmount()
    renderProtected(testAuth({ browser: fixture.browser, disclaimerAccepted: false }))
    expect(await screen.findByText('Case Search page')).toBeInTheDocument()
  })

  it('asks for the disclaimer again after signing out', async () => {
    const fixture = testAuth()
    renderProtected(fixture)
    expect(await screen.findByText('Case Search page')).toBeInTheDocument()
    await act(() => fixture.client.logout())
    renderProtected(testAuth({ browser: fixture.browser, disclaimerAccepted: false }))
    expect(fixture.browser.sessionStorage.getItem('ojpc.auth.disclaimer')).toBeNull()
    expect(screen.queryByText('Case Search page')).not.toBeInTheDocument()
  })
})
