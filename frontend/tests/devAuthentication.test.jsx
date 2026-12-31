import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ApplicationRoutes } from '../src/App.jsx'
import { createAuthClient, LOGOUT_EVENT_KEY } from '../src/api/auth.js'
import { AuthProvider } from '../src/pages/auth/AuthContext.jsx'
import RequireAuth from '../src/pages/auth/RequireAuth.jsx'
import LoginScreen from '../src/pages/auth/LoginScreen.jsx'
import { createSessionObjectUrl, sessionVersion } from '../src/state/sessionData.js'
import { getCachedDocumentUrl, putCachedDocument } from '../src/pages/processing/documentCache.js'
import { authEnv } from './authFixtures.js'
import { devFixture, DEV_PROFILES, ROLE_PERMISSIONS, discovery, json } from './devAuthFixtures.js'

function deferred() { let resolve; const promise = new Promise((done) => { resolve = done }); return { promise, resolve } }
const fixtures = []
const fixture = (options) => { const result = devFixture(options); fixtures.push(result); return result }
afterEach(async () => { await Promise.all(fixtures.splice(0).map(({ client }) => client.logout())); vi.useRealTimers() })

function renderLogin(client, path = '/upload') {
  render(<AuthProvider client={client}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/login" element={<LoginScreen />} />
    <Route element={<RequireAuth service="submission" />}><Route path="/upload" element={<p>Synthetic Submission content</p>} /></Route>
    <Route element={<RequireAuth service="processing" />}><Route path="/processing" element={<p>Synthetic Processing content</p>} /></Route>
  </Routes></MemoryRouter></AuthProvider>)
}

