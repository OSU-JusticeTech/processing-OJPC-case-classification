import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { InteractionRequiredAuthError, ServerError } from '@azure/msal-browser'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from '../src/pages/auth/AuthContext.jsx'
import RequireAuth from '../src/pages/auth/RequireAuth.jsx'
import LoginScreen, { AccessRestricted, AuthCallback } from '../src/pages/auth/LoginScreen.jsx'
import { LOGOUT_EVENT_KEY } from '../src/api/auth.js'
import { WorkflowProvider, useWorkflow } from '../src/state/WorkflowContext.jsx'
import { createSessionObjectUrl, sessionVersion } from '../src/state/sessionData.js'
import { clearDocumentCache, getCachedDocumentUrl, putCachedDocument } from '../src/pages/processing/documentCache.js'
import { authEnv, OJPC_TENANT, OSU_TENANT, USER_ID, syntheticAccount, testAuth } from './authFixtures.js'

const PERSONAL_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad'
const services = [
  ['processing', '/processing', 'Processing', authEnv.VITE_PROCESSING_API_SCOPE],
  ['submission', '/upload', 'Submission', authEnv.VITE_SUBMISSION_API_SCOPE],
]
const apiPrefix = (service) => service === 'processing' ? '/api/processing' : '/api'
const scopeFor = (service) => service === 'processing' ? authEnv.VITE_PROCESSING_API_SCOPE : authEnv.VITE_SUBMISSION_API_SCOPE
const jsonIdentity = (account, status = 200) => ({ ok: status === 200, status,
  json: async () => ({ tid: account.tenantId, oid: account.idTokenClaims.oid }) })

function microsoftError(kind) {
  if (kind === 'provision') return new ServerError('invalid_client', 'synthetic-correlation',
    'AADSTS650052: The app is trying to access a service that your organization lacks a service principal for.', '', '650052', 400)
  if (kind === 'admin') return new ServerError('access_denied', 'synthetic-correlation',
    'AADSTS90094: Administrator consent is required.', '', '90094', 400)
  return new InteractionRequiredAuthError(kind === 'consent' ? 'consent_required' : 'interaction_required',
    'synthetic-correlation', kind === 'consent' ? 'The user must consent to this API.' : 'Microsoft requires another sign-in step.')
}

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function PrivateWorkflow({ service }) {
  const { workflow, setWorkflow } = useWorkflow()
  return <>
    <p>Protected {service} client data</p>
    <p>{workflow.client?.fullName || 'No client draft'}</p>
    <button onClick={() => setWorkflow((previous) => ({ ...previous,
      client: { fullName: 'Synthetic private draft' }, upload: { fileName: 'synthetic-private.xlsx' }, forms: { privateDraft: true },
    }))}>Create synthetic draft</button>
  </>
}

function FlowRoutes() {
  const { epoch } = useAuth()
  return <WorkflowProvider key={epoch}><Routes>
    <Route path="/login" element={<LoginScreen />} />
    <Route path="/auth/callback" element={<AuthCallback />} />
    <Route path="/access-restricted" element={<AccessRestricted />} />
    <Route element={<RequireAuth service="processing" />}>
      <Route path="/processing" element={<PrivateWorkflow service="processing" />} />
      <Route path="/stored" element={<PrivateWorkflow service="processing" />} />
    </Route>
    <Route element={<RequireAuth service="submission" />}>
      <Route path="/upload" element={<PrivateWorkflow service="submission" />} />
      <Route path="/download" element={<PrivateWorkflow service="submission" />} />
    </Route>
  </Routes></WorkflowProvider>
}

function renderFlow(fixture, path = '/auth/callback') {
  return render(<AuthProvider client={fixture.client}><MemoryRouter initialEntries={[path]}><FlowRoutes /></MemoryRouter></AuthProvider>)
}

async function startApiConsent({ service = 'submission', target = '/download', account = syntheticAccount(), kind = 'provision' } = {}) {
  const fixture = testAuth({ account })
  await fixture.client.initialize()
  fixture.msal.acquireTokenSilent.mockRejectedValueOnce(microsoftError(kind))
  await expect(fixture.client.authorize(service)).rejects.toBeDefined()
  await fixture.client.continueWithMicrosoft(target)
  expect(fixture.msal.acquireTokenRedirect).toHaveBeenCalledOnce()
  return fixture
}

