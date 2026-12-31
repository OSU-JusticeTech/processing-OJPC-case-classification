// This protocol is available only through the localhost development proxy.
// Tokens stay in the auth client's memory; the proxy credential is never JS data.
const SERVICES = ['processing', 'submission']
// One synthetic profile per role. Roles mirror processing/src/api/dev_auth.py.
const PROFILES = [
  { id: 'osu-developer', role: 'admin', name: 'Synthetic OSU Developer', tid: '22222222-2222-4222-8222-222222222222', oid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
  { id: 'ojpc-staff', role: 'staff', name: 'Synthetic OJPC Staff', tid: '11111111-1111-4111-8111-111111111111', oid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
  { id: 'ojpc-attorney', role: 'attorney', name: 'Synthetic OJPC Attorney', tid: '11111111-1111-4111-8111-111111111111', oid: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' },
  { id: 'ojpc-rule-editor', role: 'rule_editor', name: 'Synthetic OJPC Rule Editor', tid: '11111111-1111-4111-8111-111111111111', oid: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' },
]
export const DEV_CONFIGURATION_ERROR = 'Local service configuration error. Start both APIs with npm run dev:local, then reload. Developer login requires both services in local development mode.'
export const DEV_EXPIRED = 'Your local developer session has expired. Continue in Developer Mode to sign in again.'
export const DEV_RESTRICTED = 'Access restricted. This synthetic profile does not have permission for that operation.'
export const devEndpoint = (service, action = '') => `${service === 'processing' ? '/api/processing' : '/api'}/auth/dev${action}`
const transport = { credentials: 'omit', cache: 'no-store', redirect: 'error' }

export async function discoverDevelopment(env, browser, fetcher) {
  // The compile-time guard is false in production, even if discovery endpoints
  // or injected runtime configuration claim that developer mode is available.
  if (!import.meta.env.DEV || env.DEV !== true || browser.location.origin !== 'http://localhost:5173') return null
  try {
    const responses = await Promise.all(SERVICES.map((service) => fetcher(devEndpoint(service), transport)))
    if (responses.every((response) => response.status === 404)) return null
    if (!responses.every((response) => response.status === 200)) throw new Error()
    const configurations = await Promise.all(responses.map((response) => response.json()))
    for (const configuration of configurations) {
      if (configuration.mode !== 'dev' || !Array.isArray(configuration.profiles)
          || configuration.profiles.length !== PROFILES.length
          || !PROFILES.every((expected) => configuration.profiles.some((profile) => profile.id === expected.id && profile.name === expected.name))) throw new Error()
    }
    return PROFILES.map(({ id, name, role }) => ({ id, name, role }))
  } catch { throw new Error(DEV_CONFIGURATION_ERROR) }
}

export async function revokeDevelopmentSessions(sessions, fetcher) {
  await Promise.allSettled(Object.entries(sessions).map(([service, session]) => Promise.resolve().then(() => fetcher(devEndpoint(service, '/logout'), {
    ...transport, method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` },
  }))))
}

export async function startDevelopmentSession(profileId, fetcher, ensureCurrent) {
  const profile = PROFILES.find(({ id }) => id === profileId)
  if (!profile) throw new Error('Unknown local development profile.')
  const sessions = {}
  try {
    const results = await Promise.allSettled(SERVICES.map(async (service) => {
      const response = await fetcher(devEndpoint(service, '/login'), {
        ...transport, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profile: profileId }),
      })
      if (!response.ok) throw new Error('Developer login failed. Check that both local services are running, then try again.')
      const session = await response.json()
      // Retain even an invalid response's token long enough to revoke it on
      // rollback. Never expose a half-established session to React or an API.
      if (typeof session.access_token === 'string' && session.access_token && !/[\s\r\n]/.test(session.access_token)) sessions[service] = session
      const user = session.user
      if (!sessions[service] || !Number.isFinite(session.expires_at) || session.expires_at * 1000 <= Date.now()
          || session.expires_at * 1000 > Date.now() + 16 * 60 * 1000
          || user?.tid !== profile.tid || user?.oid !== profile.oid
          || typeof user.email !== 'string' || !user.email.endsWith('@example.invalid')
          || !Array.isArray(user.roles) || user.roles.length !== 1 || user.roles[0] !== profile.role
          || !Array.isArray(user.permissions) || !user.permissions.every((permission) => typeof permission === 'string')) {
        throw new Error('The local services returned an unexpected synthetic identity or session. Restart both services and try again.')
      }
    }))
    ensureCurrent()
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
    if (sessions.processing.access_token === sessions.submission.access_token) throw new Error('Local services must issue separate session tokens.')
    // Check both receiving APIs before exposing the combined login. Route
    // guards also retain their independent /me check on every workflow.
    await Promise.all(SERVICES.map(async (service) => {
      ensureCurrent()
      const endpoint = service === 'processing' ? '/api/processing/auth/me' : '/api/auth/me'
      const response = await fetcher(endpoint, { ...transport, headers: { Authorization: `Bearer ${sessions[service].access_token}` } })
      ensureCurrent()
      if (!response.ok) throw new Error('A local service denied the synthetic session. Restart both services and try again.')
      const identity = await response.json()
      ensureCurrent()
      if (identity.tid !== profile.tid || identity.oid !== profile.oid) throw new Error('The local services returned different synthetic identities.')
    }))
    ensureCurrent()
    // Processing holds the rules and results that roles differ on, so its
    // answer is the one the screens go by, as it is after a Microsoft sign-in.
    return { sessions, user: sessions.processing.user }
  } catch (error) {
    await revokeDevelopmentSessions(sessions, fetcher)
    throw error
  }
}
