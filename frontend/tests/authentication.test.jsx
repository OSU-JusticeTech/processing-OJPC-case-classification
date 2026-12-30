import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ApplicationRoutes } from '../src/App.jsx'
import { AuthProvider, useAuth } from '../src/pages/auth/AuthContext.jsx'
import RequireAuth from '../src/pages/auth/RequireAuth.jsx'
import LoginScreen, { AccessRestricted } from '../src/pages/auth/LoginScreen.jsx'
import { readAuthConfig, LOGOUT_EVENT_KEY, safeReturnTo } from '../src/api/auth.js'
import { WorkflowProvider, useWorkflow } from '../src/state/WorkflowContext.jsx'
import { sessionVersion, createSessionObjectUrl } from '../src/state/sessionData.js'
import { getCachedDocumentUrl, putCachedDocument } from '../src/pages/processing/documentCache.js'
import { testAuth, authEnv, OJPC_TENANT, OSU_TENANT, USER_ID, syntheticAccount } from './authFixtures.js'
import * as uploadApi from '../src/api/upload.js'
import { fullClient, uiCase, xlsxFile } from './fixtures.js'

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function guard(fixture, service = 'submission') {
  render(<AuthProvider client={fixture.client}><MemoryRouter initialEntries={['/protected']}><Routes>
    <Route path="/login" element={<LoginScreen />} />
    <Route path="/access-restricted" element={<AccessRestricted />} />
    <Route element={<RequireAuth service={service} />}>
      <Route path="/protected" element={<p>Protected client functionality</p>} />
    </Route>
  </Routes></MemoryRouter></AuthProvider>)
}