function resumeApiConsent(first, { account = syntheticAccount(), accounts = [account], activeAccount = account, error = microsoftError('provision'), result } = {}) {
  return testAuth({ account, accounts, activeAccount, browser: first.browser,
    msalOptions: { handleRedirectPromise: result === undefined
      ? vi.fn().mockRejectedValue(error) : vi.fn().mockResolvedValue(result) } })
}

function expectNoRedirects(fixture) {
  expect(fixture.msal.loginRedirect).not.toHaveBeenCalled()
  expect(fixture.msal.acquireTokenRedirect).not.toHaveBeenCalled()
}

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:synthetic-private')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => { clearDocumentCache() })

describe('sign-in precedes API consent', () => {
  it.each(['/processing', '/upload', '/download'])('signs in for %s with identity scopes only', async (target) => {
    const fixture = testAuth({ account: null })
    await fixture.client.login(target)
    expect(fixture.msal.loginRedirect).toHaveBeenCalledExactlyOnceWith({ scopes: ['openid', 'profile'], prompt: 'select_account' })
    expect(fixture.client.returnTo()).toBe(target)
    expect(fixture.msal.acquireTokenSilent).not.toHaveBeenCalled()
    expect(fixture.network).not.toHaveBeenCalled()
  })

  it('checks each API with a separate named scope after identity-only sign-in returns', async () => {
    const account = syntheticAccount(PERSONAL_TENANT)
    const fixture = testAuth({ account: null, accounts: [account], msalOptions: {
      handleRedirectPromise: vi.fn().mockResolvedValue({ account, idToken: 'identity-token-only', accessToken: '' }),
    } })
    await fixture.client.initialize()
    expect(fixture.client.getSnapshot()).toMatchObject({ status: 'signedIn', authorization: {} })
    expect(fixture.network).not.toHaveBeenCalled()
    await fixture.client.authorize('processing')
    await fixture.client.authorize('submission')
    expect(fixture.msal.acquireTokenSilent.mock.calls.map(([request]) => request.scopes)).toEqual([
      [authEnv.VITE_PROCESSING_API_SCOPE], [authEnv.VITE_SUBMISSION_API_SCOPE],
    ])
    for (const [request] of fixture.msal.acquireTokenSilent.mock.calls) {
      expect(request.account).toEqual(account)
      expect(request.authority).toBe(`https://login.microsoftonline.com/${PERSONAL_TENANT}`)
    }
    expect(fixture.network.mock.calls.map(([path]) => path)).toEqual(['/api/processing/auth/me', '/api/auth/me'])
    fixture.network.mock.calls.forEach(([, options]) => expect(options.headers.get('Authorization')).not.toContain('identity-token-only'))
  })
})