async function acceptDisclaimer() {
  await userEvent.click(await screen.findByRole('checkbox', { name: /I understand this disclaimer/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
}

function expectNoDeveloperLogin() {
  expect(screen.queryByRole('button', { name: 'Continue in Developer Mode' })).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Role to test')).not.toBeInTheDocument()
  expect(screen.queryByText('Test profile', { selector: 'summary' })).not.toBeInTheDocument()
}

function expectProfileRequests(network, profile) {
  const requests = network.mock.calls.filter(([input]) => input.endsWith('/dev/login'))
  expect(requests.map(([input]) => input).sort()).toEqual(['/api/auth/dev/login', '/api/processing/auth/dev/login'])
  for (const [, options] of requests) {
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({ profile })
  }
}

describe('local developer discovery', () => {
  it('shows one developer button and the roles to test after both APIs agree', async () => {
    const { client, createMsal } = fixture()
    render(<AuthProvider client={client}><MemoryRouter initialEntries={['/upload']}><ApplicationRoutes /></MemoryRouter></AuthProvider>)
    expect(await screen.findByRole('heading', { name: 'Developer Login' })).toBeInTheDocument()
    expect(screen.getByText('Local development — synthetic data only')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue in Developer Mode' })).toBeEnabled()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    const roles = screen.getByRole('combobox', { name: 'Role to test' })
    expect(roles).toHaveDisplayValue('Admin')
    expect([...roles.options].map((option) => option.text)).toEqual(['Admin', 'Staff', 'Attorney', 'Rule editor'])
    expect(screen.queryByText(/Microsoft sign-in is not configured/)).not.toBeInTheDocument()
    expect(createMsal).not.toHaveBeenCalled()
  })

  it('does not show developer controls until both discovery responses finish', async () => {
    const hold = deferred()
    const { client, network } = fixture({ override: (input) => input === '/api/auth/dev' ? hold.promise : undefined })
    renderLogin(client, '/login')
    await waitFor(() => expect(network).toHaveBeenCalledTimes(2))
    expect(client.getSnapshot().status).toBe('initializing')
    expectNoDeveloperLogin()
    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled()
    await act(async () => hold.resolve(json(discovery)))
    expect(await screen.findByRole('button', { name: 'Continue in Developer Mode' })).toBeEnabled()
    expect(network.mock.calls.some(([input]) => input.endsWith('/dev/login'))).toBe(false)
  })

  it.each([
    { env: { DEV: false } }, { env: {} }, { env: { DEV: 'true' } },
    { origin: 'http://127.0.0.1:5173' }, { origin: 'http://localhost:5174' },
    { origin: 'https://localhost:5173' }, { origin: 'http://localhost.evil.example:5173' },
  ])('never discovers or uses developer auth outside the exact Vite localhost boundary: %j', async (options) => {
    const { client, network } = fixture(options)
    renderLogin(client, '/login')
    await screen.findByRole('alert')
    await client.loginDev('osu-developer')
    expect(network).not.toHaveBeenCalled()
    expect(client.getSnapshot()).toMatchObject({ mode: 'entra', status: 'configurationError', user: null })
    expectNoDeveloperLogin()
  })

  it('keeps the Microsoft flow when both APIs return 404', async () => {
    const { client, network, createMsal } = fixture({ env: { ...authEnv, DEV: true,
      VITE_AUTH_REDIRECT_URI: 'http://localhost:5173/auth/callback', VITE_AUTH_LOGOUT_URI: 'http://localhost:5173/login' },
    override: () => json({}, 404) })
    renderLogin(client, '/login')
    await waitFor(() => expect(client.getSnapshot().status).toBe('signedOut'))
    expect(network).toHaveBeenCalledTimes(2)
    expect(createMsal).toHaveBeenCalledOnce()
    expect(client.getSnapshot()).toMatchObject({ mode: 'entra', status: 'signedOut' })
    expectNoDeveloperLogin()
    expect(screen.getByRole('button', { name: 'Sign in with Microsoft' })).toBeEnabled()
  })

  it('leaves normal Vite Microsoft login independent of the other backend', async () => {
    const { client, network, createMsal } = fixture({ localDevelopment: false, env: { ...authEnv, DEV: true,
      VITE_AUTH_REDIRECT_URI: 'http://localhost:5173/auth/callback', VITE_AUTH_LOGOUT_URI: 'http://localhost:5173/login' } })
    renderLogin(client, '/login')
    await waitFor(() => expect(client.getSnapshot().status).toBe('signedOut'))
    expect(client.getSnapshot()).toMatchObject({ mode: 'entra', status: 'signedOut' })
    expect(createMsal).toHaveBeenCalledOnce()
    expect(network).not.toHaveBeenCalled()
    expectNoDeveloperLogin()
    expect(screen.getByRole('button', { name: 'Sign in with Microsoft' })).toBeEnabled()
  })

  it.each(['mixed', 'unavailable', 'invalid-profile', 'unknown-mode', 'network-error'])('fails closed on %s discovery without an Entra fallback', async (failure) => {
    const { client, createMsal } = fixture({ override: (input) => {
      if (!input.startsWith('/api/processing/')) return undefined
      if (failure === 'network-error') throw new Error('offline')
      if (failure === 'mixed') return json({}, 404)
      if (failure === 'unavailable') return json({}, 503)
      return json(failure === 'unknown-mode' ? { ...discovery, mode: 'entra' } : { mode: 'dev', profiles: [{ id: 'administrator', name: 'Admin' }] })
    } })
    renderLogin(client, '/login')
    expect(await screen.findByRole('alert')).toHaveTextContent('Local service configuration error')
    expect(client.getSnapshot()).toMatchObject({ status: 'configurationError', user: null })
    expect(client.getSnapshot().authError).toContain('Local service configuration error')
    expect(createMsal).not.toHaveBeenCalled()
    expectNoDeveloperLogin()
  })
})

describe('separate synthetic sessions', () => {
  it.each(DEV_PROFILES)('signs in $name to both APIs, uses their own tokens, and stores neither token nor identity in browser storage', async (profile) => {
    const { client, browser, network } = fixture()
    await client.loginDev(profile.id, '/upload')
    expect(client.getSnapshot()).toMatchObject({ mode: 'dev', status: 'signedIn', user: { tid: profile.tid, oid: profile.oid } })
    await client.authorize('processing')
    await client.authorize('submission')
    await client.request('processing', '/api/processing/cases')
    await client.request('submission', '/api/forms', { method: 'POST' })
    for (const [input, options] of network.mock.calls.filter(([input]) => input.endsWith('/cases') || input.endsWith('/forms'))) {
      const service = input.startsWith('/api/processing/') ? 'processing' : 'submission'
      expect(options.headers.get('Authorization')).toBe(`Bearer opaque-${service}-${profile.id}`)
      expect(options).toMatchObject({ credentials: 'omit', cache: 'no-store', redirect: 'error' })
    }
    const stored = JSON.stringify([...browser.localStorage.values, ...browser.sessionStorage.values])
    expect(stored).not.toContain('opaque-')
    expect(stored).not.toContain(profile.oid)
    expect(stored).not.toContain('@example.invalid')
    const reloaded = createAuthClient({ env: { DEV: true }, browser, fetcher: network, localDevelopment: true })
    await reloaded.initialize()
    expect(reloaded.getSnapshot().status).toBe('signedOut')
    await reloaded.logout()
  })

  it.each([
    { target: '/upload', service: 'submission', content: 'Synthetic Submission content' },
    { target: '/processing', service: 'processing', content: 'Synthetic Processing content' },
  ])('uses the developer identity only after Continue and returns to $target after API authorization', async ({ target, service, content }) => {
    const { client, network } = fixture()
    const login = vi.spyOn(client, 'loginDev')
    renderLogin(client, target)
    await screen.findByRole('heading', { name: 'Developer Login' })
    expect(login).not.toHaveBeenCalled()
    expect(network.mock.calls.every(([input]) => input.endsWith('/auth/dev'))).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Continue in Developer Mode' }))
    await acceptDisclaimer()
    expect(await screen.findByText(content)).toBeInTheDocument()
    expect(login).toHaveBeenCalledExactlyOnceWith('osu-developer', target)
    expectProfileRequests(network, 'osu-developer')
    expect(client.getSnapshot().user.permissions).toContain('rules:write')
    expect(client.getSnapshot().authorization[service]).toBe('approved')
    expect(network.mock.calls.filter(([input]) => input.endsWith('/auth/me')).length).toBeGreaterThanOrEqual(3)
  })

  it.each(DEV_PROFILES)('signs in as $role with only that role\'s permissions', async ({ id, role }) => {
    const { client, network } = fixture()
    renderLogin(client, '/processing')
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Role to test' }), id)
    await userEvent.click(screen.getByRole('button', { name: 'Continue in Developer Mode' }))
    await acceptDisclaimer()
    await screen.findByText('Synthetic Processing content')
    expectProfileRequests(network, id)
    expect(client.getSnapshot().user).toMatchObject({ roles: [role], permissions: ROLE_PERMISSIONS[role] })
  })

  it('disables the button during login and submits once despite repeated clicks', async () => {
    const hold = deferred()
    const { client, network } = fixture({ override: async (input) => {
      if (input.endsWith('/dev/login')) await hold.promise
    } })
    const login = vi.spyOn(client, 'loginDev')
    renderLogin(client)
    const button = await screen.findByRole('button', { name: 'Continue in Developer Mode' })
    await userEvent.dblClick(button)
    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    await userEvent.click(button)
    expect(login).toHaveBeenCalledExactlyOnceWith('osu-developer', '/upload')
    expectProfileRequests(network, 'osu-developer')
    expect(screen.queryByText('Synthetic Submission content')).not.toBeInTheDocument()
    await act(async () => hold.resolve())
    await acceptDisclaimer()
    expect(await screen.findByText('Synthetic Submission content')).toBeInTheDocument()
    expect(login).toHaveBeenCalledTimes(1)
    expectProfileRequests(network, 'osu-developer')
  })

  it('stays at login after an API fails and retries only when the user presses Continue again', async () => {
    let unavailable = true
    const { client, network, sessions } = fixture({ override: (input) =>
      unavailable && input === '/api/auth/dev/login' ? json({}, 503) : undefined })
    const login = vi.spyOn(client, 'loginDev')
    renderLogin(client)
    await userEvent.click(await screen.findByRole('button', { name: 'Continue in Developer Mode' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Developer login failed')
    expect(screen.queryByText('Synthetic Submission content')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue in Developer Mode' })).toBeEnabled()
    expect(login).toHaveBeenCalledExactlyOnceWith('osu-developer', '/upload')
    expectProfileRequests(network, 'osu-developer')
    expect(sessions.size).toBe(0)
    unavailable = false
    await userEvent.click(screen.getByRole('button', { name: 'Continue in Developer Mode' }))
    await acceptDisclaimer()
    expect(await screen.findByText('Synthetic Submission content')).toBeInTheDocument()
    expect(login).toHaveBeenCalledTimes(2)
    expect(login).toHaveBeenLastCalledWith('osu-developer', '/upload')
    expect(network.mock.calls.filter(([input]) => input.endsWith('/dev/login'))).toHaveLength(4)
  })

  it('rolls back a successful API login when the other API fails', async () => {
    const { client, network, sessions } = fixture({ override: (input) => input === '/api/auth/dev/login' ? json({}, 503) : undefined })
    await client.loginDev('osu-developer')
    expect(client.getSnapshot()).toMatchObject({ status: 'signedOut', user: null, isAuthenticating: false })
    expect(client.getSnapshot().authError).toContain('Developer login failed')
    expect(sessions.size).toBe(0)
    expect(network.mock.calls.some(([input]) => input === '/api/processing/auth/dev/logout')).toBe(true)
    expect(network.mock.calls.some(([input]) => input.endsWith('/auth/me'))).toBe(false)
  })

  it.each(['wrong-identity', 'expired', 'wrong-me'])('rolls back both local sessions after %s', async (failure) => {
    const { client, network, sessions } = fixture({ override: (input) => {
      if (failure === 'wrong-me') return input === '/api/auth/me' ? json({ tid: 'untrusted', oid: 'untrusted' }) : undefined
      if (input !== '/api/auth/dev/login') return undefined
      const profile = DEV_PROFILES[0]
      return json({ access_token: 'opaque-invalid-submission', expires_at: Math.floor(Date.now() / 1000) + (failure === 'expired' ? -1 : 900),
        user: { ...profile, oid: failure === 'wrong-identity' ? DEV_PROFILES[1].oid : profile.oid, email: 'osu-developer@example.invalid', roles: [profile.role], permissions: [] } })
    } })
    await client.loginDev('osu-developer')
    expect(client.getSnapshot().status).toBe('signedOut')
    expect(sessions.size).toBe(0)
    expect(network.mock.calls.filter(([input]) => input.endsWith('/dev/logout'))).toHaveLength(2)
  })

  it('rejects unknown profiles and sends no login request', async () => {
    const { client, network } = fixture()
    await client.loginDev('admin')
    expect(client.getSnapshot().authError).toBe('Unknown local development profile.')
    expect(network.mock.calls.some(([input]) => input.endsWith('/dev/login'))).toBe(false)
  })

  it.each(['https://attacker.example/api/forms', '/api/processing/cases'])('does not leak a Submission developer token to %s', async (target) => {
    const { client, network } = fixture()
    await client.loginDev('osu-developer')
    const calls = network.mock.calls.length
    await expect(client.request('submission', target)).rejects.toThrow('unrelated endpoint')
    expect(network).toHaveBeenCalledTimes(calls)
  })
})

describe('local developer logout and expiry', () => {
  beforeEach(() => { URL.createObjectURL = vi.fn(() => 'blob:synthetic-dev'); URL.revokeObjectURL = vi.fn() })

  it('expires after 15 minutes, clears document data, revokes both sessions, and blocks further API calls', async () => {
    vi.useFakeTimers()
    const { client, sessions } = fixture()
    await client.loginDev('osu-developer')
    putCachedDocument('synthetic-doc', new Blob(['synthetic']))
    const version = sessionVersion()
    await vi.advanceTimersByTimeAsync(900000)
    expect(client.getSnapshot()).toMatchObject({ status: 'signedOut', user: null })
    expect(client.getSnapshot().authError).toBe('Your local developer session has expired. Continue in Developer Mode to sign in again.')
    expect(sessions.size).toBe(0)
    expect(getCachedDocumentUrl('synthetic-doc')).toBeNull()
    expect(() => createSessionObjectUrl(new Blob(), version)).toThrow('session has ended')
    await expect(client.request('submission', '/api/forms')).rejects.toThrow('Continue in Developer Mode to sign in.')
  })

  it('clears local state immediately even when a logout endpoint is unavailable', async () => {
    const hold = deferred()
    const { client, browser } = fixture({ override: (input) => input.endsWith('/dev/logout') ? hold.promise : undefined })
    await client.loginDev('ojpc-staff')
    const version = sessionVersion()
    const signingOut = client.logout()
    expect(client.getSnapshot().user).toBeNull()
    expect(browser.localStorage.getItem(LOGOUT_EVENT_KEY)).toBeTruthy()
    expect(() => createSessionObjectUrl(new Blob(), version)).toThrow('session has ended')
    hold.resolve(json({}, 503))
    await signingOut
    expect(client.getSnapshot().status).toBe('signedOut')
  })

  it('coordinates logout across tabs and revokes this tab’s API sessions', async () => {
    const { client, browser, sessions } = fixture()
    await client.loginDev('osu-developer')
    const unlisten = client.listen()
    browser.dispatchEvent(new StorageEvent('storage', { key: LOGOUT_EVENT_KEY, newValue: 'logout' }))
    expect(client.getSnapshot().user).toBeNull()
    await waitFor(() => expect(sessions.size).toBe(0))
    unlisten()
  })

  it('revokes late login responses instead of restoring a session after another tab logs out', async () => {
    const hold = deferred()
    const { client, browser, network, sessions } = fixture({ override: async (input) => {
      if (input.endsWith('/dev/login')) await hold.promise
    } })
    await client.initialize()
    const unlisten = client.listen()
    const signingIn = client.loginDev('osu-developer')
    await waitFor(() => expect(network.mock.calls.filter(([input]) => input.endsWith('/dev/login'))).toHaveLength(2))
    browser.dispatchEvent(new StorageEvent('storage', { key: LOGOUT_EVENT_KEY, newValue: 'logout' }))
    hold.resolve()
    await signingIn
    expect(client.getSnapshot()).toMatchObject({ status: 'signedOut', user: null })
    expect(sessions.size).toBe(0)
    expect(network.mock.calls.some(([input]) => input.endsWith('/auth/me'))).toBe(false)
    unlisten()
  })

  it('rejects a response body that finishes after local logout', async () => {
    const body = deferred()
    const { client } = fixture({ override: (input) => input.endsWith('/cases') ? { status: 200, json: () => body.promise } : undefined })
    await client.loginDev('osu-developer')
    const response = await client.request('processing', '/api/processing/cases')
    const reading = response.json()
    const assertion = expect(reading).rejects.toThrow('session has ended')
    await client.logout()
    body.resolve({ synthetic: true })
    await assertion
  })

  // A wrong spreadsheet used to answer 403, which ended the session, cleared
  // every draft and closed all pages.
  it('stays signed in when an API refuses a file or case as non-synthetic', async () => {
    const { client } = fixture({ override: (input) => input === '/api/upload' ? json({ detail: 'Synthetic files only.' }, 422) : undefined })
    await client.loginDev('osu-developer')
    const response = await client.request('submission', '/api/upload', { method: 'POST' })
    expect(response.status).toBe(422)
    expect(client.getSnapshot()).toMatchObject({ status: 'signedIn', authError: null })
  })

  it.each([401, 403])('clears both local sessions on API status %s', async (status) => {
    const { client, sessions } = fixture({ override: (input) => input.endsWith('/cases') ? json({}, status) : undefined })
    await client.loginDev('osu-developer')
    await expect(client.request('processing', '/api/processing/cases')).rejects.toThrow(status === 401 ? 'local developer session has expired' : 'synthetic profile does not have permission')
    expect(client.getSnapshot().user).toBeNull()
    await waitFor(() => expect(sessions.size).toBe(0))
  })

  it('keeps the session when one action needs another role', async () => {
    const refusal = { ...json({ detail: 'Only an attorney or an admin can override a result.' }, 403), headers: new Headers({ 'X-OJPC-Denied': 'permission' }) }
    const { client } = fixture({ override: (input) => input.endsWith('/overrides') ? refusal : undefined })
    await client.loginDev('ojpc-staff')
    const response = await client.request('processing', '/api/processing/eligibility/overrides', { method: 'POST' })
    expect(response.status).toBe(403)
    expect((await response.json()).detail).toContain('Only an attorney')
    expect(client.getSnapshot()).toMatchObject({ status: 'signedIn', authError: null })
  })

  it('keeps the synthetic banner after signing out of a workflow', async () => {
    const { client } = fixture()
    render(<AuthProvider client={client}><MemoryRouter initialEntries={['/upload']}><ApplicationRoutes /></MemoryRouter></AuthProvider>)
    await userEvent.click(await screen.findByRole('button', { name: 'Continue in Developer Mode' }))
    await acceptDisclaimer()
    await screen.findByRole('heading', { name: 'New application' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('heading', { name: 'Developer Login' })
    expect(screen.getByText('Local development — synthetic data only')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue in Developer Mode' })).toBeEnabled()
    expect(client.getSnapshot().status).toBe('signedOut')
  })

  it('labels Processing search as synthetic and gives a working case-number example', async () => {
    const { client } = fixture()
    render(<AuthProvider client={client}><MemoryRouter initialEntries={['/processing']}><ApplicationRoutes /></MemoryRouter></AuthProvider>)
    await userEvent.click(await screen.findByRole('button', { name: 'Continue in Developer Mode' }))
    await acceptDisclaimer()
    expect(await screen.findByPlaceholderText('e.g. SYN-1001')).toBeInTheDocument()
    expect(screen.getByText(/These records are fictional/)).toBeInTheDocument()
    expect(screen.queryByText(/otherwise it will be retrieved from the Clerk/)).not.toBeInTheDocument()
  })
})
