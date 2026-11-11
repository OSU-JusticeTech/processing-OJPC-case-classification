import { createAuthClient } from '../src/api/auth.js'

export const OJPC_TENANT = '11111111-1111-4111-8111-111111111111'
export const OSU_TENANT = '22222222-2222-4222-8222-222222222222'
export const USER_ID = '33333333-3333-4333-8333-333333333333'
export const CLIENT_ID = '44444444-4444-4444-8444-444444444444'
export const PROCESSING_ID = '55555555-5555-4555-8555-555555555555'
export const SUBMISSION_ID = '66666666-6666-4666-8666-666666666666'
export const authEnv = {
  VITE_ENTRA_CLIENT_ID: CLIENT_ID,
  VITE_OJPC_TENANT_ID: OJPC_TENANT,
  VITE_OSU_TENANT_ID: OSU_TENANT,
  VITE_PROCESSING_API_SCOPE: `api://${PROCESSING_ID}/access_as_user`,
  VITE_SUBMISSION_API_SCOPE: `api://${SUBMISSION_ID}/access_as_user`,
  VITE_AUTH_REDIRECT_URI: `${window.location.origin}/auth/callback`,
  VITE_AUTH_LOGOUT_URI: `${window.location.origin}/login`,
}

export function syntheticAccount(tenantId = OJPC_TENANT) {
  return { tenantId, localAccountId: USER_ID, homeAccountId: `${USER_ID}.${tenantId}`,
    username: tenantId === OJPC_TENANT ? 'synthetic@ohiojpc.org' : 'synthetic@osu.edu', name: 'Synthetic User' }
}

function storage() {
  const values = new Map()
  return { getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) }
}

export function testAuth({ account = syntheticAccount(), env = authEnv, fetcher, msalOptions = {} } = {}) {
  const events = new EventTarget()
  const browser = { location: window.location, sessionStorage: storage(), localStorage: storage(),
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events) }
  const msal = {
    initialize: vi.fn().mockResolvedValue(), handleRedirectPromise: vi.fn().mockResolvedValue(null),
    getActiveAccount: vi.fn(() => account), getAllAccounts: vi.fn(() => account ? [account] : []),
    setActiveAccount: vi.fn(), loginRedirect: vi.fn().mockResolvedValue(),
    logoutRedirect: vi.fn().mockResolvedValue(), clearCache: vi.fn().mockResolvedValue(),
    acquireTokenSilent: vi.fn(async ({ scopes }) => ({ account, accessToken: `access:${scopes[0]}`, idToken: 'never-send-this-id-token' })),
    ...msalOptions,
  }
  const network = fetcher || vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ tid: account?.tenantId, oid: account?.localAccountId }) }))
  const createMsal = vi.fn(() => msal)
  return { client: createAuthClient({ env, browser, createMsal, fetcher: network }), msal, browser, network, createMsal }
}