describe('route authentication and server authorization', () => {
  it.each(['/processing', '/stored', '/laws', '/dashboard', '/upload', '/client-info', '/applications', '/download'])(
    'signed-out direct navigation to %s leads to login without a client-data request', async (path) => {
      const fixture = testAuth({ account: null })
      render(<AuthProvider client={fixture.client}><MemoryRouter initialEntries={[path]}><ApplicationRoutes /></MemoryRouter></AuthProvider>)
      expect(await screen.findByRole('button', { name: 'Sign in with Microsoft' })).toBeEnabled()
      expect(fixture.network).not.toHaveBeenCalled()
      expect(fixture.msal.loginRedirect).not.toHaveBeenCalled()
    },
  )

  async function openDashboardWithDraft(client) {
    const app = (client) => <AuthProvider client={client}><MemoryRouter initialEntries={['/dashboard']}>
      <ApplicationRoutes />
    </MemoryRouter></AuthProvider>
    const { container, rerender } = render(app(client))
    await userEvent.click(await screen.findByRole('button', { name: 'New application' }))
    vi.spyOn(uploadApi, 'uploadSpreadsheet').mockResolvedValue({
      client: fullClient({ fullName: 'Synthetic Client A' }), cases: [uiCase()], warnings: [],
    })
    await userEvent.upload(container.querySelector('input[type=file]'), xlsxFile('synthetic-a.xlsx'))
    await screen.findByText('synthetic-a.xlsx uploaded')
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'Dashboard' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save', exact: true }))
    expect(await screen.findByRole('button', { name: /^Synthetic Client A/ })).toBeInTheDocument()
    return (nextClient) => rerender(app(nextClient))
  }

  it('clears an open dashboard when the signed-in identity changes', async () => {
    const first = testAuth()
    const switchAccount = await openDashboardWithDraft(first.client)
    const second = testAuth({ account: syntheticAccount(OSU_TENANT, USER_ID) })
    await second.client.initialize()
    await second.client.authorize('submission')
    // Same oid and auth epoch, different tenant. Neither account can inherit the other's applications.
    expect(first.client.getSnapshot().epoch).toBe(second.client.getSnapshot().epoch)
    switchAccount(second.client)
    expect(await screen.findByRole('heading', { name: 'No applications yet' })).toBeInTheDocument()
    expect(screen.queryByText('Synthetic Client A')).not.toBeInTheDocument()
  })

  it('returns to an empty dashboard if Submission access is denied and then restored', async () => {
    const fixture = testAuth()
    await openDashboardWithDraft(fixture.client)
    fixture.network.mockResolvedValueOnce({ status: 403 })
    await act(async () => {
      await expect(fixture.client.authorize('submission', true)).rejects.toThrow('Access restricted')
    })
    await screen.findByRole('heading', { name: 'Access restricted' })
    await userEvent.click(screen.getByRole('button', { name: 'Check application access again' }))
    expect(await screen.findByRole('heading', { name: 'No applications yet' })).toBeInTheDocument()
    expect(screen.queryByText('Synthetic Client A')).not.toBeInTheDocument()
  })

  it.each([OJPC_TENANT, OSU_TENANT].flatMap((tenant) =>
    [USER_ID, '88888888-8888-4888-8888-888888888888'].map((oid) => [tenant, oid]),
  ))('opens protected content for tenant %s user %s after the API confirms access', async (tenant, oid) => {
    const fixture = testAuth({ account: syntheticAccount(tenant, oid) })
    guard(fixture)
    expect(screen.queryByText('Protected client functionality')).not.toBeInTheDocument()
    expect(await screen.findByText('Protected client functionality')).toBeInTheDocument()
    expect(fixture.network).toHaveBeenCalledWith('/api/auth/me', expect.any(Object))
    expect(fixture.client.getSnapshot().authorization.submission).toBe('approved')
  })

  it('checks the Processing API independently of Submission availability', async () => {
    const fixture = testAuth()
    guard(fixture, 'processing')
    await screen.findByText('Protected client functionality')
    expect(fixture.network).toHaveBeenCalledTimes(1)
    expect(fixture.network.mock.calls[0][0]).toBe('/api/processing/auth/me')
  })

  it('restricts an organizational account when the API denies its required permission', async () => {
    const fixture = testAuth({ fetcher: vi.fn(async () => ({ status: 403 })) })
    guard(fixture)
    expect(await screen.findByRole('heading', { name: 'Access restricted' })).toBeInTheDocument()
    expect(screen.getByText(/check this API's Microsoft permission/)).toBeInTheDocument()
    expect(screen.queryByText('Protected client functionality')).not.toBeInTheDocument()
    expect(fixture.client.getSnapshot().user).toMatchObject({ tid: OJPC_TENANT, oid: USER_ID })
    expect(fixture.msal.loginRedirect).not.toHaveBeenCalled()
  })

  it('lets the receiving API deny another tenant despite a username claiming an OJPC domain', async () => {
    const account = { ...syntheticAccount('77777777-7777-4777-8777-777777777777'), username: 'spoof@ohiojpc.org' }
    const fixture = testAuth({ account, fetcher: vi.fn(async () => ({ status: 403 })) })
    guard(fixture)
    await screen.findByRole('heading', { name: 'Access restricted' })
    expect(fixture.network).toHaveBeenCalledOnce()
    expect(fixture.client.getSnapshot().user.tid).toBe(account.tenantId)
  })

  it('rejects a mismatched stable identity returned by the API', async () => {
    const fixture = testAuth({ fetcher: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ tid: OSU_TENANT, oid: USER_ID }) })) })
    guard(fixture)
    await screen.findByRole('heading', { name: 'Access restricted' })
  })

  it('offers an explicit retry for unavailable APIs without signing in repeatedly', async () => {
    const fixture = testAuth({ fetcher: vi.fn().mockRejectedValue(new Error('network down')) })
    guard(fixture)
    expect(await screen.findByRole('button', { name: 'Retry access check' })).toBeEnabled()
    expect(fixture.msal.loginRedirect).not.toHaveBeenCalled()
  })
})

