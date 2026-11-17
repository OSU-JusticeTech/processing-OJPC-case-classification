import { createAuthClient } from '../src/api/auth.js'

export const DEV_PROFILES = [
  { id: 'osu-developer', name: 'Synthetic OSU Developer', tid: '22222222-2222-4222-8222-222222222222', oid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
  { id: 'ojpc-staff', name: 'Synthetic OJPC Staff', tid: '11111111-1111-4111-8111-111111111111', oid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
]
export const discovery = { mode: 'dev', profiles: DEV_PROFILES.map(({ id, name }) => ({ id, name })) }
export const json = (body, status = 200) => ({ status, ok: status >= 200 && status < 300, json: async () => body })
function storage() {
  const values = new Map()
  return { values, getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) }
}
export function devFixture({ env = { DEV: true }, origin = 'http://localhost:5173', override, localDevelopment = true } = {}) {
  const events = new EventTarget()
  const browser = { location: new URL(origin), sessionStorage: storage(), localStorage: storage(),
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events) }
  const sessions = new Map()
  const msal = { initialize: vi.fn().mockResolvedValue(), handleRedirectPromise: vi.fn().mockResolvedValue(null),
    getAllAccounts: () => [], getActiveAccount: () => null, clearCache: vi.fn().mockResolvedValue(), logoutRedirect: vi.fn().mockResolvedValue() }
  const createMsal = vi.fn(() => msal)
  const network = vi.fn(async (input, options = {}) => {
    const replacement = await override?.(input, options)
    if (replacement !== undefined) return replacement
    if (input.endsWith('/auth/dev')) return json(discovery)
    const service = input.startsWith('/api/processing/') ? 'processing' : 'submission'
    if (input.endsWith('/dev/login')) {
      const profile = DEV_PROFILES.find(({ id }) => id === JSON.parse(options.body).profile)
      const user = { tid: profile.tid, oid: profile.oid, name: profile.name, email: `${profile.id}@example.invalid`, roles: [profile.id],
        permissions: ['processing:read', 'processing:write', 'rules:read', 'submission:upload', 'submission:pdf', ...(profile.id === 'osu-developer' ? ['rules:write'] : [])] }
      const session = { access_token: `opaque-${service}-${profile.id}`, expires_at: Math.floor(Date.now() / 1000) + 900, user }
      sessions.set(session.access_token, session)
      return json(session)
    }
    const token = new Headers(options.headers).get('Authorization')?.slice(7)
    if (input.endsWith('/auth/me')) return json(sessions.get(token)?.user || {}, sessions.has(token) ? 200 : 401)
    if (input.endsWith('/dev/logout')) { sessions.delete(token); return json(null, 204) }
    return json({ synthetic: true })
  })
  return { client: createAuthClient({ env, browser, createMsal, fetcher: network, localDevelopment }), env, browser, network, createMsal, sessions }
}
