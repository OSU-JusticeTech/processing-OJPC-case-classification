import { PublicClientApplication } from '@azure/msal-browser'
import { clearDocumentCache } from '../pages/processing/documentCache.js'
import { clearSessionData } from '../state/sessionData.js'
import { discoverDevelopment, startDevelopmentSession, revokeDevelopmentSessions, DEV_EXPIRED, DEV_RESTRICTED } from './devAuth.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RESERVED_ID = /^(?:00000000-0000-0000-0000-000000000000|00000003-0000-0000-c000-000000000000)$/i
const validId = (value) => UUID.test(value || '') && !RESERVED_ID.test(value)
const RETURN_TO = 'ojpc.auth.return-to'
const LOGOUT_SEEN = 'ojpc.auth.logout-seen'
const SIGNED_OUT = 'ojpc.auth.signed-out'
export const LOGOUT_EVENT_KEY = 'ojpc.auth.logout'
const RESTRICTED = 'Access restricted. Use an OJPC or OSU organizational account with the required Microsoft API permission. Contact your administrator if access is denied.'
const EXPIRED = 'Your session has expired or Microsoft needs your approval. Sign in again to continue.'

export function safeReturnTo(path) {
  const allowed = ['/processing', '/stored', '/laws', '/upload', '/client-info', '/applications', '/download']
  return allowed.includes(path) ? path : '/processing'
}

export function serviceForPath(path) {
  return ['/upload', '/client-info', '/applications', '/download'].includes(path) ? 'submission' : 'processing'
}

export function readAuthConfig(env = import.meta.env, origin = window.location.origin) {
  const clientId = env.VITE_ENTRA_CLIENT_ID?.trim()
  const tenants = [env.VITE_OJPC_TENANT_ID?.trim().toLowerCase(), env.VITE_OSU_TENANT_ID?.trim().toLowerCase()]
  const scopes = { processing: env.VITE_PROCESSING_API_SCOPE?.trim(), submission: env.VITE_SUBMISSION_API_SCOPE?.trim() }
  const scopeIds = Object.values(scopes).map((scope) => /^api:\/\/([0-9a-f-]+)\/access_as_user$/i.exec(scope || '')?.[1])
  const fail = () => { throw new Error('Microsoft sign-in is not configured. Contact your project administrator.') }
  if (!validId(clientId) || tenants.some((tenant) => !validId(tenant)) || tenants[0] === tenants[1]
      || scopeIds.some((id) => !validId(id) || id.toLowerCase() === clientId.toLowerCase())
      || scopeIds[0]?.toLowerCase() === scopeIds[1]?.toLowerCase()) fail()
  function localOrSecure(url) {
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
  }
  let redirectUri, logoutUri, apiOrigin
  try {
    redirectUri = new URL(env.VITE_AUTH_REDIRECT_URI)
    logoutUri = new URL(env.VITE_AUTH_LOGOUT_URI)
    const apiUrl = new URL(env.VITE_API_URL || origin, origin)
    if (![redirectUri, logoutUri, apiUrl].every(localOrSecure)
        || redirectUri.origin !== origin || logoutUri.origin !== origin
        || redirectUri.pathname !== '/auth/callback' || logoutUri.pathname !== '/login'
        || [redirectUri, logoutUri, apiUrl].some((url) => url.username || url.password || url.search || url.hash)
        || apiUrl.pathname !== '/') fail()
    apiOrigin = apiUrl.origin
  } catch { fail() }
  return { clientId, tenants, scopes, redirectUri: redirectUri.href, logoutUri: logoutUri.href, apiOrigin }
}

function authError(message, code) {
  return Object.assign(new Error(message), { code })
}