describe('resource-specific bearer transport', () => {
  it('acquires separate API tokens, never sends an ID token, and omits cookies', async () => {
    const { client, msal, network } = testAuth()
    await client.initialize()
    await client.request('processing', '/api/processing/cases')
    await client.request('submission', '/api/forms', { method: 'POST', headers: { 'Content-Type': 'application/json' } })
    expect(msal.acquireTokenSilent.mock.calls.map(([request]) => request.scopes)).toEqual([
      [authEnv.VITE_PROCESSING_API_SCOPE], [authEnv.VITE_SUBMISSION_API_SCOPE],
    ])
    msal.acquireTokenSilent.mock.calls.forEach(([request]) => {
      expect(request.authority).toBe(`https://login.microsoftonline.com/${OJPC_TENANT}`)
      expect(request.account).toEqual(syntheticAccount())
    })
    network.mock.calls.forEach(([, options], i) => {
      const scope = i ? authEnv.VITE_SUBMISSION_API_SCOPE : authEnv.VITE_PROCESSING_API_SCOPE
      expect(options.headers.get('Authorization')).toBe(`Bearer access:${scope}`)
      expect(options.credentials).toBe('omit')
      expect(options.cache).toBe('no-store')
      expect(options.redirect).toBe('error')
    })
  })

  it.each(['/api/upload', '/api/forms', '/api/cases/preview'])('does not send %s without a session', async (path) => {
    const { client, network } = testAuth({ account: null })
    await expect(client.request('submission', path)).rejects.toThrow('Sign in with Microsoft')
    expect(network).not.toHaveBeenCalled()
  })

  it.each(['https://attacker.example/api/upload', '/api/processing/cases', '//attacker.example/api/forms'])(
    'refuses to attach Submission tokens to %s', async (target) => {
      const { client, network, msal } = testAuth()
      await expect(client.request('submission', target)).rejects.toThrow('unrelated endpoint')
      expect(network).not.toHaveBeenCalled()
      expect(msal.acquireTokenSilent).not.toHaveBeenCalled()
    },
  )

  it('requires an actual API access token rather than falling back to an ID token', async () => {
    const fixture = testAuth({ msalOptions: { acquireTokenSilent: vi.fn(async () => ({ account: syntheticAccount(), idToken: 'id-token-only' })) } })
    await expect(fixture.client.request('submission', '/api/forms')).rejects.toThrow('Sign in again')
    expect(fixture.network).not.toHaveBeenCalled()
  })

  it.each([401, 403])('clears the session after API status %s without an automatic redirect', async (status) => {
    const { client, msal } = testAuth({ fetcher: vi.fn(async () => ({ status })) })
    await expect(client.request('processing', '/api/processing/cases')).rejects.toThrow(status === 401 ? 'Sign in again' : 'Access restricted')
    if (status === 401) expect(client.getSnapshot().user).toBeNull()
    else expect(client.getSnapshot().user).toMatchObject({ tid: OJPC_TENANT, oid: USER_ID })
    expect(client.getSnapshot().status).toBe(status === 401 ? 'signedOut' : 'restricted')
    expect(msal.loginRedirect).not.toHaveBeenCalled()
  })

  it('asks for explicit sign-in when MSAL needs interaction or cannot renew', async () => {
    const { client, msal, network } = testAuth({ msalOptions: { acquireTokenSilent: vi.fn().mockRejectedValue({ errorCode: 'interaction_required' }) } })
    await expect(client.request('submission', '/api/forms')).rejects.toThrow(/sign-in step.*Submission API/)
    expect(network).not.toHaveBeenCalled()
    expect(msal.loginRedirect).not.toHaveBeenCalled()
  })

  it('does not hide or unmount an approved screen during successful background reauthorization', async () => {
    const fixture = testAuth()
    await fixture.client.initialize()
    await fixture.client.authorize('submission')
    const hold = deferred()
    fixture.network.mockImplementationOnce(() => hold.promise)
    const refresh = fixture.client.authorize('submission', true)
    expect(fixture.client.getSnapshot().authorization.submission).toBe('approved')
    hold.resolve({ ok: true, status: 200, json: async () => ({ tid: OJPC_TENANT, oid: USER_ID }) })
    await refresh
    expect(fixture.msal.acquireTokenSilent.mock.lastCall[0].forceRefresh).toBe(true)
  })
})

