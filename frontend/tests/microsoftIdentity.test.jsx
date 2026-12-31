import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { InteractionRequiredAuthError } from '@azure/msal-browser'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../src/pages/auth/AuthContext.jsx'
import RequireAuth from '../src/pages/auth/RequireAuth.jsx'
import LoginScreen, { AccessRestricted } from '../src/pages/auth/LoginScreen.jsx'
import { readAuthConfig } from '../src/api/auth.js'
import { sessionVersion, createSessionObjectUrl } from '../src/state/sessionData.js'
import { getCachedDocumentUrl, putCachedDocument } from '../src/pages/processing/documentCache.js'
import { testAuth, authEnv, OJPC_TENANT, OSU_TENANT, USER_ID, syntheticAccount } from './authFixtures.js'

const CONSUMER_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad'
const OTHER_TENANT = '77777777-7777-4777-8777-777777777777'
const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
function guard(fixture, service = 'submission') {
  const path = service === 'submission' ? '/upload' : '/processing'
  render(<AuthProvider client={fixture.client}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/login" element={<LoginScreen />} />
    <Route path="/access-restricted" element={<AccessRestricted />} />
    <Route element={<RequireAuth service={service} />}><Route path={path} element={<p>Protected application data</p>} /></Route>
  </Routes></MemoryRouter></AuthProvider>)
}
function deniedFixture({ account = syntheticAccount(CONSUMER_TENANT), identityStatus = 200, identity, identify } = {}) {
  return testAuth({ account, fetcher: vi.fn(async (path) => path.endsWith('/auth/identity')
    ? identify ? identify() : json(identity || { tid: account.tenantId, oid: USER_ID }, identityStatus)
    : json({}, 403)) })
}

