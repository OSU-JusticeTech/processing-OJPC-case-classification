import { PublicClientApplication } from '@azure/msal-browser'
import { apiBaseUrls } from './baseUrls.js'
import { classifyMicrosoftError } from './microsoftErrors.js'
import { clearDocumentCache } from '../pages/processing/documentCache.js'
import { clearSessionData } from '../state/sessionData.js'
import { discoverDevelopment, startDevelopmentSession, revokeDevelopmentSessions, DEV_EXPIRED, DEV_RESTRICTED } from './devAuth.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RESERVED_ID = /^(?:00000000-0000-0000-0000-000000000000|00000003-0000-0000-c000-000000000000)$/i
const validId = (value) => UUID.test(value || '') && !RESERVED_ID.test(value)
const lowerId = (value) => typeof value === 'string' ? value.toLowerCase() : null
const RETURN_TO = 'ojpc.auth.return-to'
const LOGOUT_SEEN = 'ojpc.auth.logout-seen'
const SIGNED_OUT = 'ojpc.auth.signed-out'
const CONSENT_REQUEST = 'ojpc.auth.consent-request'
// Which account accepted the disclaimer in this tab. Asked again at each sign-in.
const DISCLAIMER = 'ojpc.auth.disclaimer'
const interactiveKinds = ['provision', 'consent', 'interaction']
export const LOGOUT_EVENT_KEY = 'ojpc.auth.logout'
const RESTRICTED = 'Access restricted. You are signed in to Microsoft, but this application has not granted access. Contact a project administrator to ask for a role, or to check the API permission.'
const EXPIRED = 'Your session has expired or Microsoft needs your approval. Sign in again to continue.'

export function safeReturnTo(path) {
  const allowed = ['/processing', '/stored', '/laws', '/dashboard', '/upload', '/client-info', '/applications', '/download']
  return allowed.includes(path) ? path : '/processing'
}

export function readAuthConfig(env = import.meta.env, origin = window.location.origin) {
  const clientId = env.VITE_ENTRA_CLIENT_ID?.trim()
  const scopes = { processing: env.VITE_PROCESSING_API_SCOPE?.trim(), submission: env.VITE_SUBMISSION_API_SCOPE?.trim() }
  const scopeIds = Object.values(scopes).map((scope) => /^api:\/\/([0-9a-f-]+)\/access_as_user$/i.exec(scope || '')?.[1])
  const fail = () => { throw new Error('Microsoft sign-in is not configured. Contact your project administrator.') }
  if (!validId(clientId)
      || scopeIds.some((id) => !validId(id) || id.toLowerCase() === clientId.toLowerCase())
      || scopeIds[0]?.toLowerCase() === scopeIds[1]?.toLowerCase()) fail()
  // Optional. Signs everyone in through one directory, so that directory's
  // administrator assigns every role, including to invited guests.
  const tenantId = env.VITE_ENTRA_TENANT_ID?.trim() || null
  if (tenantId && !validId(tenantId)) fail()
  if (origin === 'http://127.0.0.1:5173'
      && env.VITE_AUTH_REDIRECT_URI === 'http://localhost:5173/auth/callback'
      && env.VITE_AUTH_LOGOUT_URI === 'http://localhost:5173/login') {
    throw new Error('Open http://localhost:5173/login to sign in. Microsoft sign-in is configured for localhost and this page was opened using 127.0.0.1.')
  }
  function localOrSecure(url) {
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
  }
  let redirectUri, logoutUri, apiOrigins
  try {
    redirectUri = new URL(env.VITE_AUTH_REDIRECT_URI)
    logoutUri = new URL(env.VITE_AUTH_LOGOUT_URI)
    const baseUrls = apiBaseUrls(env)
    const processingUrl = new URL(baseUrls.processing || origin, origin)
    const submissionUrl = new URL(baseUrls.submission || origin, origin)
    if (![redirectUri, logoutUri, processingUrl, submissionUrl].every(localOrSecure)
        || redirectUri.origin !== origin || logoutUri.origin !== origin
        || redirectUri.pathname !== '/auth/callback' || logoutUri.pathname !== '/login'
        || [redirectUri, logoutUri, processingUrl, submissionUrl].some((url) => url.username || url.password || url.search || url.hash)
        || processingUrl.pathname !== '/' || submissionUrl.pathname !== '/') fail()
    apiOrigins = { processing: processingUrl.origin, submission: submissionUrl.origin }
  } catch { fail() }
  return { clientId, tenantId, scopes, redirectUri: redirectUri.href, logoutUri: logoutUri.href, apiOrigins }
}