describe('complete local logout', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:synthetic')
    URL.revokeObjectURL = vi.fn()
  })

  it('clears cached documents, drafts and tracked URLs before awaiting Microsoft', async () => {
    const fixture = testAuth()
    const microsoft = deferred()
    fixture.msal.logoutRedirect.mockImplementation(() => microsoft.promise)
    function ProtectedDraft() {
      const { workflow, setWorkflow } = useWorkflow()
      const { logout } = useAuth()
      return <><p>{workflow.client?.fullName || 'No draft'}</p>
        <button onClick={() => setWorkflow((state) => ({ ...state, client: { fullName: 'Synthetic private draft' }, upload: { fileName: 'private.xlsx', selectedCaseIds: ['case'], data: { secret: true } }, forms: { draft: true } }))}>Create draft</button>
        <button onClick={() => logout()}>Logout</button></>
    }
    function SessionRoutes() {
      const { epoch } = useAuth()
      return <WorkflowProvider key={epoch}><Routes>
        <Route path="/login" element={<LoginScreen />} />
        <Route element={<RequireAuth service="submission" />}><Route path="/protected" element={<ProtectedDraft />} /></Route>
      </Routes></WorkflowProvider>
    }
    render(<AuthProvider client={fixture.client}><MemoryRouter initialEntries={['/protected']}><SessionRoutes /></MemoryRouter></AuthProvider>)
    await userEvent.click(await screen.findByRole('button', { name: 'Create draft' }))
    expect(screen.getByText('Synthetic private draft')).toBeInTheDocument()
    putCachedDocument('doc', new Blob(['synthetic']))
    const version = sessionVersion()
    fixture.browser.sessionStorage.setItem('unrelated-app', 'preserve')
    await userEvent.click(screen.getByRole('button', { name: 'Logout' }))
    await screen.findByRole('button', { name: 'Sign in with Microsoft' })
    expect(screen.queryByText('Synthetic private draft')).not.toBeInTheDocument()
    expect(getCachedDocumentUrl('doc')).toBeNull()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic')
    expect(() => createSessionObjectUrl(new Blob(), version)).toThrow('session has ended')
    expect(fixture.browser.sessionStorage.getItem('unrelated-app')).toBe('preserve')
    expect(fixture.msal.clearCache).toHaveBeenCalledOnce()
    expect(fixture.browser.localStorage.getItem(LOGOUT_EVENT_KEY)).toBeTruthy()
    microsoft.resolve()
  })

  it.each(['json', 'blob'])('rejects a stale %s body completion after logout', async (method) => {
    const body = deferred()
    const fixture = testAuth({ fetcher: vi.fn(async () => ({ status: 200, [method]: () => body.promise })) })
    const response = await fixture.client.request('processing', '/api/processing/cases')
    const reading = response[method]()
    const rejection = expect(reading).rejects.toThrow('session has ended')
    await fixture.client.logout()
    body.resolve(method === 'json' ? { private: true } : new Blob(['private']))
    await rejection
  })

  it('aborts in-flight requests and discards responses even if fetch ignores the abort', async () => {
    const response = deferred()
    const fixture = testAuth({ fetcher: vi.fn(() => response.promise) })
    const request = fixture.client.request('processing', '/api/processing/cases')
    const rejection = expect(request).rejects.toThrow('session has ended')
    await waitFor(() => expect(fixture.network).toHaveBeenCalledOnce())
    await fixture.client.logout()
    expect(fixture.network.mock.calls[0][1].signal.aborted).toBe(true)
    response.resolve({ status: 200 })
    await rejection
  })

  it('coordinates logout across tabs without initiating another Microsoft redirect', async () => {
    const fixture = testAuth()
    await fixture.client.initialize()
    const unlisten = fixture.client.listen()
    fixture.browser.dispatchEvent(new StorageEvent('storage', { key: LOGOUT_EVENT_KEY, newValue: 'opaque-notification' }))
    expect(fixture.client.getSnapshot().user).toBeNull()
    expect(fixture.msal.clearCache).toHaveBeenCalledOnce()
    expect(fixture.msal.logoutRedirect).not.toHaveBeenCalled()
    unlisten()
  })

  it('does not restore a pending Microsoft result after another tab logs out', async () => {
    const redirect = deferred()
    const fixture = testAuth({ msalOptions: { handleRedirectPromise: vi.fn(() => redirect.promise) } })
    const unlisten = fixture.client.listen()
    const initializing = fixture.client.initialize()
    await waitFor(() => expect(fixture.msal.handleRedirectPromise).toHaveBeenCalledOnce())
    fixture.browser.dispatchEvent(new StorageEvent('storage', { key: LOGOUT_EVENT_KEY, newValue: 'logout' }))
    redirect.resolve({ account: syntheticAccount() })
    await initializing
    expect(fixture.client.getSnapshot().user).toBeNull()
    expect(fixture.msal.setActiveAccount).not.toHaveBeenCalled()
    expect(fixture.msal.clearCache).toHaveBeenCalledTimes(2)
    unlisten()
  })

  it('clears tokens that finish acquiring after logout has already cleared the cache', async () => {
    const acquisition = deferred()
    const fixture = testAuth({ msalOptions: { acquireTokenSilent: vi.fn(() => acquisition.promise) } })
    const request = fixture.client.request('submission', '/api/forms')
    const rejection = expect(request).rejects.toThrow('session has ended')
    await waitFor(() => expect(fixture.msal.acquireTokenSilent).toHaveBeenCalledOnce())
    await fixture.client.logout()
    acquisition.resolve({ account: syntheticAccount(), accessToken: 'late-access-token' })
    await rejection
    expect(fixture.network).not.toHaveBeenCalled()
    expect(fixture.msal.clearCache).toHaveBeenCalledTimes(2)
  })

  it('rejects a redirect result after a logout that happened while this tab was at Microsoft', async () => {
    const fixture = testAuth({ msalOptions: { handleRedirectPromise: vi.fn(async () => ({ account: syntheticAccount() })) } })
    fixture.browser.sessionStorage.setItem('ojpc.auth.logout-seen', 'before-microsoft')
    fixture.browser.localStorage.setItem(LOGOUT_EVENT_KEY, 'logout-while-at-microsoft')
    await fixture.client.initialize()
    expect(fixture.client.getSnapshot().user).toBeNull()
    expect(fixture.client.getSnapshot().authError).toContain('another tab')
    expect(fixture.msal.clearCache).toHaveBeenCalledOnce()
    expect(fixture.network).not.toHaveBeenCalled()
  })

  it('clears a page restored from the browser back-forward cache', async () => {
    const fixture = testAuth()
    await fixture.client.initialize()
    const unlisten = fixture.client.listen()
    fixture.browser.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    expect(fixture.client.getSnapshot().user).toBeNull()
    unlisten()
  })

  it('stays locally signed out if Microsoft logout fails', async () => {
    const fixture = testAuth({ msalOptions: { logoutRedirect: vi.fn().mockRejectedValue(new Error('offline')) } })
    await fixture.client.initialize()
    await fixture.client.logout()
    expect(fixture.client.getSnapshot().user).toBeNull()
    expect(fixture.client.getSnapshot().authError).toContain('Microsoft sign-out could not finish')
  })
})