describe('Microsoft sign-in is separate from application access', () => {
  it.each([CONSUMER_TENANT, OTHER_TENANT, OJPC_TENANT, OSU_TENANT])('can sign in tenant %s without treating sign-in as application authorization', async (tenant) => {
    const fixture = testAuth({ account: syntheticAccount(tenant) })
    await fixture.client.initialize()
    expect(fixture.client.getSnapshot()).toMatchObject({ status: 'signedIn', user: { tid: tenant }, authorization: {} })
    expect(fixture.network).not.toHaveBeenCalled()
    await fixture.client.authorize('submission')
    expect(fixture.client.getSnapshot().authorization.submission).toBe('approved')
  })

  it('does not require or interpret frontend organization settings as access policy', () => {
    expect(readAuthConfig(authEnv)).toMatchObject({ clientId: authEnv.VITE_ENTRA_CLIENT_ID })
    expect(readAuthConfig({ ...authEnv, VITE_OJPC_TENANT_ID: 'unused', VITE_OSU_TENANT_ID: 'unused' })).not.toHaveProperty('tenants')
  })

  it('keeps an unapproved Microsoft identity signed in but removes documents and app authorization', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:private-document')
    URL.revokeObjectURL = vi.fn()
    const fixture = deniedFixture()
    await fixture.client.initialize()
    putCachedDocument('private', new Blob(['synthetic private case']))
    const version = sessionVersion()
    await expect(fixture.client.authorize('submission')).rejects.toThrow('Access restricted')
    expect(fixture.client.getSnapshot()).toMatchObject({ status: 'restricted', restrictedService: 'submission', user: { tid: CONSUMER_TENANT }, authorization: {} })
    expect(getCachedDocumentUrl('private')).toBeNull()
    expect(() => createSessionObjectUrl(new Blob(), version)).toThrow('session has ended')
    expect(fixture.msal.clearCache).not.toHaveBeenCalled()
    expect(fixture.msal.loginRedirect).not.toHaveBeenCalled()
  })

  it.each(['submission', 'processing'])('retrieves only the signed-in identity from %s after an explicit click', async (service) => {
    const fixture = deniedFixture({ identity: { tid: CONSUMER_TENANT, oid: USER_ID, access_token: 'never-render-token', privateData: 'never-render-private-data' } })
    guard(fixture, service)
    await screen.findByRole('heading', { name: 'Access restricted' })
    expect(screen.getByText(/You are signed in to Microsoft/)).toBeInTheDocument()
    expect(screen.queryByText(USER_ID)).not.toBeInTheDocument()
    expect(fixture.network.mock.calls.some(([path]) => path.endsWith('/auth/identity'))).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: 'Show my verified Microsoft identity' }))
    expect(await screen.findByText(USER_ID)).toBeInTheDocument()
    expect(screen.getByText(CONSUMER_TENANT)).toBeInTheDocument()
    expect(screen.getByText(/Showing them does not enroll you/)).toBeInTheDocument()
    expect(screen.queryByText('never-render-token')).not.toBeInTheDocument()
    expect(screen.queryByText('never-render-private-data')).not.toBeInTheDocument()
    expect(screen.queryByText('Protected application data')).not.toBeInTheDocument()
    const prefix = service === 'processing' ? '/api/processing' : '/api'
    const [, options] = fixture.network.mock.calls.find(([path]) => path === `${prefix}/auth/identity`)
    expect(options.headers.get('Authorization')).toBe(`Bearer access:${authEnv[service === 'processing' ? 'VITE_PROCESSING_API_SCOPE' : 'VITE_SUBMISSION_API_SCOPE']}`)
    expect(fixture.client.getSnapshot()).toMatchObject({ status: 'restricted', authorization: {} })
  })

  it.each(['/api/forms', '/api/upload', '/api/auth/identity?oid=someone-else'])('does not allow restricted identity lookup to enable %s', async (path) => {
    const fixture = deniedFixture()
    await fixture.client.initialize()
    await expect(fixture.client.authorize('submission')).rejects.toThrow('Access restricted')
    await fixture.client.identify('submission')
    const before = fixture.network.mock.calls.length
    await expect(fixture.client.request('submission', path)).rejects.toThrow('Access restricted')
    expect(fixture.network).toHaveBeenCalledTimes(before)
  })

  it('reports missing API permission separately from a verified identity or enrollment', async () => {
    const fixture = deniedFixture({ identityStatus: 403 })
    guard(fixture)
    await userEvent.click(await screen.findByRole('button', { name: 'Show my verified Microsoft identity' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('required delegated permission was not granted')
    expect(screen.getByRole('alert')).toHaveTextContent('No access has been granted')
    expect(screen.queryByText(USER_ID)).not.toBeInTheDocument()
    expect(fixture.client.getSnapshot().status).toBe('restricted')
    expect(fixture.msal.acquireTokenRedirect).not.toHaveBeenCalled()
  })

  it('allows explicit access recheck after an administrator changes authorization', async () => {
    const fixture = deniedFixture()
    guard(fixture)
    const retry = await screen.findByRole('button', { name: 'Check application access again' })
    fixture.network.mockImplementation(async () => json({ tid: CONSUMER_TENANT, oid: USER_ID }))
    await userEvent.click(retry)
    expect(await screen.findByText('Protected application data')).toBeInTheDocument()
  })

  it('discards concurrent requests after denial without erasing the retained Microsoft session', async () => {
    let finish
    const acquisition = new Promise((resolve) => { finish = resolve })
    const fixture = deniedFixture()
    await fixture.client.initialize()
    fixture.msal.acquireTokenSilent.mockImplementationOnce(() => acquisition)
    const pending = fixture.client.request('processing', '/api/processing/cases')
    const rejected = expect(pending).rejects.toThrow('session has ended')
    await waitFor(() => expect(fixture.msal.acquireTokenSilent).toHaveBeenCalledOnce())
    await expect(fixture.client.authorize('submission')).rejects.toThrow('Access restricted')
    finish({ account: syntheticAccount(CONSUMER_TENANT), accessToken: 'late-resource-token' })
    await rejected
    expect(fixture.client.getSnapshot()).toMatchObject({ status: 'restricted', user: { tid: CONSUMER_TENANT } })
    expect(fixture.msal.clearCache).not.toHaveBeenCalled()
    await expect(fixture.client.identify('submission')).resolves.toEqual({ tid: CONSUMER_TENANT, oid: USER_ID })
  })
})

describe('stable consumer identity correlation', () => {
  it.each([
    { oid: USER_ID, sub: 'pairwise-spa-sub' },
    { sub: 'pairwise-spa-sub' },
    {},
  ])('uses an API-verified oid without treating localAccountId or sub as oid: %j', async (claims) => {
    const account = { ...syntheticAccount(CONSUMER_TENANT), localAccountId: 'consumer-account-id', idTokenClaims: claims }
    const fixture = testAuth({ account })
    await fixture.client.initialize()
    expect(fixture.client.getSnapshot().user.oid).toBe(claims.oid || null)
    await fixture.client.authorize('processing')
    expect(fixture.client.getSnapshot().user).toMatchObject({ tid: CONSUMER_TENANT, oid: USER_ID })
    await fixture.client.authorize('submission')
    expect(fixture.client.getSnapshot().authorization).toEqual({ processing: 'approved', submission: 'approved' })
  })

  it.each([
    { tid: CONSUMER_TENANT, sub: 'pairwise-api-sub' },
    { tid: CONSUMER_TENANT, oid: 'consumer-account-id' },
    { tid: CONSUMER_TENANT, oid: 123 },
    { tid: OTHER_TENANT, oid: USER_ID },
    { tid: CONSUMER_TENANT, oid: '88888888-8888-4888-8888-888888888888' },
  ])('does not display an incomplete, malformed or mismatched verified identity: %j', async (identity) => {
    const fixture = deniedFixture({ identity })
    guard(fixture)
    await userEvent.click(await screen.findByRole('button', { name: 'Show my verified Microsoft identity' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('unexpected identity')
    expect(screen.queryByRole('region', { name: 'Verified Microsoft identity' })).not.toBeInTheDocument()
  })

  it('rejects different API identities when the original ID token omitted oid', async () => {
    const account = { ...syntheticAccount(CONSUMER_TENANT), idTokenClaims: { sub: 'pairwise-spa-sub' } }
    const fixture = testAuth({ account, fetcher: vi.fn(async (path) => json({ tid: CONSUMER_TENANT,
      oid: path.startsWith('/api/processing/') ? USER_ID : '88888888-8888-4888-8888-888888888888' })) })
    await fixture.client.initialize()
    await fixture.client.authorize('processing')
    await expect(fixture.client.authorize('submission')).rejects.toThrow('Access restricted')
    expect(fixture.client.getSnapshot().authorization).toEqual({})
  })

  it('refuses a token result for another MSAL account even when its email and oid match', async () => {
    const account = syntheticAccount(CONSUMER_TENANT)
    const fixture = testAuth({ account, msalOptions: { acquireTokenSilent: vi.fn(async () => ({ accessToken: 'wrong-account-token', account: { ...account, homeAccountId: 'different-home-account' } })) } })
    await fixture.client.initialize()
    await expect(fixture.client.authorize('submission')).rejects.toThrow('session has expired')
    expect(fixture.network).not.toHaveBeenCalled()
  })
})

describe('explicit consent and logout', () => {
  it('asks for second-API consent explicitly and does not automatically redirect or request client data', async () => {
    const fixture = testAuth()
    await fixture.client.initialize()
    await fixture.client.authorize('processing')
    fixture.msal.acquireTokenSilent.mockRejectedValueOnce(new InteractionRequiredAuthError('consent_required', 'synthetic-correlation', 'User consent is required'))
    guard(fixture)
    const button = await screen.findByRole('button', { name: 'Continue with Microsoft' })
    expect(fixture.client.getSnapshot()).toMatchObject({ status: 'interactionRequired', consentService: 'submission', user: { oid: USER_ID }, authorization: {} })
    expect(fixture.msal.acquireTokenRedirect).not.toHaveBeenCalled()
    expect(fixture.msal.loginRedirect).not.toHaveBeenCalled()
    expect(fixture.network).toHaveBeenCalledTimes(1)
    await userEvent.click(button)
    expect(fixture.msal.acquireTokenRedirect).toHaveBeenCalledWith({ account: syntheticAccount(),
      authority: `https://login.microsoftonline.com/${OJPC_TENANT}`, scopes: [authEnv.VITE_SUBMISSION_API_SCOPE] })
    expect(fixture.client.returnTo()).toBe('/upload')
  })

  it('allows a cancelled consent continuation to be retried without a redirect loop', async () => {
    const fixture = testAuth({ msalOptions: { acquireTokenSilent: vi.fn().mockRejectedValue({ errorCode: 'interaction_required' }),
      acquireTokenRedirect: vi.fn().mockRejectedValue({ errorCode: 'user_cancelled' }) } })
    guard(fixture)
    await userEvent.click(await screen.findByRole('button', { name: 'Continue with Microsoft' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('approval was cancelled')
    expect(screen.getByRole('button', { name: 'Continue with Microsoft' })).toBeEnabled()
    expect(fixture.msal.acquireTokenRedirect).toHaveBeenCalledOnce()
  })

  it('redirects to explicit consent if the identity endpoint needs a fresh Microsoft permission', async () => {
    const fixture = deniedFixture()
    guard(fixture)
    await screen.findByRole('heading', { name: 'Access restricted' })
    fixture.msal.acquireTokenSilent.mockRejectedValueOnce({ errorCode: 'consent_required' })
    await userEvent.click(screen.getByRole('button', { name: 'Show my verified Microsoft identity' }))
    expect(await screen.findByRole('button', { name: 'Continue with Microsoft' })).toBeEnabled()
    expect(fixture.msal.acquireTokenRedirect).not.toHaveBeenCalled()
    expect(fixture.network.mock.calls.some(([path]) => path.endsWith('/auth/identity'))).toBe(false)
  })

  it('clears verified identity and returns to login even if Microsoft logout fails', async () => {
    const fixture = deniedFixture()
    fixture.msal.logoutRedirect.mockRejectedValue(new Error('offline'))
    guard(fixture)
    await userEvent.click(await screen.findByRole('button', { name: 'Show my verified Microsoft identity' }))
    await screen.findByText(USER_ID)
    await userEvent.click(screen.getByRole('button', { name: 'Sign out of Microsoft' }))
    expect(await screen.findByRole('button', { name: 'Sign in with Microsoft' })).toBeEnabled()
    expect(screen.queryByText(USER_ID)).not.toBeInTheDocument()
    expect(fixture.client.getSnapshot().user).toBeNull()
    expect(fixture.msal.clearCache).toHaveBeenCalled()
  })

  it('discards a verified identity response that finishes after logout', async () => {
    let finish
    const body = new Promise((resolve) => { finish = resolve })
    const fixture = deniedFixture({ identify: () => ({ ok: true, status: 200, json: () => body }) })
    guard(fixture)
    await userEvent.click(await screen.findByRole('button', { name: 'Show my verified Microsoft identity' }))
    await waitFor(() => expect(fixture.network.mock.calls.some(([path]) => path.endsWith('/auth/identity'))).toBe(true))
    await act(() => fixture.client.logout())
    await act(async () => { finish({ tid: CONSUMER_TENANT, oid: USER_ID }); await body })
    expect(await screen.findByRole('button', { name: 'Sign in with Microsoft' })).toBeEnabled()
    expect(screen.queryByText(USER_ID)).not.toBeInTheDocument()
  })
})