// Injectable MSAL/network boundaries exercise real guards without a tenant or a
// production bypass. Passwords, ID tokens and Graph tokens are never API credentials.
export function createAuthClient({
  env = import.meta.env,
  browser = window,
  createMsal = (config) => new PublicClientApplication(config),
  fetcher = (...args) => fetch(...args),
  localDevelopment = import.meta.env.DEV && typeof __OJPC_LOCAL_DEV__ !== 'undefined' && __OJPC_LOCAL_DEV__,
} = {}) {
  let snapshot = { status: 'initializing', mode: 'entra', devProfiles: [], user: null, authError: null, isAuthenticating: false, epoch: 0, authorization: {} }
  let config, msal, account, initialization, refreshTimer
  let devSessions = {}
  let generation = 0
  const subscribers = new Set()
  const pending = new Set()
  const authorizing = new Map()
  const setSnapshot = (next) => {
    snapshot = { ...snapshot, ...next }
    subscribers.forEach((listener) => listener())
  }
  const storage = browser.sessionStorage
  const ensureCurrent = (version) => {
    if (version !== generation) throw authError('This session has ended. Sign in again.', 'session_ended')
  }
  function logoutMarker() {
    try { return browser.localStorage.getItem(LOGOUT_EVENT_KEY) || '' } catch { return '' }
  }
  function clearLocal(status = 'signedOut', message = null) {
    const expiredSessions = devSessions
    devSessions = {}
    const revocation = revokeDevelopmentSessions(expiredSessions, fetcher)
    generation += 1
    clearTimeout(refreshTimer)
    for (const controller of pending) controller.abort()
    pending.clear()
    authorizing.clear()
    clearSessionData()
    clearDocumentCache()
    storage.removeItem(RETURN_TO)
    storage.setItem(SIGNED_OUT, '1')
    setSnapshot({ status, user: null, authError: message, isAuthenticating: false, authorization: {}, epoch: generation })
    return revocation
  }
  function acceptAccount(next) {
    if (!next) {
      account = null
      setSnapshot({ status: 'signedOut', user: null, isAuthenticating: false })
      return
    }
    const tenant = next.tenantId?.toLowerCase()
    if (!config.tenants.includes(tenant) || !validId(next.localAccountId)) {
      account = next
      clearLocal('restricted', RESTRICTED)
      return
    }
    account = next
    msal.setActiveAccount(next)
    storage.removeItem(SIGNED_OUT)
    setSnapshot({ status: 'signedIn', user: { tid: tenant, oid: next.localAccountId.toLowerCase(), name: next.name || '', email: next.username || '' }, authError: null, isAuthenticating: false })
  }
  async function initialize() {
    if (initialization) return initialization
    initialization = (async () => {
      const version = generation
      try {
        const devProfiles = localDevelopment ? await discoverDevelopment(env, browser, fetcher) : null
        ensureCurrent(version)
        if (devProfiles) {
          config = { apiOrigin: browser.location.origin, scopes: { processing: 'local', submission: 'local' } }
          setSnapshot({ mode: 'dev', devProfiles, status: 'signedOut' })
          return
        }
        config = readAuthConfig(env, browser.location.origin)
        msal = createMsal({
          auth: { clientId: config.clientId, authority: 'https://login.microsoftonline.com/organizations', redirectUri: config.redirectUri, postLogoutRedirectUri: config.logoutUri, navigateToLoginRequestUrl: false },
          cache: { cacheLocation: 'sessionStorage' },
        })
        await msal.initialize()
        const result = await msal.handleRedirectPromise()
        ensureCurrent(version)
        const seenLogout = storage.getItem(LOGOUT_SEEN)
        const currentLogout = logoutMarker()
        if (seenLogout !== null && seenLogout !== currentLogout) {
          await msal.clearCache()
          clearLocal('signedOut', 'You were signed out in another tab. Sign in again to continue.')
          storage.setItem(LOGOUT_SEEN, currentLogout)
          return
        }
        storage.setItem(LOGOUT_SEEN, currentLogout)
        const accounts = msal.getAllAccounts()
        const restored = storage.getItem(SIGNED_OUT) ? null : (msal.getActiveAccount() || (accounts.length === 1 ? accounts[0] : null))
        acceptAccount(result?.account || restored)
      } catch (error) {
        if (version !== generation) { await msal?.clearCache(); return }
        const cancelled = ['user_cancelled', 'access_denied'].includes(error.errorCode)
        setSnapshot({ status: config ? 'signedOut' : 'configurationError', user: null, isAuthenticating: false,
          authError: config ? (cancelled ? 'Sign-in was cancelled. You can try again.' : 'Microsoft sign-in failed. Please try again or contact your administrator.') : error.message })
      }
    })()
    return initialization
  }
  async function login(returnTo = '/processing') {
    await initialize()
    if (!config || !msal || snapshot.isAuthenticating) return
    const target = safeReturnTo(returnTo)
    const service = serviceForPath(target)
    storage.setItem(LOGOUT_SEEN, logoutMarker())
    storage.setItem(RETURN_TO, target)
    storage.removeItem(SIGNED_OUT)
    setSnapshot({ isAuthenticating: true, authError: null })
    try {
      // One resource per request. Additional API consent is explicit, never an
      // automatic redirect from an error handler or route guard.
      await msal.loginRedirect({ scopes: [config.scopes[service]], prompt: 'select_account' })
    } catch (error) {
      setSnapshot({ isAuthenticating: false, authError: ['user_cancelled', 'access_denied'].includes(error.errorCode)
        ? 'Sign-in was cancelled. You can try again.' : 'Microsoft sign-in failed. Please try again or contact your administrator.' })
    }
  }
  async function loginDev(profile, returnTo = '/processing') {
    await initialize()
    if (snapshot.mode !== 'dev' || snapshot.status !== 'signedOut' || snapshot.isAuthenticating) return
    const version = generation
    setSnapshot({ isAuthenticating: true, authError: null })
    try {
      const result = await startDevelopmentSession(profile, fetcher, () => ensureCurrent(version))
      ensureCurrent(version)
      devSessions = result.sessions
      storage.setItem(RETURN_TO, safeReturnTo(returnTo))
      storage.removeItem(SIGNED_OUT)
      setSnapshot({ status: 'signedIn', user: result.user, isAuthenticating: false })
      const expiresAt = Math.min(...Object.values(devSessions).map((session) => session.expires_at))
      refreshTimer = setTimeout(() => { clearLocal('signedOut', DEV_EXPIRED) }, Math.max(0, expiresAt * 1000 - Date.now()))
    } catch (error) {
      if (version === generation) setSnapshot({ status: 'signedOut', user: null, isAuthenticating: false, authError: error.message })
    }
  }
  function returnTo() { return safeReturnTo(storage.getItem(RETURN_TO)) }
  function assertTarget(service, input) {
    if (!config?.scopes[service]) throw authError('Microsoft sign-in is not configured.', 'configuration')
    const url = new URL(input, browser.location.origin)
    const processing = url.pathname.startsWith('/api/processing/')
    if (url.origin !== config.apiOrigin || url.username || url.password
        || !url.pathname.startsWith('/api/') || processing !== (service === 'processing')) {
      throw authError('Refusing to send an access token to an unrelated endpoint.', 'invalid_target')
    }
  }
  async function token(service, version, forceRefresh = false) {
    if (snapshot.mode === 'dev') {
      if (snapshot.status !== 'signedIn' || !devSessions[service]) throw authError('Choose a synthetic profile to continue.', 'signed_out')
      if (Object.values(devSessions).some((session) => session.expires_at * 1000 <= Date.now())) {
        clearLocal('signedOut', DEV_EXPIRED)
        throw authError(DEV_EXPIRED, 'session_expired')
      }
      return devSessions[service].access_token
    }
    if (snapshot.status !== 'signedIn' || !account) throw authError('Sign in with Microsoft to continue.', 'signed_out')
    try {
      const result = await msal.acquireTokenSilent({ account, authority: `https://login.microsoftonline.com/${account.tenantId}`, scopes: [config.scopes[service]], forceRefresh })
      ensureCurrent(version)
      if (!result.accessToken || result.account?.tenantId?.toLowerCase() !== snapshot.user.tid
          || result.account?.localAccountId?.toLowerCase() !== snapshot.user.oid) throw new Error('Unexpected token account')
      // Recheck before token expiry. Failure clears both workflows, never starts
      // interactive navigation. MSAL handles refreshing the resource token.
      if (result.expiresOn instanceof Date) {
        clearTimeout(refreshTimer)
        const delay = Math.max(1000, result.expiresOn.getTime() - Date.now() - 30000)
        refreshTimer = setTimeout(() => { authorize(service, true).catch(() => {}) }, delay)
      }
      return result.accessToken
    } catch (error) {
      if (version !== generation) {
        await msal.clearCache()
        ensureCurrent(version)
      }
      clearLocal('signedOut', EXPIRED)
      throw authError(EXPIRED, 'session_expired')
    }
  }
  async function request(service, input, options = {}) {
    await initialize()
    assertTarget(service, input)
    const version = generation
    const { forceRefresh = false, ...fetchOptions } = options
    const accessToken = await token(service, version, forceRefresh)
    ensureCurrent(version)
    const controller = new AbortController()
    pending.add(controller)
    const headers = new Headers(options.headers)
    headers.set('Authorization', `Bearer ${accessToken}`)
    const abort = () => controller.abort()
    options.signal?.addEventListener('abort', abort, { once: true })
    if (options.signal?.aborted) controller.abort()
    try {
      const response = await fetcher(input, { ...fetchOptions, headers, signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error' })
      ensureCurrent(version)
      if (response.status === 401 || response.status === 403) {
        const denied = response.status === 403
        const message = snapshot.mode === 'dev' ? (denied ? DEV_RESTRICTED : DEV_EXPIRED) : (denied ? RESTRICTED : EXPIRED)
        clearLocal(denied ? 'restricted' : 'signedOut', message)
        throw authError(message, denied ? 'access_restricted' : 'session_expired')
      }
      // Body reads can finish after logout even when fetch already resolved.
      return new Proxy(response, { get(target, property) {
        const value = Reflect.get(target, property, target)
        if (['json', 'blob', 'text', 'arrayBuffer', 'formData'].includes(property)) return async (...args) => {
          ensureCurrent(version)
          const body = await value.apply(target, args)
          ensureCurrent(version)
          return body
        }
        return typeof value === 'function' ? value.bind(target) : value
      } })
    } finally {
      pending.delete(controller)
      options.signal?.removeEventListener('abort', abort)
    }
  }
  async function authorize(service, refresh = false) {
    if (authorizing.has(service)) return authorizing.get(service)
    const version = generation
    const operation = (async () => {
      try {
        if (refresh && snapshot.authorization[service] !== 'approved') setSnapshot({ authorization: { ...snapshot.authorization, [service]: 'checking' } })
        const prefix = service === 'processing' ? '/api/processing' : '/api'
        const baseUrl = snapshot.mode === 'dev' ? '' : env.VITE_API_URL || ''
        const response = await request(service, `${baseUrl}${prefix}/auth/me`, { forceRefresh: refresh })
        if (!response.ok) throw new Error('The application service is unavailable. Try again.')
        const identity = await response.json()
        ensureCurrent(version)
        if (identity.tid?.toLowerCase() !== snapshot.user?.tid || identity.oid?.toLowerCase() !== snapshot.user?.oid) {
          const message = snapshot.mode === 'dev' ? DEV_RESTRICTED : RESTRICTED
          clearLocal('restricted', message)
          throw authError(message, 'access_restricted')
        }
        setSnapshot({ authorization: { ...snapshot.authorization, [service]: 'approved' }, authError: null })
      } catch (error) {
        if (version === generation) setSnapshot({ authorization: { ...snapshot.authorization, [service]: 'error' }, authError: 'The application service is unavailable. Try again.' })
        throw error
      } finally { if (version === generation) authorizing.delete(service) }
    })()
    authorizing.set(service, operation)
    return operation
  }
  async function localLogout() {
    const revocation = clearLocal()
    account = null
    await msal?.clearCache()
    await revocation
  }
  async function logout() {
    const previous = account
    const revocation = clearLocal()
    account = null
    // Only an opaque notification is shared; no tokens or client data.
    try { browser.localStorage.setItem(LOGOUT_EVENT_KEY, `${Date.now()}-${Math.random()}`) } catch { /* storage may be disabled */ }
    if (snapshot.mode === 'dev') { await revocation; return }
    try {
      if (msal) {
        await msal.clearCache()
        await msal.logoutRedirect({ account: previous, postLogoutRedirectUri: config.logoutUri })
      }
    } catch {
      await msal?.clearCache()
      setSnapshot({ authError: 'You are signed out of this app. Microsoft sign-out could not finish; close the browser if using a shared device.' })
    }
  }
  function listen() {
    const onStorage = (event) => { if (event.key === LOGOUT_EVENT_KEY && event.newValue) localLogout().catch(() => {}) }
    const onPageShow = (event) => { if (event.persisted) localLogout().catch(() => {}) }
    browser.addEventListener('storage', onStorage)
    browser.addEventListener('pageshow', onPageShow)
    return () => { browser.removeEventListener('storage', onStorage); browser.removeEventListener('pageshow', onPageShow) }
  }
  return { initialize, login, loginDev, logout, authorize, request, returnTo, listen, getSnapshot: () => snapshot,
    subscribe: (listener) => { subscribers.add(listener); return () => subscribers.delete(listener) } }
}

export const authClient = createAuthClient()
export const authorizedFetch = (...args) => authClient.request(...args)