describe('configuration fails closed', () => {
  it('points a loopback-IP visitor to the registered localhost login and still enforces the origin', () => {
    const env = { ...authEnv, VITE_AUTH_REDIRECT_URI: 'http://localhost:5173/auth/callback', VITE_AUTH_LOGOUT_URI: 'http://localhost:5173/login' }
    expect(() => readAuthConfig(env, 'http://127.0.0.1:5173')).toThrow('Open http://localhost:5173/login')
    expect(() => readAuthConfig(env, 'https://unrelated.example')).toThrow('not configured')
    expect(readAuthConfig(env, 'http://localhost:5173').redirectUri).toBe(env.VITE_AUTH_REDIRECT_URI)
  })
  it.each(Object.keys(authEnv))('requires %s', (name) => {
    expect(() => readAuthConfig({ ...authEnv, [name]: '' })).toThrow('not configured')
  })
  it.each([
    { VITE_ENTRA_CLIENT_ID: '00000000-0000-0000-0000-000000000000' },
    { VITE_PROCESSING_API_SCOPE: 'https://graph.microsoft.com/User.Read' },
    { VITE_PROCESSING_API_SCOPE: 'api://00000003-0000-0000-c000-000000000000/access_as_user' },
    { VITE_PROCESSING_API_SCOPE: authEnv.VITE_SUBMISSION_API_SCOPE },
    { VITE_AUTH_REDIRECT_URI: 'https://attacker.example/auth/callback' },
    { VITE_AUTH_LOGOUT_URI: `${window.location.origin}/processing` },
  ])('rejects unsafe or ambiguous config %j', (override) => {
    expect(() => readAuthConfig({ ...authEnv, ...override })).toThrow('not configured')
  })
  it('only returns to known application routes', () => {
    expect(safeReturnTo('https://attacker.example')).toBe('/processing')
    expect(safeReturnTo('//attacker.example')).toBe('/processing')
    expect(safeReturnTo('/upload')).toBe('/upload')
    expect(safeReturnTo('/dashboard')).toBe('/dashboard')
  })
})