function authError(message, code) {
  return Object.assign(new Error(message), { code })
}

function signInError(error) {
  const { kind, reference } = classifyMicrosoftError(error)
  const messages = {
    cancelled: 'Sign-in was cancelled. You can try again.',
    denied: 'Microsoft denied the sign-in request. Contact your organization if you need access.',
    admin: 'Your organization requires an administrator to approve Microsoft sign-in to OJPC.',
    consent: 'Microsoft requires consent to sign in to OJPC. Try again or contact your administrator.',
  }
  return [messages[kind] || 'Microsoft sign-in failed. Please try again or contact your administrator.', reference].filter(Boolean).join(' ')
}

const accountKey = (account) => account?.homeAccountId || account?.localAccountId

// Injectable MSAL/network boundaries exercise real guards without a tenant or a
// production bypass. Passwords, ID tokens and Graph tokens are never API credentials.
export function createAuthClient({
  env = import.meta.env,
  browser = window,
  createMsal = (config) => new PublicClientApplication(config),
  fetcher = (...args) => fetch(...args),
  localDevelopment = import.meta.env.DEV && typeof __OJPC_LOCAL_DEV__ !== 'undefined' && __OJPC_LOCAL_DEV__,
} = {}) {
  let snapshot = { status: 'initializing', mode: 'entra', devProfiles: [], user: null, authError: null, isAuthenticating: false, epoch: 0, authorization: {}, restrictedService: null, consentService: null, consentKind: null, disclaimerAccepted: false }
  let config, msal, account, initialization, refreshTimer
  let interactionClaims
  let devSessions = {}
  let generation = 0
  let authenticationGeneration = 0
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
  function clearLocal(status = 'signedOut', message = null, { keepIdentity = false, service = null, consentKind = null } = {}) {
    const user = keepIdentity && snapshot.mode === 'entra' ? snapshot.user : null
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
    interactionClaims = undefined
    storage.removeItem(CONSENT_REQUEST)
    if (!user) {
      authenticationGeneration += 1
      storage.removeItem(RETURN_TO)
      storage.removeItem(DISCLAIMER)
      storage.setItem(SIGNED_OUT, '1')
    }
    setSnapshot({ ...(user ? {} : { disclaimerAccepted: false }), status, user, authError: message, isAuthenticating: false, authorization: {}, epoch: generation,
      restrictedService: status === 'restricted' ? service : null, consentService: status === 'interactionRequired' ? service : null, consentKind })
    return revocation
  }
  function acceptAccount(next) {
    if (!next) {
      account = null
      setSnapshot({ status: 'signedOut', user: null, isAuthenticating: false })
      return
    }
    const tenant = lowerId(next.tenantId)
    if (!validId(tenant) || !(next.homeAccountId || next.localAccountId)) {
      account = next
      clearLocal('signedOut', 'Microsoft did not return a usable account identity. Sign in again or contact your administrator.')
      return
    }
    account = next
    msal.setActiveAccount(next)
    storage.removeItem(SIGNED_OUT)
    // MSAL localAccountId may be a consumer ID or pairwise sub. It is not
    // necessarily oid. Only an explicit oid claim can be an identity hint;
    // the receiving API supplies the authoritative identity and authorization.
    const oid = lowerId(next.idTokenClaims?.oid)
    setSnapshot({ status: 'signedIn', user: { tid: tenant, oid: validId(oid) ? oid : null, name: next.name || '', email: next.username || '' },
      authError: null, isAuthenticating: false, restrictedService: null, consentService: null, consentKind: null,
      disclaimerAccepted: storage.getItem(DISCLAIMER) === accountKey(next) })
  }
  function acceptDisclaimer() {
    if (snapshot.status !== 'signedIn') return
    // Developer sessions end on reload, so only a Microsoft account is remembered.
    if (account) storage.setItem(DISCLAIMER, accountKey(account))
    setSnapshot({ disclaimerAccepted: true })
  }

  function apiInteractionError(service, error, previousKind, hadClaims = false) {
    const { kind, reference } = classifyMicrosoftError(error)
    const api = service === 'processing' ? 'Processing API' : 'Submission API'
    const messages = {
      provision: `Microsoft could not find the ${api} in your directory. Set up this API or ask your directory administrator to provision it.`,
      admin: `Your directory requires an administrator to approve the ${api}. Check API access again after approval.`,
      consent: `Microsoft needs your consent for the ${api}. Continue with Microsoft to review the permission.`,
      interaction: `Microsoft requires an additional sign-in step for the ${api}. Continue with Microsoft to complete it.`,
      cancelled: `Microsoft approval was cancelled. You can retry access to the ${api} or sign out.`,
      denied: `Microsoft denied the permission request for the ${api}. Contact your directory administrator if you need access.`,
      unknown: `Microsoft could not complete the token request for the ${api}. Check API access again or contact your administrator.`,
    }
    const needsFreshClaims = hadClaims && !error?.claims && ['cancelled', 'interaction'].includes(kind)
    const instruction = needsFreshClaims
      ? `${kind === 'cancelled' ? 'Microsoft verification was cancelled.' : 'Microsoft requires fresh verification.'} Check API access again for the ${api}.`
      : messages[kind]
    const message = [instruction, reference].filter(Boolean).join(' ')
    let consentKind = kind === 'cancelled' ? previousKind || 'interaction' : kind
    if (needsFreshClaims) consentKind = 'retry'
    clearLocal('interactionRequired', message, { keepIdentity: true, service, consentKind })
    // Conditional Access challenges belong only to the next interaction in this tab.
    if (interactiveKinds.includes(consentKind) && typeof error?.claims === 'string') interactionClaims = error.claims
    return authError(message, 'interaction_required')
  }

  // MSAL owns OAuth state and token verification. This one-shot tab-local record
  // only identifies the API interaction to resume. A route still requires /auth/me.
  function finishConsentRedirect(storedRequest, result, error) {
    let request
    try { request = JSON.parse(storedRequest) } catch { /* Discard damaged tab state below. */ }
    if (!['processing', 'submission'].includes(request?.service) || !interactiveKinds.includes(request.kind)
        || !validId(request.tenant) || !request.accountKey) {
      clearLocal('signedOut', 'The API consent request could not be restored. Sign in again.')
      return
    }
    const matches = (candidate) => accountKey(candidate) === request.accountKey && lowerId(candidate?.tenantId) === request.tenant
    const returning = result ? result.account : msal.getAllAccounts().find(matches)
    if (!matches(returning)) {
      clearLocal('signedOut', 'The Microsoft account that requested API consent is unavailable. Sign in again to continue.')
      return
    }
    acceptAccount(returning)
    if (error || !result) apiInteractionError(request.service, error || { errorCode: 'user_cancelled' }, request.kind, request.hadClaims)
  }
  async function initialize() {
    if (initialization) return initialization
    initialization = (async () => {
      const version = generation
      try {
        const devProfiles = localDevelopment ? await discoverDevelopment(env, browser, fetcher) : null
        ensureCurrent(version)
        if (devProfiles) {
          config = { apiOrigins: { processing: browser.location.origin, submission: browser.location.origin }, scopes: { processing: 'local', submission: 'local' } }
          setSnapshot({ mode: 'dev', devProfiles, status: 'signedOut' })
          return
        }
        config = readAuthConfig(env, browser.location.origin)
        msal = createMsal({
          auth: { clientId: config.clientId, authority: `https://login.microsoftonline.com/${config.tenantId || 'common'}`, redirectUri: config.redirectUri, postLogoutRedirectUri: config.logoutUri },
          cache: { cacheLocation: 'sessionStorage' },
        })
        await msal.initialize()
        let result, redirectError
        try { result = await msal.handleRedirectPromise({ navigateToLoginRequestUrl: false }) }
        catch (error) { redirectError = error }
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
        const pendingConsent = storage.getItem(CONSENT_REQUEST)
        storage.removeItem(CONSENT_REQUEST)
        if (storage.getItem(SIGNED_OUT)) {
          acceptAccount(null)
          return
        }
        if (pendingConsent) {
          finishConsentRedirect(pendingConsent, result, redirectError)
          return
        }
        if (redirectError) throw redirectError
        const accounts = msal.getAllAccounts()
        const restored = msal.getActiveAccount() || (accounts.length === 1 ? accounts[0] : null)
        acceptAccount(result?.account || restored)
      } catch (error) {
        if (version !== generation) { await msal?.clearCache(); return }
        setSnapshot({ status: config ? 'signedOut' : 'configurationError', user: null, isAuthenticating: false,
          authError: config ? signInError(error) : error.message })
      }
    })()
    return initialization
  }
  async function login(returnTo = '/processing') {
    await initialize()
    if (!config || !msal || snapshot.isAuthenticating) return
    const target = safeReturnTo(returnTo)
    const version = generation
    storage.removeItem(CONSENT_REQUEST)
    storage.removeItem(DISCLAIMER)
    storage.setItem(LOGOUT_SEEN, logoutMarker())
    storage.setItem(RETURN_TO, target)
    storage.removeItem(SIGNED_OUT)
    setSnapshot({ isAuthenticating: true, authError: null })
    try {
      await msal.loginRedirect({ scopes: ['openid', 'profile'], prompt: 'select_account' })
    } catch (error) {
      if (version === generation) setSnapshot({ isAuthenticating: false, authError: signInError(error) })
    }
  }
  async function continueWithMicrosoft(returnTo = '/processing') {
    await initialize()
    const { consentService: service, consentKind: kind } = snapshot
    if (snapshot.status !== 'interactionRequired' || !interactiveKinds.includes(kind) || !account || !msal || snapshot.isAuthenticating) return
    const version = generation
    storage.setItem(LOGOUT_SEEN, logoutMarker())
    storage.setItem(RETURN_TO, safeReturnTo(returnTo))
    storage.removeItem(SIGNED_OUT)
    setSnapshot({ isAuthenticating: true, authError: null })
    try {
      storage.setItem(CONSENT_REQUEST, JSON.stringify({ service, kind, tenant: snapshot.user.tid, accountKey: accountKey(account), hadClaims: Boolean(interactionClaims) }))
      const scope = config.scopes[service]
      const provision = kind === 'provision'
      await msal.acquireTokenRedirect({
        account, authority: `https://login.microsoftonline.com/${snapshot.user.tid}`,
        scopes: [provision ? scope.replace(/\/access_as_user$/i, '/.default') : scope],
        ...(provision ? { prompt: 'consent' } : {}),
        ...(interactionClaims ? { claims: interactionClaims } : {}),
      })
    } catch (error) {
      if (version === generation) apiInteractionError(service, error, kind, Boolean(interactionClaims))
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
    if (url.origin !== config.apiOrigins[service] || url.username || url.password
        || !url.pathname.startsWith('/api/') || processing !== (service === 'processing')) {
      throw authError('Refusing to send an access token to an unrelated endpoint.', 'invalid_target')
    }
  }
  async function token(service, version, forceRefresh = false) {
    if (snapshot.mode === 'dev') {
      if (snapshot.status !== 'signedIn' || !devSessions[service]) throw authError('Continue in Developer Mode to sign in.', 'signed_out')
      if (Object.values(devSessions).some((session) => session.expires_at * 1000 <= Date.now())) {
        clearLocal('signedOut', DEV_EXPIRED)
        throw authError(DEV_EXPIRED, 'session_expired')
      }
      return devSessions[service].access_token
    }
    if (!['signedIn', 'restricted', 'interactionRequired'].includes(snapshot.status) || !account) throw authError('Sign in with Microsoft to continue.', 'signed_out')
    const authenticationVersion = authenticationGeneration
    try {
      const result = await msal.acquireTokenSilent({ account, authority: `https://login.microsoftonline.com/${account.tenantId}`, scopes: [config.scopes[service]], forceRefresh })
      ensureCurrent(version)
      const tokenOid = lowerId(result.account?.idTokenClaims?.oid)
      if (!result.accessToken || lowerId(result.account?.tenantId) !== snapshot.user.tid
          || accountKey(result.account) !== accountKey(account)
          || (tokenOid && snapshot.user.oid && tokenOid !== snapshot.user.oid)) throw authError(EXPIRED, 'session_expired')
      // Recheck before token expiry. Failure clears both workflows, never starts
      // interactive navigation. MSAL handles refreshing the resource token.
      if (result.expiresOn instanceof Date && snapshot.status === 'signedIn') {
        clearTimeout(refreshTimer)
        const delay = Math.max(1000, result.expiresOn.getTime() - Date.now() - 30000)
        refreshTimer = setTimeout(() => { authorize(service, true).catch(() => {}) }, delay)
      }
      return result.accessToken
    } catch (error) {
      if (version !== generation) {
        // A denied API clears protected data while preserving Microsoft sign-in.
        // Only a real sign-out may purge a late token acquisition from MSAL.
        if (authenticationVersion !== authenticationGeneration) await msal.clearCache()
        ensureCurrent(version)
      }
      if (error?.code === 'session_expired') {
        clearLocal('signedOut', EXPIRED)
        throw error
      }
      throw apiInteractionError(service, error)
    }
  }
  async function request(service, input, options = {}) {
    await initialize()
    assertTarget(service, input)
    const url = new URL(input, browser.location.origin)
    const prefix = service === 'processing' ? '/api/processing' : '/api'
    const identityRequest = url.pathname === `${prefix}/auth/identity` && !url.search && !url.hash && (!options.method || options.method === 'GET')
    const accessCheck = url.pathname === `${prefix}/auth/me` && !url.search && !url.hash && (!options.method || options.method === 'GET')
    if (snapshot.mode === 'entra' && ['restricted', 'interactionRequired'].includes(snapshot.status) && !identityRequest && !accessCheck) {
      throw authError(RESTRICTED, 'access_restricted')
    }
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
      // One refused action, such as an override without the attorney role. The
      // account still has access, so its session and drafts are kept.
      const permissionDenied = response.status === 403 && response.headers?.get('X-OJPC-Denied') === 'permission'
      if ((response.status === 401 || response.status === 403) && !permissionDenied) {
        const denied = response.status === 403
        if (denied && identityRequest && snapshot.mode === 'entra') {
          throw authError('This API could not verify your identity because the required delegated permission was not granted. Ask an administrator to check consent. No access has been granted.', 'identity_permission_denied')
        }
        const message = snapshot.mode === 'dev' ? (denied ? DEV_RESTRICTED : DEV_EXPIRED) : (denied ? RESTRICTED : EXPIRED)
        clearLocal(denied ? 'restricted' : 'signedOut', message, { keepIdentity: denied, service })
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
  function verifiedIdentity(identity) {
    const tid = lowerId(identity?.tid)
    const oid = lowerId(identity?.oid)
    if (!validId(tid) || !validId(oid) || tid !== snapshot.user?.tid || (snapshot.user.oid && oid !== snapshot.user.oid)) {
      throw authError('The API returned an unexpected identity. Sign out and contact your administrator.', 'identity_mismatch')
    }
    return { tid, oid }
  }
  async function identify(service) {
    if (snapshot.mode !== 'entra' || !account || !snapshot.user) throw authError('Sign in with Microsoft to verify your identity.', 'signed_out')
    const version = generation
    const prefix = service === 'processing' ? '/api/processing' : '/api'
    const response = await request(service, `${apiBaseUrls(env)[service]}${prefix}/auth/identity`)
    if (!response.ok) throw new Error('Identity verification is unavailable. Try again when the service is running.')
    const identity = verifiedIdentity(await response.json())
    ensureCurrent(version)
    setSnapshot({ user: { ...snapshot.user, ...identity } })
    return identity
  }
  async function authorize(service, refresh = false) {
    if (authorizing.has(service)) return authorizing.get(service)
    const version = generation
    const operation = (async () => {
      try {
        if (refresh && snapshot.authorization[service] !== 'approved') setSnapshot({ authorization: { ...snapshot.authorization, [service]: 'checking' } })
        const prefix = service === 'processing' ? '/api/processing' : '/api'
        const baseUrl = snapshot.mode === 'dev' ? '' : apiBaseUrls(env)[service]
        const response = await request(service, `${baseUrl}${prefix}/auth/me`, { forceRefresh: refresh })
        if (!response.ok) throw new Error('The application service is unavailable. Try again.')
        const identity = await response.json()
        ensureCurrent(version)
        let verified
        try { verified = verifiedIdentity(identity) } catch {
          const message = snapshot.mode === 'dev' ? DEV_RESTRICTED : RESTRICTED
          clearLocal('restricted', message, { keepIdentity: snapshot.mode === 'entra', service })
          throw authError(message, 'access_restricted')
        }
        interactionClaims = undefined
        // What this account may do. Only hides controls: the API checks each call.
        const names = (values) => Array.isArray(values) ? values.filter((value) => typeof value === 'string') : []
        const access = service === 'processing' ? { roles: names(identity.roles), permissions: names(identity.permissions) } : {}
        setSnapshot({ status: 'signedIn', user: { ...snapshot.user, ...verified, ...access }, authorization: { ...snapshot.authorization, [service]: 'approved' },
          authError: null, restrictedService: null, consentService: null, consentKind: null })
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
  return { initialize, login, loginDev, acceptDisclaimer, continueWithMicrosoft, logout, authorize, identify, request, returnTo, listen, getSnapshot: () => snapshot,
    subscribe: (listener) => { subscribers.add(listener); return () => subscribers.delete(listener) } }
}

export const authClient = createAuthClient()
export const authorizedFetch = (...args) => authClient.request(...args)
