import { createAuthClient } from '../src/api/auth.js'

export const OJPC_TENANT = '11111111-1111-4111-8111-111111111111'
export const OSU_TENANT = '22222222-2222-4222-8222-222222222222'
export const USER_ID = '33333333-3333-4333-8333-333333333333'
export const CLIENT_ID = '44444444-4444-4444-8444-444444444444'
export const PROCESSING_ID = '55555555-5555-4555-8555-555555555555'
export const SUBMISSION_ID = '66666666-6666-4666-8666-666666666666'
export const authEnv = {
  VITE_ENTRA_CLIENT_ID: CLIENT_ID,
  VITE_PROCESSING_API_SCOPE: `api://${PROCESSING_ID}/access_as_user`,
  VITE_SUBMISSION_API_SCOPE: `api://${SUBMISSION_ID}/access_as_user`,
  VITE_AUTH_REDIRECT_URI: `${window.location.origin}/auth/callback`,
  VITE_AUTH_LOGOUT_URI: `${window.location.origin}/login`,
}

export function syntheticAccount(tenantId = OJPC_TENANT, oid = USER_ID) {
  return { tenantId, localAccountId: oid, homeAccountId: `${oid}.${tenantId}`, idTokenClaims: { tid: tenantId, oid },
    username: tenantId === OJPC_TENANT ? 'synthetic@ohiojpc.org' : 'synthetic@osu.edu', name: 'Synthetic User' }
}

export function testStorage() {
  const values = new Map()
  return { get length() { return values.size }, key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null, clear: () => values.clear(),
    setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) }
}

export function testBrowser() {
  const events = new EventTarget()
  return { location: window.location, sessionStorage: testStorage(), localStorage: testStorage(),
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events) }
}

export function testAuth({ account = syntheticAccount(), accounts, activeAccount = account,
  browser = testBrowser(), env = authEnv, fetcher, msalOptions = {}, disclaimerAccepted = true } = {}) {
  let active = activeAccount
  // Most tests are about what happens after the disclaimer.
  if (disclaimerAccepted && activeAccount) browser.sessionStorage.setItem('ojpc.auth.disclaimer', activeAccount.homeAccountId || activeAccount.localAccountId)
  let cachedAccounts = accounts ?? (account ? [account] : [])
  const msal = {
    initialize: vi.fn().mockResolvedValue(), handleRedirectPromise: vi.fn().mockResolvedValue(null),
    getActiveAccount: vi.fn(() => active), getAllAccounts: vi.fn(() => [...cachedAccounts]),
    setActiveAccount: vi.fn((next) => { active = next }), loginRedirect: vi.fn().mockResolvedValue(),
    acquireTokenRedirect: vi.fn().mockResolvedValue(),
    logoutRedirect: vi.fn().mockResolvedValue(), clearCache: vi.fn(async () => { active = null; cachedAccounts = [] }),
    acquireTokenSilent: vi.fn(async ({ scopes, account: requested = active }) => ({ account: requested, accessToken: `access:${scopes[0]}`, idToken: 'never-send-this-id-token' })),
    ...msalOptions,
  }
  const network = fetcher || vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ tid: active?.tenantId, oid: active?.idTokenClaims?.oid || USER_ID }) }))
  const createMsal = vi.fn(() => msal)
  return { client: createAuthClient({ env, browser, createMsal, fetcher: network }), msal, browser, network, createMsal }
}