describe('explicit API interaction controls', () => {
  it.each(services)('can check the other API independently when %s is blocked', async (blockedService) => {
    const availableService = blockedService === 'processing' ? 'submission' : 'processing'
    const fixture = testAuth({ msalOptions: { acquireTokenSilent: vi.fn(async ({ account, scopes }) => {
      if (scopes[0] === scopeFor(blockedService)) throw microsoftError('provision')
      return { account, accessToken: `access:${scopes[0]}` }
    }) } })
    await fixture.client.initialize()
    await expect(fixture.client.authorize(blockedService)).rejects.toBeDefined()
    expect(fixture.client.getSnapshot()).toMatchObject({ status: 'interactionRequired', consentService: blockedService, authorization: {} })
    renderFlow(fixture, availableService === 'processing' ? '/processing' : '/upload')
    expect(screen.queryByText(`Protected ${availableService} client data`)).not.toBeInTheDocument()
    expect(await screen.findByText(`Protected ${availableService} client data`)).toBeInTheDocument()
    expect(fixture.network.mock.calls.every(([path]) => path === `${apiPrefix(availableService)}/auth/me`)).toBe(true)
    expect(fixture.client.getSnapshot().authorization[availableService]).toBe('approved')
    expect(fixture.client.getSnapshot().authorization[blockedService]).not.toBe('approved')
    expectNoRedirects(fixture)
  })

  it.each(services)('offers explicit provisioning for %s without fetching private data', async (service, path, name, scope) => {
    const account = syntheticAccount(PERSONAL_TENANT)
    const fixture = testAuth({ account, msalOptions: { acquireTokenSilent: vi.fn().mockRejectedValue(microsoftError('provision')) } })
    renderFlow(fixture, path)
    const button = await screen.findByRole('button', { name: `Set up ${name} API` })
    expect(fixture.client.getSnapshot()).toMatchObject({ status: 'interactionRequired', consentService: service, consentKind: 'provision',
      user: { tid: PERSONAL_TENANT, oid: USER_ID }, authorization: {} })
    expect(screen.getByText(/You are signed in as/)).toBeInTheDocument()
    expect(screen.queryByText(`Protected ${service} client data`)).not.toBeInTheDocument()
    expect(fixture.network).not.toHaveBeenCalled()
    expectNoRedirects(fixture)
    await userEvent.click(button)
    expect(fixture.msal.acquireTokenRedirect).toHaveBeenCalledExactlyOnceWith({ account,
      authority: `https://login.microsoftonline.com/${PERSONAL_TENANT}`, scopes: [scope.replace('/access_as_user', '/.default')], prompt: 'consent' })
    expect(fixture.client.returnTo()).toBe(path)
    expect(fixture.msal.loginRedirect).not.toHaveBeenCalled()
  })

  it.each(['consent', 'interaction'])('uses the named API scope and no forced consent for ordinary %s', async (kind) => {
    const account = syntheticAccount()
    const fixture = testAuth({ account, msalOptions: { acquireTokenSilent: vi.fn().mockRejectedValue(microsoftError(kind)) } })
    renderFlow(fixture, '/upload')
    const button = await screen.findByRole('button', { name: 'Continue with Microsoft' })
    expect(fixture.client.getSnapshot()).toMatchObject({ status: 'interactionRequired', consentService: 'submission', consentKind: kind })
    expectNoRedirects(fixture)
    await userEvent.click(button)
    expect(fixture.msal.acquireTokenRedirect).toHaveBeenCalledExactlyOnceWith({ account,
      authority: `https://login.microsoftonline.com/${OJPC_TENANT}`, scopes: [authEnv.VITE_SUBMISSION_API_SCOPE] })
  })

  it('stops on administrator consent and checks again only after an explicit click', async () => {
    const fixture = testAuth({ msalOptions: { acquireTokenSilent: vi.fn().mockRejectedValue(microsoftError('admin')) } })
    renderFlow(fixture, '/processing')
    const retry = await screen.findByRole('button', { name: 'Check API access again' })
    expect(fixture.client.getSnapshot()).toMatchObject({ status: 'interactionRequired', consentService: 'processing', consentKind: 'admin' })
    expect(screen.getByRole('alert')).toHaveTextContent(/administrator.*Processing API/)
    expect(screen.queryByRole('button', { name: 'Continue with Microsoft' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Set up Processing API' })).not.toBeInTheDocument()
    expectNoRedirects(fixture)
    expect(fixture.network).not.toHaveBeenCalled()
    await act(() => fixture.client.continueWithMicrosoft('/processing'))
    expectNoRedirects(fixture)
    fixture.msal.acquireTokenSilent.mockResolvedValue({ account: syntheticAccount(), accessToken: 'approved-processing-token' })
    const callsBeforeRetry = fixture.msal.acquireTokenSilent.mock.calls.length
    await userEvent.click(retry)
    expect(await screen.findByText('Protected processing client data')).toBeInTheDocument()
    expect(fixture.msal.acquireTokenSilent.mock.calls[callsBeforeRetry][0]).toMatchObject({ scopes: [authEnv.VITE_PROCESSING_API_SCOPE], forceRefresh: true })
    fixture.msal.acquireTokenSilent.mock.calls.slice(callsBeforeRetry).forEach(([request]) => {
      expect(request.scopes).toEqual([authEnv.VITE_PROCESSING_API_SCOPE])
      expect(request.authority).toBe(`https://login.microsoftonline.com/${OJPC_TENANT}`)
    })
    expect(fixture.network.mock.calls.every(([path]) => path === '/api/processing/auth/me')).toBe(true)
    expectNoRedirects(fixture)
  })

  it('clears existing private drafts and document caches when the current API needs provisioning', async () => {
    const fixture = testAuth()
    renderFlow(fixture, '/processing')
    await userEvent.click(await screen.findByRole('button', { name: 'Create synthetic draft' }))
    putCachedDocument('synthetic-private', new Blob(['synthetic private document']))
    const previousSession = sessionVersion()
    fixture.msal.acquireTokenSilent.mockRejectedValueOnce(microsoftError('provision'))
    await act(async () => { await expect(fixture.client.authorize('processing', true)).rejects.toBeDefined() })
    expect(await screen.findByRole('button', { name: 'Set up Processing API' })).toBeEnabled()
    expect(screen.queryByText('Synthetic private draft')).not.toBeInTheDocument()
    expect(screen.queryByText('Protected processing client data')).not.toBeInTheDocument()
    expect(getCachedDocumentUrl('synthetic-private')).toBeNull()
    expect(() => createSessionObjectUrl(new Blob(), previousSession)).toThrow('session has ended')
    expect(fixture.client.getSnapshot().authorization).toEqual({})
    expect(fixture.msal.clearCache).not.toHaveBeenCalled()
  })
})

describe('MSAL v5 failed redirect completion across recreated clients', () => {
  it('gets a fresh Conditional Access challenge after a cancelled redirect without persisting claims', async () => {
    const challenge = (value) => new InteractionRequiredAuthError('interaction_required', 'synthetic-correlation',
      'Conditional Access requires an additional step.', '', 'synthetic-timestamp', 'synthetic-trace',
      JSON.stringify({ access_token: { acrs: { essential: true, values: [value] } } }))
    const firstChallenge = challenge('synthetic-challenge-one')
    const nextChallenge = challenge('synthetic-challenge-two')
    const first = testAuth()
    await first.client.initialize()
    first.msal.acquireTokenSilent.mockRejectedValueOnce(firstChallenge)
    await expect(first.client.authorize('submission')).rejects.toBeDefined()
    await first.client.continueWithMicrosoft('/download')
    expect(first.msal.acquireTokenRedirect).toHaveBeenCalledExactlyOnceWith({ account: syntheticAccount(),
      authority: `https://login.microsoftonline.com/${OJPC_TENANT}`, scopes: [authEnv.VITE_SUBMISSION_API_SCOPE], claims: firstChallenge.claims })

    const storedValues = () => [first.browser.sessionStorage, first.browser.localStorage].flatMap((storage) =>
      Array.from({ length: storage.length }, (_, index) => storage.getItem(storage.key(index))))
    expect(storedValues().join('\n')).not.toContain('synthetic-challenge-one')
    const resumed = resumeApiConsent(first, { error: { errorCode: 'user_cancelled' } })
    renderFlow(resumed)
    const retry = await screen.findByRole('button', { name: 'Check API access again' })
    expect(resumed.client.getSnapshot()).toMatchObject({ status: 'interactionRequired', consentService: 'submission', user: { oid: USER_ID }, authorization: {} })
    expect(resumed.client.returnTo()).toBe('/download')
    expect(resumed.msal.acquireTokenSilent).not.toHaveBeenCalled()
    expectNoRedirects(resumed)
    expect(resumed.network).not.toHaveBeenCalled()

    resumed.msal.acquireTokenSilent.mockRejectedValueOnce(nextChallenge)
    await userEvent.click(retry)
    expect(resumed.msal.acquireTokenSilent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      account: syntheticAccount(), authority: `https://login.microsoftonline.com/${OJPC_TENANT}`,
      scopes: [authEnv.VITE_SUBMISSION_API_SCOPE], forceRefresh: true,
    }))
    expectNoRedirects(resumed)
    await userEvent.click(screen.getByRole('button', { name: 'Continue with Microsoft' }))
    expect(resumed.msal.acquireTokenRedirect).toHaveBeenCalledExactlyOnceWith({ account: syntheticAccount(),
      authority: `https://login.microsoftonline.com/${OJPC_TENANT}`, scopes: [authEnv.VITE_SUBMISSION_API_SCOPE], claims: nextChallenge.claims })
    expect(storedValues().join('\n')).not.toContain('synthetic-challenge-one')
    expect(storedValues().join('\n')).not.toContain('synthetic-challenge-two')
    expect(resumed.network).not.toHaveBeenCalled()
    expect(screen.queryByText(/Protected .* client data/)).not.toBeInTheDocument()
  })

  it.each(services)('recovers the initiating account and return page after %s consent rejects on reload', async (service, _path, name) => {
    const target = service === 'processing' ? '/stored' : '/download'
    const account = syntheticAccount(PERSONAL_TENANT)
    const first = await startApiConsent({ service, target, account })
    const otherAccount = { ...syntheticAccount(OSU_TENANT), name: 'Different cached account' }
    const resumed = resumeApiConsent(first, { account, accounts: [otherAccount, account], activeAccount: otherAccount })
    renderFlow(resumed)
    expect(await screen.findByRole('button', { name: `Set up ${name} API` })).toBeEnabled()
    expect(resumed.client.getSnapshot()).toMatchObject({ status: 'interactionRequired', consentService: service, consentKind: 'provision',
      user: { tid: PERSONAL_TENANT, oid: USER_ID }, authorization: {}, isAuthenticating: false })
    expect(resumed.msal.getActiveAccount()).toEqual(account)
    expect(resumed.client.returnTo()).toBe(target)
    expect(resumed.network).not.toHaveBeenCalled()
    expect(resumed.msal.acquireTokenSilent).not.toHaveBeenCalled()
    expectNoRedirects(resumed)
    expect(screen.queryByText(/Protected .* client data/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: `Set up ${name} API` }))
    expect(resumed.msal.acquireTokenRedirect).toHaveBeenCalledWith({ account,
      authority: `https://login.microsoftonline.com/${PERSONAL_TENANT}`, scopes: [scopeFor(service).replace('/access_as_user', '/.default')], prompt: 'consent' })
  })

  it('restores ordinary consent after a redirected interaction_required result without forcing .default', async () => {
    const first = await startApiConsent({ kind: 'interaction' })
    const resumed = resumeApiConsent(first, { error: microsoftError('interaction') })
    renderFlow(resumed)
    await userEvent.click(await screen.findByRole('button', { name: 'Continue with Microsoft' }))
    expect(resumed.client.getSnapshot()).toMatchObject({ user: { tid: OJPC_TENANT }, consentService: 'submission', consentKind: 'interaction' })
    expect(resumed.msal.acquireTokenRedirect).toHaveBeenCalledWith({ account: syntheticAccount(),
      authority: `https://login.microsoftonline.com/${OJPC_TENANT}`, scopes: [authEnv.VITE_SUBMISSION_API_SCOPE] })
    expect(resumed.client.returnTo()).toBe('/download')
    expect(resumed.network).not.toHaveBeenCalled()
  })

  it('stops after administrator denial returns through handleRedirectPromise rejection', async () => {
    const first = await startApiConsent()
    const resumed = resumeApiConsent(first, { error: microsoftError('admin') })
    renderFlow(resumed)
    const retry = await screen.findByRole('button', { name: 'Check API access again' })
    expect(resumed.client.getSnapshot()).toMatchObject({ status: 'interactionRequired', consentService: 'submission', consentKind: 'admin', user: { oid: USER_ID }, authorization: {} })
    expect(resumed.client.returnTo()).toBe('/download')
    expect(screen.queryByRole('button', { name: 'Continue with Microsoft' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Set up Submission API' })).not.toBeInTheDocument()
    expect(resumed.network).not.toHaveBeenCalled()
    expectNoRedirects(resumed)
    resumed.msal.acquireTokenSilent.mockRejectedValue(microsoftError('admin'))
    await userEvent.click(retry)
    expect(resumed.msal.acquireTokenSilent).toHaveBeenCalledOnce()
    expect(resumed.network).not.toHaveBeenCalled()
    expectNoRedirects(resumed)
  })

  it('preserves the account on cancelled API approval without repeating the redirect', async () => {
    const first = await startApiConsent()
    const resumed = resumeApiConsent(first, { error: { errorCode: 'user_cancelled', message: 'The user cancelled' } })
    renderFlow(resumed)
    await screen.findByRole('button', { name: 'Check API access again' })
    expect(resumed.client.getSnapshot()).toMatchObject({ status: 'interactionRequired', consentService: 'submission', user: { tid: OJPC_TENANT, oid: USER_ID }, authorization: {}, isAuthenticating: false })
    expect(resumed.client.getSnapshot().authError).toMatch(/cancelled/i)
    expect(resumed.client.returnTo()).toBe('/download')
    expect(resumed.network).not.toHaveBeenCalled()
    expectNoRedirects(resumed)
  })

  it('requires a new sign-in if the initiating account disappeared even when another account remains cached', async () => {
    const first = await startApiConsent()
    const other = { ...syntheticAccount(), homeAccountId: 'other-home-account', name: 'Other account with same email and oid' }
    const resumed = resumeApiConsent(first, { account: other, accounts: [other], activeAccount: other })
    renderFlow(resumed)
    expect(await screen.findByRole('button', { name: 'Sign in with Microsoft' })).toBeEnabled()
    expect(resumed.client.getSnapshot()).toMatchObject({ status: 'signedOut', user: null, authorization: {} })
    expect(resumed.network).not.toHaveBeenCalled()
    expect(resumed.msal.acquireTokenSilent).not.toHaveBeenCalled()
    expectNoRedirects(resumed)
  })

  it('does not restore an account with a different tenant under the same homeAccountId', async () => {
    const first = await startApiConsent()
    const wrongTenant = { ...syntheticAccount(OSU_TENANT), homeAccountId: syntheticAccount().homeAccountId }
    const resumed = resumeApiConsent(first, { account: wrongTenant, accounts: [wrongTenant], activeAccount: wrongTenant })
    await resumed.client.initialize()
    expect(resumed.client.getSnapshot()).toMatchObject({ status: 'signedOut', user: null })
    expect(resumed.network).not.toHaveBeenCalled()
    expectNoRedirects(resumed)
  })

  it('rejects a successful consent redirect for an account different from the initiating account', async () => {
    const first = await startApiConsent()
    const other = syntheticAccount(OSU_TENANT)
    const resumed = resumeApiConsent(first, { accounts: [syntheticAccount(), other], result: { account: other, accessToken: 'wrong-account-token' } })
    renderFlow(resumed)
    await screen.findByRole('button', { name: 'Sign in with Microsoft' })
    expect(resumed.client.getSnapshot()).toMatchObject({ status: 'signedOut', user: null, authorization: {} })
    expect(resumed.network).not.toHaveBeenCalled()
    expect(resumed.msal.acquireTokenSilent).not.toHaveBeenCalled()
    expectNoRedirects(resumed)
  })

  it('requires fresh /me approval before protected content returns after successful consent', async () => {
    const first = await startApiConsent()
    const resumed = resumeApiConsent(first, { result: { account: syntheticAccount(), accessToken: 'consent-result-token' } })
    const approval = deferred()
    resumed.network.mockImplementation(() => approval.promise)
    renderFlow(resumed)
    await waitFor(() => expect(resumed.network).toHaveBeenCalled())
    expect(resumed.network.mock.calls.every(([path]) => path === '/api/auth/me')).toBe(true)
    expect(screen.queryByText('Protected submission client data')).not.toBeInTheDocument()
    await act(async () => { approval.resolve(jsonIdentity(syntheticAccount(), 403)); await approval.promise })
    expect(await screen.findByRole('heading', { name: 'Access restricted' })).toBeInTheDocument()
    expect(screen.queryByText('Protected submission client data')).not.toBeInTheDocument()
    expectNoRedirects(resumed)
  })

  it('does not treat a failed initial sign-in as a resumable API-consent request', async () => {
    const fixture = testAuth({ account: syntheticAccount(), msalOptions: { handleRedirectPromise: vi.fn().mockRejectedValue(microsoftError('provision')) } })
    renderFlow(fixture)
    await screen.findByRole('button', { name: 'Sign in with Microsoft' })
    expect(fixture.client.getSnapshot().user).toBeNull()
    expect(fixture.network).not.toHaveBeenCalled()
    expectNoRedirects(fixture)
  })

  it('honors logout in another tab before recovering a failed consent redirect', async () => {
    const first = await startApiConsent()
    first.browser.localStorage.setItem(LOGOUT_EVENT_KEY, 'logout-while-at-microsoft')
    const resumed = resumeApiConsent(first)
    renderFlow(resumed)
    await screen.findByRole('button', { name: 'Sign in with Microsoft' })
    expect(resumed.client.getSnapshot()).toMatchObject({ status: 'signedOut', user: null, authorization: {} })
    expect(resumed.msal.clearCache).toHaveBeenCalled()
    expect(resumed.network).not.toHaveBeenCalled()
    expectNoRedirects(resumed)
  })

  it('discards pending consent recovery when local logout happens before the failed callback completes', async () => {
    const first = await startApiConsent()
    const completion = deferred()
    const resumed = testAuth({ browser: first.browser, msalOptions: { handleRedirectPromise: vi.fn(() => completion.promise) } })
    const initializing = resumed.client.initialize()
    await waitFor(() => expect(resumed.msal.handleRedirectPromise).toHaveBeenCalledOnce())
    await resumed.client.logout()
    completion.reject(microsoftError('provision'))
    await initializing
    expect(resumed.client.getSnapshot()).toMatchObject({ status: 'signedOut', user: null, authorization: {} })
    expect(resumed.network).not.toHaveBeenCalled()
    expectNoRedirects(resumed)
  })

  it('clears a pending consent recovery on logout so another recreation cannot revive it', async () => {
    const first = await startApiConsent()
    await first.client.logout()
    const resumed = resumeApiConsent(first, { accounts: [syntheticAccount()] })
    await resumed.client.initialize()
    expect(resumed.client.getSnapshot()).toMatchObject({ status: 'signedOut', user: null, authorization: {} })
    expect(resumed.network).not.toHaveBeenCalled()
    expectNoRedirects(resumed)
  })
})
